/*
 * Hybrid /dev/crypto OpenSSL 3.x Engine
 * Based on OpenSSL Project engines/e_devcrypto.c (Apache-2.0 License)
 * Enhanced with:
 *  - pthread_atfork() fork-generation session safety & O_CLOEXEC fd handling
 *  - Dynamic payload size threshold routing (default provider ARM64-CE below
 *    threshold, /dev/crypto EIP-197 HW at/above threshold) with IV/CTR sync
 *  - No internal OpenSSL headers (builds standalone against staged headers)
 */

#define _GNU_SOURCE
#ifndef OPENSSL_SUPPRESS_DEPRECATED
#define OPENSSL_SUPPRESS_DEPRECATED
#endif

#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

#include <openssl/conf.h>
#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/engine.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/objects.h>
#include <openssl/params.h>

#include <crypto/cryptodev.h>

#define HYBRID_ARRAY_SIZE(a) (sizeof(a) / sizeof((a)[0]))
#define HYBRID_MSTR_HELPER(x) #x
#define HYBRID_MSTR(x) HYBRID_MSTR_HELPER(x)

#if CRYPTO_ALGORITHM_MIN < CRYPTO_ALGORITHM_MAX
#define CHECK_BSD_STYLE_MACROS
#endif

#define engine_devcrypto_id "devcrypto"

#ifdef CIOCGSESSION2
typedef struct session2_op session_op_t;
#else
typedef struct session_op session_op_t;
#endif

static int cfd = -1;
static unsigned int devcrypto_fork_gen = 1;
static pthread_mutex_t cfd_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_once_t fork_once = PTHREAD_ONCE_INIT;

#define DEVCRYPTO_REQUIRE_ACCELERATED 0
#define DEVCRYPTO_USE_SOFTWARE        1
#define DEVCRYPTO_REJECT_SOFTWARE     2

#define DEVCRYPTO_DEFAULT_USE_SOFTDRIVERS DEVCRYPTO_REJECT_SOFTWARE
static int use_softdrivers = DEVCRYPTO_DEFAULT_USE_SOFTDRIVERS;

#define DEVCRYPTO_DEFAULT_THRESHOLD 8192
static size_t hw_threshold = DEVCRYPTO_DEFAULT_THRESHOLD;

struct driver_info_st {
    enum devcrypto_status_t {
        DEVCRYPTO_STATUS_FAILURE = -3,
        DEVCRYPTO_STATUS_NO_CIOCCPHASH = -2,
        DEVCRYPTO_STATUS_NO_CIOCGSESSION = -1,
        DEVCRYPTO_STATUS_UNKNOWN = 0,
        DEVCRYPTO_STATUS_USABLE = 1
    } status;

    enum devcrypto_accelerated_t {
        DEVCRYPTO_NOT_ACCELERATED = -1,
        DEVCRYPTO_ACCELERATION_UNKNOWN = 0,
        DEVCRYPTO_ACCELERATED = 1
    } accelerated;

    char *driver_name;
};

static int open_devcrypto(void);
static int close_devcrypto(void);

static void devcrypto_atfork_child(void)
{
    pthread_mutex_init(&cfd_lock, NULL);
    if (cfd >= 0) {
        close(cfd);
        cfd = -1;
    }
    devcrypto_fork_gen++;
}

static void devcrypto_register_atfork(void)
{
    pthread_atfork(NULL, NULL, devcrypto_atfork_child);
}

static int ensure_open_devcrypto(void)
{
    int ret = 1;

    pthread_once(&fork_once, devcrypto_register_atfork);
    pthread_mutex_lock(&cfd_lock);
    if (cfd < 0)
        ret = open_devcrypto();
    pthread_mutex_unlock(&cfd_lock);
    return ret;
}

static void clean_devcrypto_session_gen(session_op_t *sess, unsigned int sess_gen)
{
    if (sess->ses != 0 && sess_gen == devcrypto_fork_gen && cfd >= 0)
        ioctl(cfd, CIOCFSESSION, &sess->ses);
    memset(sess, 0, sizeof(*sess));
}

/******************************************************************************
 *
 * Ciphers
 *
 *****/

struct cipher_data_st {
    int nid;
    int blocksize;
    int keylen;
    int ivlen;
    int flags;
    int devcryptoid;
};

static const struct cipher_data_st cipher_data[] = {
#ifndef OPENSSL_NO_DES
    { NID_des_cbc, 8, 8, 8, EVP_CIPH_CBC_MODE, CRYPTO_DES_CBC },
    { NID_des_ede3_cbc, 8, 24, 8, EVP_CIPH_CBC_MODE, CRYPTO_3DES_CBC },
#endif
#ifndef OPENSSL_NO_BF
    { NID_bf_cbc, 8, 16, 8, EVP_CIPH_CBC_MODE, CRYPTO_BLF_CBC },
#endif
#ifndef OPENSSL_NO_CAST
    { NID_cast5_cbc, 8, 16, 8, EVP_CIPH_CBC_MODE, CRYPTO_CAST_CBC },
#endif
    { NID_aes_128_cbc, 16, 128 / 8, 16, EVP_CIPH_CBC_MODE, CRYPTO_AES_CBC },
    { NID_aes_192_cbc, 16, 192 / 8, 16, EVP_CIPH_CBC_MODE, CRYPTO_AES_CBC },
    { NID_aes_256_cbc, 16, 256 / 8, 16, EVP_CIPH_CBC_MODE, CRYPTO_AES_CBC },
#ifndef OPENSSL_NO_RC4
    { NID_rc4, 1, 16, 0, EVP_CIPH_STREAM_CIPHER, CRYPTO_ARC4 },
#endif
#if !defined(CHECK_BSD_STYLE_MACROS) || defined(CRYPTO_AES_CTR)
    { NID_aes_128_ctr, 16, 128 / 8, 16, EVP_CIPH_CTR_MODE, CRYPTO_AES_CTR },
    { NID_aes_192_ctr, 16, 192 / 8, 16, EVP_CIPH_CTR_MODE, CRYPTO_AES_CTR },
    { NID_aes_256_ctr, 16, 256 / 8, 16, EVP_CIPH_CTR_MODE, CRYPTO_AES_CTR },
#endif
#if !defined(CHECK_BSD_STYLE_MACROS) || defined(CRYPTO_AES_ECB)
    { NID_aes_128_ecb, 16, 128 / 8, 0, EVP_CIPH_ECB_MODE, CRYPTO_AES_ECB },
    { NID_aes_192_ecb, 16, 192 / 8, 0, EVP_CIPH_ECB_MODE, CRYPTO_AES_ECB },
    { NID_aes_256_ecb, 16, 256 / 8, 0, EVP_CIPH_ECB_MODE, CRYPTO_AES_ECB },
#endif
#ifndef OPENSSL_NO_CAMELLIA
    { NID_camellia_128_cbc, 16, 128 / 8, 16, EVP_CIPH_CBC_MODE, CRYPTO_CAMELLIA_CBC },
    { NID_camellia_192_cbc, 16, 192 / 8, 16, EVP_CIPH_CBC_MODE, CRYPTO_CAMELLIA_CBC },
    { NID_camellia_256_cbc, 16, 256 / 8, 16, EVP_CIPH_CBC_MODE, CRYPTO_CAMELLIA_CBC },
#endif
};

static struct driver_info_st cipher_driver_info[HYBRID_ARRAY_SIZE(cipher_data)];

struct cipher_ctx {
    session_op_t sess;
    unsigned int fork_gen;
    int op;
    unsigned long mode;
    unsigned int blocksize;
    unsigned int ivlen;
    size_t max_hw_chunk;

    const struct cipher_data_st *cipher_d;
    unsigned char key[CRYPTO_CIPHER_MAX_KEY_LEN];
    int keylen;
    int have_key;

    EVP_CIPHER *sw_cipher;
    EVP_CIPHER_CTX *sw_ctx;
    int last_path; /* 0=none, 1=sw, 2=hw */
    int sw_locked;
    int sw_iv_mode; /* 0=unprobed, 1=octet_ptr, 2=octet_string */
};

static size_t find_cipher_data_index(int nid)
{
    size_t i;

    for (i = 0; i < HYBRID_ARRAY_SIZE(cipher_data); i++)
        if (nid == cipher_data[i].nid)
            return i;
    return (size_t)-1;
}

static size_t get_cipher_data_index(int nid)
{
    size_t i = find_cipher_data_index(nid);

    assert(i != (size_t)-1);
    return i;
}

static int ensure_hw_session(struct cipher_ctx *cipher_ctx)
{
    int ret;

    if (!cipher_ctx->have_key || !cipher_ctx->cipher_d)
        return 0;

    if (cipher_ctx->sess.ses != 0 && cipher_ctx->fork_gen == devcrypto_fork_gen)
        return 1;

    if (cipher_ctx->sess.ses != 0)
        clean_devcrypto_session_gen(&cipher_ctx->sess, cipher_ctx->fork_gen);

    if (!ensure_open_devcrypto())
        return 0;

    cipher_ctx->sess.cipher = cipher_ctx->cipher_d->devcryptoid;
    cipher_ctx->sess.keylen = cipher_ctx->keylen;
    cipher_ctx->sess.key = cipher_ctx->key;
#ifdef CIOCGSESSION2
    cipher_ctx->sess.crid = (use_softdrivers == DEVCRYPTO_USE_SOFTWARE)
        ? (CRYPTO_FLAG_SOFTWARE | CRYPTO_FLAG_HARDWARE)
        : CRYPTO_FLAG_HARDWARE;
    ret = ioctl(cfd, CIOCGSESSION2, &cipher_ctx->sess);
#else
    ret = ioctl(cfd, CIOCGSESSION, &cipher_ctx->sess);
#endif
    if (ret < 0) {
        memset(&cipher_ctx->sess, 0, sizeof(cipher_ctx->sess));
        return 0;
    }

    cipher_ctx->fork_gen = devcrypto_fork_gen;
    return 1;
}

static int cipher_ensure_sw_ctx(EVP_CIPHER_CTX *ctx, struct cipher_ctx *cipher_ctx)
{
    const char *alg_name;
    int enc = (cipher_ctx->op == COP_ENCRYPT) ? 1 : 0;

    if (!cipher_ctx->have_key || !cipher_ctx->cipher_d)
        return 0;

    if (!cipher_ctx->sw_cipher) {
        alg_name = OBJ_nid2sn(cipher_ctx->cipher_d->nid);
        if (!alg_name)
            return 0;
        cipher_ctx->sw_cipher = EVP_CIPHER_fetch(NULL, alg_name, "provider=default");
        if (!cipher_ctx->sw_cipher)
            cipher_ctx->sw_cipher = EVP_CIPHER_fetch(NULL, alg_name, NULL);
        if (!cipher_ctx->sw_cipher)
            return 0;
    }

    if (!cipher_ctx->sw_ctx) {
        cipher_ctx->sw_ctx = EVP_CIPHER_CTX_new();
        if (!cipher_ctx->sw_ctx)
            return 0;
#if OPENSSL_VERSION_NUMBER >= 0x30500000L
        {
            const unsigned char *ivptr = cipher_ctx->ivlen ? EVP_CIPHER_CTX_iv(ctx) : NULL;
            int init_ok = 0;
            EVP_SKEY *skey;

            ERR_set_mark();
            skey = EVP_SKEY_import_raw_key(NULL, "GENERIC-SECRET",
                                           cipher_ctx->key,
                                           (size_t)cipher_ctx->keylen,
                                           "provider=default");
            if (skey != NULL) {
                init_ok = EVP_CipherInit_SKEY(cipher_ctx->sw_ctx,
                                              cipher_ctx->sw_cipher,
                                              skey, ivptr,
                                              (size_t)cipher_ctx->ivlen,
                                              enc, NULL);
                EVP_SKEY_free(skey);
            }
            if (init_ok)
                ERR_pop_to_mark();
            else
                ERR_clear_last_mark();
            if (!init_ok) {
                EVP_CIPHER_CTX_free(cipher_ctx->sw_ctx);
                cipher_ctx->sw_ctx = NULL;
                return 0;
            }
        }
#else
        if (!EVP_CipherInit_ex2(cipher_ctx->sw_ctx, cipher_ctx->sw_cipher,
                                cipher_ctx->key,
                                cipher_ctx->ivlen ? EVP_CIPHER_CTX_iv(ctx) : NULL,
                                enc, NULL)) {
            EVP_CIPHER_CTX_free(cipher_ctx->sw_ctx);
            cipher_ctx->sw_ctx = NULL;
            return 0;
        }
#endif
        EVP_CIPHER_CTX_set_padding(cipher_ctx->sw_ctx, 0);
    } else if (cipher_ctx->last_path == 2 && cipher_ctx->ivlen > 0) {
        if (!EVP_CipherInit_ex2(cipher_ctx->sw_ctx, NULL, NULL,
                                EVP_CIPHER_CTX_iv(ctx), enc, NULL))
            return 0;
        if (cipher_ctx->mode == EVP_CIPH_CTR_MODE)
            EVP_CIPHER_CTX_set_num(cipher_ctx->sw_ctx, 0);
    }

    return 1;
}

static int cipher_sync_sw_iv(EVP_CIPHER_CTX *ctx, struct cipher_ctx *cipher_ctx)
{
    unsigned char *dst_iv = EVP_CIPHER_CTX_iv_noconst(ctx);

    if (dst_iv == NULL)
        return 0;

    if (cipher_ctx->sw_iv_mode != 2) {
        void *sw_iv = NULL;
        OSSL_PARAM params[2];
        int ok;

        params[0] = OSSL_PARAM_construct_octet_ptr(OSSL_CIPHER_PARAM_UPDATED_IV,
                                                   &sw_iv,
                                                   cipher_ctx->ivlen);
        params[1] = OSSL_PARAM_construct_end();

        if (cipher_ctx->sw_iv_mode == 0)
            ERR_set_mark();
        ok = EVP_CIPHER_CTX_get_params(cipher_ctx->sw_ctx, params);
        if (ok > 0 && sw_iv != NULL && params[0].return_size >= cipher_ctx->ivlen) {
            if (cipher_ctx->sw_iv_mode == 0) {
                ERR_pop_to_mark();
                cipher_ctx->sw_iv_mode = 1;
            }
            memcpy(dst_iv, sw_iv, cipher_ctx->ivlen);
            return 1;
        }
        if (cipher_ctx->sw_iv_mode == 1)
            return 0;
        ERR_pop_to_mark();
        cipher_ctx->sw_iv_mode = 2;
    }

    {
        int iv_ok;

        ERR_set_mark();
        iv_ok = EVP_CIPHER_CTX_get_updated_iv(cipher_ctx->sw_ctx, dst_iv,
                                              cipher_ctx->ivlen);
        if (iv_ok)
            ERR_pop_to_mark();
        else
            ERR_clear_last_mark();
        return iv_ok;
    }
}

static int cipher_do_sw(EVP_CIPHER_CTX *ctx, struct cipher_ctx *cipher_ctx,
                        unsigned char *out, const unsigned char *in, size_t inl)
{
    size_t left = inl;

    if (!cipher_ensure_sw_ctx(ctx, cipher_ctx))
        return 0;

    while (left > 0) {
        int chunk = (left > (size_t)INT_MAX) ? INT_MAX : (int)left;
        int outl = 0;

        if (!EVP_CipherUpdate(cipher_ctx->sw_ctx, out, &outl, in, chunk))
            return 0;
        if ((size_t)outl != (size_t)chunk)
            return 0;
        out += chunk;
        in += chunk;
        left -= (size_t)chunk;
    }

    if (cipher_ctx->ivlen > 0) {
        if (!cipher_sync_sw_iv(ctx, cipher_ctx))
            return 0;
    }

    if (cipher_ctx->mode == EVP_CIPH_CTR_MODE && EVP_CIPHER_CTX_get_num(cipher_ctx->sw_ctx) > 0)
        cipher_ctx->sw_locked = 1;

    cipher_ctx->last_path = 1;
    return 1;
}

static int cipher_init(EVP_CIPHER_CTX *ctx, const unsigned char *key,
                       const unsigned char *iv, int enc)
{
    struct cipher_ctx *cipher_ctx = (struct cipher_ctx *)EVP_CIPHER_CTX_get_cipher_data(ctx);
    size_t idx = get_cipher_data_index(EVP_CIPHER_CTX_get_nid(ctx));
    const struct cipher_data_st *cipher_d = &cipher_data[idx];

    cipher_ctx->cipher_d = cipher_d;
    cipher_ctx->op = enc ? COP_ENCRYPT : COP_DECRYPT;
    cipher_ctx->mode = cipher_d->flags & EVP_CIPH_MODE;
    cipher_ctx->blocksize = cipher_d->blocksize;
    cipher_ctx->ivlen = cipher_d->ivlen;
    cipher_ctx->max_hw_chunk =
        (cipher_driver_info[idx].driver_name != NULL &&
         strncmp(cipher_driver_info[idx].driver_name, "crypto-eip-", 11) == 0)
            ? 32768U : 65536U;

    if (key != NULL) {
        if (cipher_d->keylen > sizeof(cipher_ctx->key))
            return 0;
        clean_devcrypto_session_gen(&cipher_ctx->sess, cipher_ctx->fork_gen);
        memcpy(cipher_ctx->key, key, cipher_d->keylen);
        cipher_ctx->keylen = cipher_d->keylen;
        cipher_ctx->have_key = 1;

        if (cipher_ctx->sw_ctx) {
            EVP_CIPHER_CTX_free(cipher_ctx->sw_ctx);
            cipher_ctx->sw_ctx = NULL;
        }
        cipher_ctx->last_path = 0;
        cipher_ctx->sw_locked = 0;
        cipher_ctx->sw_iv_mode = 0;
    } else if (iv != NULL && cipher_ctx->sw_ctx) {
        if (!EVP_CipherInit_ex2(cipher_ctx->sw_ctx, NULL, NULL, iv, enc, NULL))
            return 0;
        if (cipher_ctx->mode == EVP_CIPH_CTR_MODE)
            EVP_CIPHER_CTX_set_num(cipher_ctx->sw_ctx, 0);
        cipher_ctx->last_path = 0;
        cipher_ctx->sw_locked = 0;
    }

    (void)iv;
    return 1;
}

static int cipher_do_hw(EVP_CIPHER_CTX *ctx, struct cipher_ctx *cipher_ctx,
                        unsigned char *out, const unsigned char *in, size_t inl)
{
    struct crypt_op cryp;
    unsigned char *iv = EVP_CIPHER_CTX_iv_noconst(ctx);
    size_t max_chunk = cipher_ctx->max_hw_chunk ? cipher_ctx->max_hw_chunk : 32768U;
    size_t left = inl;
    size_t done = 0;
#if !defined(COP_FLAG_WRITE_IV)
    unsigned char saved_iv[EVP_MAX_IV_LENGTH];
    const unsigned char *ivptr;
    size_t nblocks, ivlen;
#endif

    if (!ensure_hw_session(cipher_ctx))
        return -1;

    while (left > 0) {
        size_t chunk = (left > max_chunk) ? max_chunk : left;

        memset(&cryp, 0, sizeof(cryp));
        cryp.ses = cipher_ctx->sess.ses;
        cryp.len = chunk;
        cryp.src = (void *)in;
        cryp.dst = (void *)out;
        cryp.iv = (void *)iv;
        cryp.op = cipher_ctx->op;
#if !defined(COP_FLAG_WRITE_IV)
        cryp.flags = 0;
        ivlen = cipher_ctx->ivlen;
        if (ivlen > 0 && cipher_ctx->mode == EVP_CIPH_CBC_MODE &&
            !EVP_CIPHER_CTX_is_encrypting(ctx)) {
            ivptr = in + chunk - ivlen;
            memcpy(saved_iv, ivptr, ivlen);
        }
#else
        cryp.flags = COP_FLAG_WRITE_IV;
#endif

        if (ioctl(cfd, CIOCCRYPT, &cryp) < 0)
            return (done == 0) ? -1 : 0;

#if !defined(COP_FLAG_WRITE_IV)
        if (ivlen > 0) {
            switch (cipher_ctx->mode) {
            case EVP_CIPH_CBC_MODE:
                ivptr = EVP_CIPHER_CTX_is_encrypting(ctx) ? (out + chunk - ivlen) : saved_iv;
                memcpy(iv, ivptr, ivlen);
                break;
            case EVP_CIPH_CTR_MODE:
                nblocks = (chunk + cipher_ctx->blocksize - 1) / cipher_ctx->blocksize;
                do {
                    ivlen--;
                    nblocks += iv[ivlen];
                    iv[ivlen] = (uint8_t)nblocks;
                    nblocks >>= 8;
                } while (ivlen);
                break;
            default:
                break;
            }
        }
#endif

        in += chunk;
        out += chunk;
        left -= chunk;
        done += chunk;
    }

    cipher_ctx->last_path = 2;
    return 1;
}

static int cipher_do_cipher(EVP_CIPHER_CTX *ctx, unsigned char *out,
                            const unsigned char *in, size_t inl)
{
    struct cipher_ctx *cipher_ctx = (struct cipher_ctx *)EVP_CIPHER_CTX_get_cipher_data(ctx);

    if (inl == 0)
        return 1;

    if (!cipher_ctx->sw_locked &&
        inl >= hw_threshold &&
        (cipher_ctx->blocksize <= 1 || (inl % cipher_ctx->blocksize) == 0)) {
        int hw_rc = cipher_do_hw(ctx, cipher_ctx, out, in, inl);
        if (hw_rc > 0)
            return 1;
        if (hw_rc == 0)
            return 0;
        /* Seamlessly fall back to default provider if HW path unavailable */
        cipher_ctx->sw_locked = 1;
    }

    return cipher_do_sw(ctx, cipher_ctx, out, in, inl);
}

static int cipher_ctrl(EVP_CIPHER_CTX *ctx, int type, int p1, void *p2)
{
    struct cipher_ctx *cipher_ctx = (struct cipher_ctx *)EVP_CIPHER_CTX_get_cipher_data(ctx);
    EVP_CIPHER_CTX *to_ctx = (EVP_CIPHER_CTX *)p2;
    struct cipher_ctx *to_cipher_ctx;

    (void)p1;

    switch (type) {
    case EVP_CTRL_COPY:
        if (cipher_ctx == NULL)
            return 1;
        to_cipher_ctx = (struct cipher_ctx *)EVP_CIPHER_CTX_get_cipher_data(to_ctx);
        memset(&to_cipher_ctx->sess, 0, sizeof(to_cipher_ctx->sess));
        to_cipher_ctx->fork_gen = devcrypto_fork_gen;
        to_cipher_ctx->sw_cipher = NULL;
        to_cipher_ctx->sw_ctx = NULL;
        to_cipher_ctx->last_path = 0;
        to_cipher_ctx->sw_locked = 0;
        to_cipher_ctx->sw_iv_mode = 0;
        return 1;

    case EVP_CTRL_INIT:
        memset(cipher_ctx, 0, sizeof(*cipher_ctx));
        cipher_ctx->fork_gen = devcrypto_fork_gen;
        return 1;

    default:
        break;
    }

    return -1;
}

static int cipher_cleanup(EVP_CIPHER_CTX *ctx)
{
    struct cipher_ctx *cipher_ctx = (struct cipher_ctx *)EVP_CIPHER_CTX_get_cipher_data(ctx);

    if (cipher_ctx == NULL)
        return 1;

    clean_devcrypto_session_gen(&cipher_ctx->sess, cipher_ctx->fork_gen);
    if (cipher_ctx->sw_ctx) {
        EVP_CIPHER_CTX_free(cipher_ctx->sw_ctx);
        cipher_ctx->sw_ctx = NULL;
    }
    if (cipher_ctx->sw_cipher) {
        EVP_CIPHER_free(cipher_ctx->sw_cipher);
        cipher_ctx->sw_cipher = NULL;
    }
    OPENSSL_cleanse(cipher_ctx->key, sizeof(cipher_ctx->key));
    cipher_ctx->have_key = 0;
    return 1;
}

static int known_cipher_nids[HYBRID_ARRAY_SIZE(cipher_data)];
static int known_cipher_nids_amount = -1;
static EVP_CIPHER *known_cipher_methods[HYBRID_ARRAY_SIZE(cipher_data)] = { NULL };
static int selected_ciphers[HYBRID_ARRAY_SIZE(cipher_data)];

static int devcrypto_test_cipher(size_t idx)
{
    return (cipher_driver_info[idx].status == DEVCRYPTO_STATUS_USABLE
        && selected_ciphers[idx] == 1
        && (cipher_driver_info[idx].accelerated == DEVCRYPTO_ACCELERATED
            || use_softdrivers == DEVCRYPTO_USE_SOFTWARE
            || (cipher_driver_info[idx].accelerated != DEVCRYPTO_NOT_ACCELERATED
                && use_softdrivers == DEVCRYPTO_REJECT_SOFTWARE)));
}

static void prepare_cipher_methods(void)
{
    size_t i;
    session_op_t sess;
    unsigned long cipher_mode;
#ifdef CIOCGSESSION2
    struct crypt_find_op fop;
    enum devcrypto_accelerated_t accelerated;
#elif defined(CIOCGSESSINFO)
    struct session_info_op siop;
#endif

    memset(&cipher_driver_info, 0, sizeof(cipher_driver_info));
    memset(&sess, 0, sizeof(sess));
    sess.key = (void *)"01234567890123456789012345678901234567890123456789";

    for (i = 0, known_cipher_nids_amount = 0; i < HYBRID_ARRAY_SIZE(cipher_data); i++) {
        selected_ciphers[i] = 1;
        sess.cipher = cipher_data[i].devcryptoid;
        sess.keylen = cipher_data[i].keylen;
#ifdef CIOCGSESSION2
        sess.crid = CRYPTO_FLAG_HARDWARE;
        if (ioctl(cfd, CIOCGSESSION2, &sess) == 0) {
            accelerated = DEVCRYPTO_ACCELERATED;
        } else {
            sess.crid = CRYPTO_FLAG_SOFTWARE;
            if (ioctl(cfd, CIOCGSESSION2, &sess) < 0) {
                cipher_driver_info[i].status = DEVCRYPTO_STATUS_NO_CIOCGSESSION;
                continue;
            }
            accelerated = DEVCRYPTO_NOT_ACCELERATED;
        }
#else
        if (ioctl(cfd, CIOCGSESSION, &sess) < 0) {
            cipher_driver_info[i].status = DEVCRYPTO_STATUS_NO_CIOCGSESSION;
            continue;
        }
#endif

        cipher_mode = cipher_data[i].flags & EVP_CIPH_MODE;

        if ((known_cipher_methods[i] = EVP_CIPHER_meth_new(cipher_data[i].nid,
                 cipher_mode == EVP_CIPH_CTR_MODE ? 1 : cipher_data[i].blocksize,
                 cipher_data[i].keylen)) == NULL
            || !EVP_CIPHER_meth_set_iv_length(known_cipher_methods[i],
                cipher_data[i].ivlen)
            || !EVP_CIPHER_meth_set_flags(known_cipher_methods[i],
                cipher_data[i].flags
                    | EVP_CIPH_CUSTOM_COPY
                    | EVP_CIPH_CTRL_INIT
                    | EVP_CIPH_FLAG_DEFAULT_ASN1)
            || !EVP_CIPHER_meth_set_init(known_cipher_methods[i], cipher_init)
            || !EVP_CIPHER_meth_set_do_cipher(known_cipher_methods[i], cipher_do_cipher)
            || !EVP_CIPHER_meth_set_ctrl(known_cipher_methods[i], cipher_ctrl)
            || !EVP_CIPHER_meth_set_cleanup(known_cipher_methods[i], cipher_cleanup)
            || !EVP_CIPHER_meth_set_impl_ctx_size(known_cipher_methods[i],
                sizeof(struct cipher_ctx))) {
            cipher_driver_info[i].status = DEVCRYPTO_STATUS_FAILURE;
            EVP_CIPHER_meth_free(known_cipher_methods[i]);
            known_cipher_methods[i] = NULL;
        } else {
            cipher_driver_info[i].status = DEVCRYPTO_STATUS_USABLE;
#ifdef CIOCGSESSION2
            cipher_driver_info[i].accelerated = accelerated;
            fop.crid = sess.crid;
            if (ioctl(cfd, CIOCFINDDEV, &fop) == 0)
                cipher_driver_info[i].driver_name = OPENSSL_strndup(fop.name, sizeof(fop.name));
#elif defined(CIOCGSESSINFO)
            siop.ses = sess.ses;
            if (ioctl(cfd, CIOCGSESSINFO, &siop) < 0) {
                cipher_driver_info[i].accelerated = DEVCRYPTO_ACCELERATION_UNKNOWN;
            } else {
                cipher_driver_info[i].driver_name = OPENSSL_strndup(siop.cipher_info.cra_driver_name,
                    CRYPTODEV_MAX_ALG_NAME);
                if (!(siop.flags & SIOP_FLAG_KERNEL_DRIVER_ONLY))
                    cipher_driver_info[i].accelerated = DEVCRYPTO_NOT_ACCELERATED;
                else
                    cipher_driver_info[i].accelerated = DEVCRYPTO_ACCELERATED;
            }
#endif
        }
        ioctl(cfd, CIOCFSESSION, &sess.ses);
        if (devcrypto_test_cipher(i))
            known_cipher_nids[known_cipher_nids_amount++] = cipher_data[i].nid;
    }
}

static void rebuild_known_cipher_nids(ENGINE *e)
{
    size_t i;

    for (i = 0, known_cipher_nids_amount = 0; i < HYBRID_ARRAY_SIZE(cipher_data); i++) {
        if (devcrypto_test_cipher(i))
            known_cipher_nids[known_cipher_nids_amount++] = cipher_data[i].nid;
    }
    ENGINE_unregister_ciphers(e);
    ENGINE_register_ciphers(e);
}

static const EVP_CIPHER *get_cipher_method(int nid)
{
    size_t i = get_cipher_data_index(nid);

    if (i == (size_t)-1)
        return NULL;
    return known_cipher_methods[i];
}

static int get_cipher_nids(const int **nids)
{
    *nids = known_cipher_nids;
    return known_cipher_nids_amount;
}

static void destroy_all_cipher_methods(void)
{
    size_t i;

    for (i = 0; i < HYBRID_ARRAY_SIZE(cipher_data); i++) {
        EVP_CIPHER_meth_free(known_cipher_methods[i]);
        known_cipher_methods[i] = NULL;
        OPENSSL_free(cipher_driver_info[i].driver_name);
        cipher_driver_info[i].driver_name = NULL;
    }
}

static int devcrypto_ciphers(ENGINE *e, const EVP_CIPHER **cipher,
                             const int **nids, int nid)
{
    (void)e;
    if (cipher == NULL)
        return get_cipher_nids(nids);

    *cipher = get_cipher_method(nid);
    return *cipher != NULL;
}

static void devcrypto_select_all_ciphers(int *cipher_list)
{
    size_t i;

    for (i = 0; i < HYBRID_ARRAY_SIZE(cipher_data); i++)
        cipher_list[i] = 1;
}

static int cryptodev_select_cipher_cb(const char *str, int len, void *usr)
{
    int *cipher_list = (int *)usr;
    char *name;
    const EVP_CIPHER *EVP;
    size_t i;

    if (len == 0)
        return 1;
    if (usr == NULL || (name = OPENSSL_strndup(str, len)) == NULL)
        return 0;
    EVP = EVP_get_cipherbyname(name);
    if (EVP == NULL)
        fprintf(stderr, "devcrypto: unknown cipher %s\n", name);
    else if ((i = find_cipher_data_index(EVP_CIPHER_get_nid(EVP))) != (size_t)-1)
        cipher_list[i] = 1;
    else
        fprintf(stderr, "devcrypto: cipher %s not available\n", name);
    OPENSSL_free(name);
    return 1;
}

static void dump_cipher_info(void)
{
    size_t i;
    const char *name;

    fprintf(stderr, "Information about ciphers supported by hybrid /dev/crypto (threshold=%zu bytes):\n",
            hw_threshold);
    for (i = 0; i < HYBRID_ARRAY_SIZE(cipher_data); i++) {
        name = OBJ_nid2sn(cipher_data[i].nid);
        fprintf(stderr, "Cipher %s, NID=%d, id=%d, ",
                name ? name : "unknown", cipher_data[i].nid,
                cipher_data[i].devcryptoid);
        if (cipher_driver_info[i].status == DEVCRYPTO_STATUS_NO_CIOCGSESSION) {
            fprintf(stderr, "CIOCGSESSION failed\n");
            continue;
        }
        fprintf(stderr, "driver=%s ",
                cipher_driver_info[i].driver_name ? cipher_driver_info[i].driver_name : "unknown");
        if (cipher_driver_info[i].accelerated == DEVCRYPTO_ACCELERATED)
            fprintf(stderr, "(hw accelerated)");
        else if (cipher_driver_info[i].accelerated == DEVCRYPTO_NOT_ACCELERATED)
            fprintf(stderr, "(software)");
        else
            fprintf(stderr, "(acceleration status unknown)");
        fprintf(stderr, "\n");
    }
    fprintf(stderr, "\n");
}

/******************************************************************************
 *
 * Digests (default disabled via DIGESTS=NONE; fork-safe when opted in)
 *
 *****/
#if defined(CIOCCPHASH) && defined(COP_FLAG_UPDATE) && defined(COP_FLAG_FINAL)
#define IMPLEMENT_DIGEST

struct digest_ctx {
    session_op_t sess;
    unsigned int fork_gen;
    int init_called;
    unsigned char digest_res[HASH_MAX_LEN];
};

static const struct digest_data_st {
    int nid;
    int blocksize;
    int digestlen;
    int devcryptoid;
} digest_data[] = {
#ifndef OPENSSL_NO_MD5
    { NID_md5, 64, 16, CRYPTO_MD5 },
#endif
    { NID_sha1, 64, 20, CRYPTO_SHA1 },
#if !defined(CHECK_BSD_STYLE_MACROS) || defined(CRYPTO_SHA2_224)
    { NID_sha224, 64, 224 / 8, CRYPTO_SHA2_224 },
#endif
#if !defined(CHECK_BSD_STYLE_MACROS) || defined(CRYPTO_SHA2_256)
    { NID_sha256, 64, 256 / 8, CRYPTO_SHA2_256 },
#endif
#if !defined(CHECK_BSD_STYLE_MACROS) || defined(CRYPTO_SHA2_384)
    { NID_sha384, 128, 384 / 8, CRYPTO_SHA2_384 },
#endif
#if !defined(CHECK_BSD_STYLE_MACROS) || defined(CRYPTO_SHA2_512)
    { NID_sha512, 128, 512 / 8, CRYPTO_SHA2_512 },
#endif
};

static size_t find_digest_data_index(int nid)
{
    size_t i;

    for (i = 0; i < HYBRID_ARRAY_SIZE(digest_data); i++)
        if (nid == digest_data[i].nid)
            return i;
    return (size_t)-1;
}

static size_t get_digest_data_index(int nid)
{
    size_t i = find_digest_data_index(nid);

    assert(i != (size_t)-1);
    return i;
}

static const struct digest_data_st *get_digest_data(int nid)
{
    return &digest_data[get_digest_data_index(nid)];
}

static int digest_init(EVP_MD_CTX *ctx)
{
    struct digest_ctx *digest_ctx = (struct digest_ctx *)EVP_MD_CTX_get0_md_data(ctx);
    const struct digest_data_st *digest_d = get_digest_data(EVP_MD_CTX_get_type(ctx));

    if (!ensure_open_devcrypto())
        return 0;

    digest_ctx->init_called = 1;
    memset(&digest_ctx->sess, 0, sizeof(digest_ctx->sess));
    digest_ctx->sess.mac = digest_d->devcryptoid;
    if (ioctl(cfd, CIOCGSESSION, &digest_ctx->sess) < 0) {
        ERR_raise_data(ERR_LIB_SYS, errno, "calling ioctl()");
        return 0;
    }
    digest_ctx->fork_gen = devcrypto_fork_gen;
    return 1;
}

static int digest_op(struct digest_ctx *ctx, const void *src, size_t srclen,
                     void *res, unsigned int flags)
{
    struct crypt_op cryp;

    if (ctx->fork_gen != devcrypto_fork_gen || cfd < 0) {
        errno = EBADF;
        return -1;
    }

    memset(&cryp, 0, sizeof(cryp));
    cryp.ses = ctx->sess.ses;
    cryp.len = srclen;
    cryp.src = (void *)src;
    cryp.dst = NULL;
    cryp.mac = res;
    cryp.flags = flags;
    return ioctl(cfd, CIOCCRYPT, &cryp);
}

static int digest_update(EVP_MD_CTX *ctx, const void *data, size_t count)
{
    struct digest_ctx *digest_ctx = (struct digest_ctx *)EVP_MD_CTX_get0_md_data(ctx);

    if (count == 0)
        return 1;
    if (digest_ctx == NULL)
        return 0;

    if (EVP_MD_CTX_test_flags(ctx, EVP_MD_CTX_FLAG_ONESHOT)) {
        if (digest_op(digest_ctx, data, count, digest_ctx->digest_res, 0) >= 0)
            return 1;
    } else if (digest_op(digest_ctx, data, count, NULL, COP_FLAG_UPDATE) >= 0) {
        return 1;
    }

    ERR_raise_data(ERR_LIB_SYS, errno, "calling ioctl()");
    return 0;
}

static int digest_final(EVP_MD_CTX *ctx, unsigned char *md)
{
    struct digest_ctx *digest_ctx = (struct digest_ctx *)EVP_MD_CTX_get0_md_data(ctx);

    if (md == NULL || digest_ctx == NULL)
        return 0;

    if (EVP_MD_CTX_test_flags(ctx, EVP_MD_CTX_FLAG_ONESHOT)) {
        memcpy(md, digest_ctx->digest_res, EVP_MD_CTX_get_size(ctx));
    } else if (digest_op(digest_ctx, NULL, 0, md, COP_FLAG_FINAL) < 0) {
        ERR_raise_data(ERR_LIB_SYS, errno, "calling ioctl()");
        return 0;
    }

    return 1;
}

static int digest_copy(EVP_MD_CTX *to, const EVP_MD_CTX *from)
{
    struct digest_ctx *digest_from = (struct digest_ctx *)EVP_MD_CTX_get0_md_data(from);
    struct digest_ctx *digest_to = (struct digest_ctx *)EVP_MD_CTX_get0_md_data(to);
    struct cphash_op cphash;

    if (digest_from == NULL || digest_from->init_called != 1)
        return 1;
    if (digest_from->fork_gen != devcrypto_fork_gen)
        return 0;
    if (!digest_init(to))
        return 0;

    cphash.src_ses = digest_from->sess.ses;
    cphash.dst_ses = digest_to->sess.ses;
    if (ioctl(cfd, CIOCCPHASH, &cphash) < 0) {
        ERR_raise_data(ERR_LIB_SYS, errno, "calling ioctl()");
        return 0;
    }
    return 1;
}

static int digest_cleanup(EVP_MD_CTX *ctx)
{
    struct digest_ctx *digest_ctx = (struct digest_ctx *)EVP_MD_CTX_get0_md_data(ctx);

    if (digest_ctx == NULL)
        return 1;

    clean_devcrypto_session_gen(&digest_ctx->sess, digest_ctx->fork_gen);
    return 1;
}

static int known_digest_nids[HYBRID_ARRAY_SIZE(digest_data)];
static int known_digest_nids_amount = -1;
static EVP_MD *known_digest_methods[HYBRID_ARRAY_SIZE(digest_data)] = { NULL };
static int selected_digests[HYBRID_ARRAY_SIZE(digest_data)];
static struct driver_info_st digest_driver_info[HYBRID_ARRAY_SIZE(digest_data)];

static int devcrypto_test_digest(size_t idx)
{
    return (digest_driver_info[idx].status == DEVCRYPTO_STATUS_USABLE
        && selected_digests[idx] == 1
        && (digest_driver_info[idx].accelerated == DEVCRYPTO_ACCELERATED
            || use_softdrivers == DEVCRYPTO_USE_SOFTWARE
            || (digest_driver_info[idx].accelerated != DEVCRYPTO_NOT_ACCELERATED
                && use_softdrivers == DEVCRYPTO_REJECT_SOFTWARE)));
}

static void rebuild_known_digest_nids(ENGINE *e)
{
    size_t i;

    for (i = 0, known_digest_nids_amount = 0; i < HYBRID_ARRAY_SIZE(digest_data); i++) {
        if (devcrypto_test_digest(i))
            known_digest_nids[known_digest_nids_amount++] = digest_data[i].nid;
    }
    ENGINE_unregister_digests(e);
    ENGINE_register_digests(e);
}

static void prepare_digest_methods(void)
{
    size_t i;
    session_op_t sess1, sess2;
    struct session_info_op siop;
    struct cphash_op cphash;

    memset(&digest_driver_info, 0, sizeof(digest_driver_info));
    memset(&sess1, 0, sizeof(sess1));
    memset(&sess2, 0, sizeof(sess2));

    for (i = 0, known_digest_nids_amount = 0; i < HYBRID_ARRAY_SIZE(digest_data); i++) {
        /* Digests disabled by default (matches OpenWrt e_devcrypto policy) */
        selected_digests[i] = 0;
        sess1.mac = digest_data[i].devcryptoid;
        if (ioctl(cfd, CIOCGSESSION, &sess1) < 0) {
            digest_driver_info[i].status = DEVCRYPTO_STATUS_NO_CIOCGSESSION;
            continue;
        }

        siop.ses = sess1.ses;
        if (ioctl(cfd, CIOCGSESSINFO, &siop) < 0) {
            digest_driver_info[i].accelerated = DEVCRYPTO_ACCELERATION_UNKNOWN;
        } else {
            digest_driver_info[i].driver_name = OPENSSL_strndup(siop.hash_info.cra_driver_name,
                CRYPTODEV_MAX_ALG_NAME);
            digest_driver_info[i].accelerated = (siop.flags & SIOP_FLAG_KERNEL_DRIVER_ONLY)
                ? DEVCRYPTO_ACCELERATED : DEVCRYPTO_NOT_ACCELERATED;
        }

        sess2.mac = digest_data[i].devcryptoid;
        if (ioctl(cfd, CIOCGSESSION, &sess2) < 0) {
            digest_driver_info[i].status = DEVCRYPTO_STATUS_NO_CIOCGSESSION;
            ioctl(cfd, CIOCFSESSION, &sess1.ses);
            continue;
        }
        cphash.src_ses = sess1.ses;
        cphash.dst_ses = sess2.ses;
        if (ioctl(cfd, CIOCCPHASH, &cphash) < 0) {
            digest_driver_info[i].status = DEVCRYPTO_STATUS_NO_CIOCCPHASH;
        } else if ((known_digest_methods[i] = EVP_MD_meth_new(digest_data[i].nid, NID_undef)) == NULL
            || !EVP_MD_meth_set_input_blocksize(known_digest_methods[i], digest_data[i].blocksize)
            || !EVP_MD_meth_set_result_size(known_digest_methods[i], digest_data[i].digestlen)
            || !EVP_MD_meth_set_init(known_digest_methods[i], digest_init)
            || !EVP_MD_meth_set_update(known_digest_methods[i], digest_update)
            || !EVP_MD_meth_set_final(known_digest_methods[i], digest_final)
            || !EVP_MD_meth_set_copy(known_digest_methods[i], digest_copy)
            || !EVP_MD_meth_set_cleanup(known_digest_methods[i], digest_cleanup)
            || !EVP_MD_meth_set_app_datasize(known_digest_methods[i], sizeof(struct digest_ctx))) {
            digest_driver_info[i].status = DEVCRYPTO_STATUS_FAILURE;
            EVP_MD_meth_free(known_digest_methods[i]);
            known_digest_methods[i] = NULL;
        } else {
            digest_driver_info[i].status = DEVCRYPTO_STATUS_USABLE;
        }

        ioctl(cfd, CIOCFSESSION, &sess2.ses);
        ioctl(cfd, CIOCFSESSION, &sess1.ses);
        if (devcrypto_test_digest(i))
            known_digest_nids[known_digest_nids_amount++] = digest_data[i].nid;
    }
}

static const EVP_MD *get_digest_method(int nid)
{
    size_t i = get_digest_data_index(nid);

    if (i == (size_t)-1)
        return NULL;
    return known_digest_methods[i];
}

static int get_digest_nids(const int **nids)
{
    *nids = known_digest_nids;
    return known_digest_nids_amount;
}

static void destroy_all_digest_methods(void)
{
    size_t i;

    for (i = 0; i < HYBRID_ARRAY_SIZE(digest_data); i++) {
        EVP_MD_meth_free(known_digest_methods[i]);
        known_digest_methods[i] = NULL;
        OPENSSL_free(digest_driver_info[i].driver_name);
        digest_driver_info[i].driver_name = NULL;
    }
}

static int devcrypto_digests(ENGINE *e, const EVP_MD **digest,
                             const int **nids, int nid)
{
    (void)e;
    if (digest == NULL)
        return get_digest_nids(nids);

    *digest = get_digest_method(nid);
    return *digest != NULL;
}

static void devcrypto_select_all_digests(int *digest_list)
{
    size_t i;

    for (i = 0; i < HYBRID_ARRAY_SIZE(digest_data); i++)
        digest_list[i] = 1;
}

static int cryptodev_select_digest_cb(const char *str, int len, void *usr)
{
    int *digest_list = (int *)usr;
    char *name;
    const EVP_MD *EVP;
    size_t i;

    if (len == 0)
        return 1;
    if (usr == NULL || (name = OPENSSL_strndup(str, len)) == NULL)
        return 0;
    EVP = EVP_get_digestbyname(name);
    if (EVP == NULL)
        fprintf(stderr, "devcrypto: unknown digest %s\n", name);
    else if ((i = find_digest_data_index(EVP_MD_get_type(EVP))) != (size_t)-1)
        digest_list[i] = 1;
    else
        fprintf(stderr, "devcrypto: digest %s not available\n", name);
    OPENSSL_free(name);
    return 1;
}

static void dump_digest_info(void)
{
    size_t i;
    const char *name;

    for (i = 0; i < HYBRID_ARRAY_SIZE(digest_data); i++) {
        name = OBJ_nid2sn(digest_data[i].nid);
        fprintf(stderr, "Digest %s, NID=%d, id=%d, driver=%s\n",
                name ? name : "unknown", digest_data[i].nid,
                digest_data[i].devcryptoid,
                digest_driver_info[i].driver_name ? digest_driver_info[i].driver_name : "unknown");
    }
}
#endif

/******************************************************************************
 *
 * CONTROL COMMANDS
 *
 *****/

#define DEVCRYPTO_CMD_USE_SOFTDRIVERS ENGINE_CMD_BASE
#define DEVCRYPTO_CMD_CIPHERS         (ENGINE_CMD_BASE + 1)
#define DEVCRYPTO_CMD_DIGESTS         (ENGINE_CMD_BASE + 2)
#define DEVCRYPTO_CMD_DUMP_INFO       (ENGINE_CMD_BASE + 3)
#define DEVCRYPTO_CMD_THRESHOLD       (ENGINE_CMD_BASE + 4)

static const ENGINE_CMD_DEFN devcrypto_cmds[] = {
#if defined(CIOCGSESSINFO) || defined(CIOCGSESSION2)
    { DEVCRYPTO_CMD_USE_SOFTDRIVERS,
      "USE_SOFTDRIVERS",
      "specifies whether to use software drivers (0=hw only, 1=all, 2=reject confirmed sw) [default=" HYBRID_MSTR(DEVCRYPTO_DEFAULT_USE_SOFTDRIVERS) "]",
      ENGINE_CMD_FLAG_NUMERIC },
#endif
    { DEVCRYPTO_CMD_CIPHERS,
      "CIPHERS",
      "either ALL, NONE, or a comma-separated list of ciphers to enable [default=ALL]",
      ENGINE_CMD_FLAG_STRING },
#ifdef IMPLEMENT_DIGEST
    { DEVCRYPTO_CMD_DIGESTS,
      "DIGESTS",
      "either ALL, NONE, or a comma-separated list of digests to enable [default=NONE]",
      ENGINE_CMD_FLAG_STRING },
#endif
    { DEVCRYPTO_CMD_DUMP_INFO,
      "DUMP_INFO",
      "dump info about each algorithm to stderr",
      ENGINE_CMD_FLAG_NO_INPUT },
    { DEVCRYPTO_CMD_THRESHOLD,
      "THRESHOLD",
      "payload size threshold in bytes for /dev/crypto HW offload [default=" HYBRID_MSTR(DEVCRYPTO_DEFAULT_THRESHOLD) "]",
      ENGINE_CMD_FLAG_NUMERIC },
    { 0, NULL, NULL, 0 }
};

static int devcrypto_ctrl(ENGINE *e, int cmd, long i, void *p, void (*f)(void))
{
    int *new_list;

    (void)f;

    switch (cmd) {
#if defined(CIOCGSESSINFO) || defined(CIOCGSESSION2)
    case DEVCRYPTO_CMD_USE_SOFTDRIVERS:
        if (i != DEVCRYPTO_REQUIRE_ACCELERATED &&
            i != DEVCRYPTO_USE_SOFTWARE &&
            i != DEVCRYPTO_REJECT_SOFTWARE) {
            fprintf(stderr, "devcrypto: invalid value (%ld) for USE_SOFTDRIVERS\n", i);
            return 0;
        }
        if (use_softdrivers == i)
            return 1;
        use_softdrivers = (int)i;
#ifdef IMPLEMENT_DIGEST
        rebuild_known_digest_nids(e);
#endif
        rebuild_known_cipher_nids(e);
        return 1;
#endif

    case DEVCRYPTO_CMD_CIPHERS:
        if (p == NULL)
            return 1;
        if (OPENSSL_strcasecmp((const char *)p, "ALL") == 0) {
            devcrypto_select_all_ciphers(selected_ciphers);
        } else if (OPENSSL_strcasecmp((const char *)p, "NONE") == 0) {
            memset(selected_ciphers, 0, sizeof(selected_ciphers));
        } else {
            new_list = OPENSSL_zalloc(sizeof(selected_ciphers));
            if (new_list == NULL)
                return 0;
            if (!CONF_parse_list(p, ',', 1, cryptodev_select_cipher_cb, new_list)) {
                OPENSSL_free(new_list);
                return 0;
            }
            memcpy(selected_ciphers, new_list, sizeof(selected_ciphers));
            OPENSSL_free(new_list);
        }
        rebuild_known_cipher_nids(e);
        return 1;

#ifdef IMPLEMENT_DIGEST
    case DEVCRYPTO_CMD_DIGESTS:
        if (p == NULL)
            return 1;
        if (OPENSSL_strcasecmp((const char *)p, "ALL") == 0) {
            devcrypto_select_all_digests(selected_digests);
        } else if (OPENSSL_strcasecmp((const char *)p, "NONE") == 0) {
            memset(selected_digests, 0, sizeof(selected_digests));
        } else {
            new_list = OPENSSL_zalloc(sizeof(selected_digests));
            if (new_list == NULL)
                return 0;
            if (!CONF_parse_list(p, ',', 1, cryptodev_select_digest_cb, new_list)) {
                OPENSSL_free(new_list);
                return 0;
            }
            memcpy(selected_digests, new_list, sizeof(selected_digests));
            OPENSSL_free(new_list);
        }
        rebuild_known_digest_nids(e);
        return 1;
#endif

    case DEVCRYPTO_CMD_THRESHOLD:
        if (i < 0) {
            fprintf(stderr, "devcrypto: invalid negative THRESHOLD (%ld)\n", i);
            return 0;
        }
        hw_threshold = (size_t)i;
        return 1;

    case DEVCRYPTO_CMD_DUMP_INFO:
        dump_cipher_info();
#ifdef IMPLEMENT_DIGEST
        dump_digest_info();
#endif
        return 1;

    default:
        break;
    }
    return 0;
}

/******************************************************************************
 *
 * LOAD / UNLOAD
 *
 *****/

static int open_devcrypto(void)
{
    int fd;

    if (cfd >= 0)
        return 1;

    if ((fd = open("/dev/crypto", O_RDWR | O_CLOEXEC, 0)) < 0)
        return 0;

#ifdef CRIOGET
    if (ioctl(fd, CRIOGET, &cfd) < 0) {
        close(fd);
        cfd = -1;
        return 0;
    }
    close(fd);
    if (cfd >= 0) {
        int flags = fcntl(cfd, F_GETFD, 0);
        if (flags >= 0)
            fcntl(cfd, F_SETFD, flags | FD_CLOEXEC);
    }
#else
    cfd = fd;
#endif

    return 1;
}

static int close_devcrypto(void)
{
    int ret;

    pthread_mutex_lock(&cfd_lock);
    if (cfd < 0) {
        pthread_mutex_unlock(&cfd_lock);
        return 1;
    }
    ret = close(cfd);
    cfd = -1;
    pthread_mutex_unlock(&cfd_lock);
    return ret == 0;
}

static int devcrypto_unload(ENGINE *e)
{
    (void)e;
    destroy_all_cipher_methods();
#ifdef IMPLEMENT_DIGEST
    destroy_all_digest_methods();
#endif
    close_devcrypto();
    return 1;
}

static int bind_devcrypto(ENGINE *e)
{
    if (!ENGINE_set_id(e, engine_devcrypto_id)
        || !ENGINE_set_name(e, "/dev/crypto hybrid engine")
        || !ENGINE_set_destroy_function(e, devcrypto_unload)
        || !ENGINE_set_cmd_defns(e, devcrypto_cmds)
        || !ENGINE_set_ctrl_function(e, devcrypto_ctrl))
        return 0;

    prepare_cipher_methods();
#ifdef IMPLEMENT_DIGEST
    prepare_digest_methods();
#endif

    return (ENGINE_set_ciphers(e, devcrypto_ciphers)
#ifdef IMPLEMENT_DIGEST
        && ENGINE_set_digests(e, devcrypto_digests)
#endif
    );
}

static int bind_helper(ENGINE *e, const char *id)
{
    if ((id && strcmp(id, engine_devcrypto_id) != 0)
        || !ensure_open_devcrypto())
        return 0;
    if (!bind_devcrypto(e)) {
        close_devcrypto();
        return 0;
    }
    return 1;
}

IMPLEMENT_DYNAMIC_CHECK_FN()
IMPLEMENT_DYNAMIC_BIND_FN(bind_helper)
