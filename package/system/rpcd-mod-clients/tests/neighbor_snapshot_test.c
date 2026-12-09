// SPDX-License-Identifier: Apache-2.0
/*
 * Host-side checks for the neighbour snapshot callback in discover.c.
 * discover.c is included directly so the real callback and libnl-tiny
 * attribute parsing run against kernel-shaped RTM_NEWNEIGH records;
 * see run.sh for the build.
 */
#include "../src/discover.c"

/* Symbols that live in other translation units of the plugin. */
int clients_traffic_init(struct ubus_context *ctx) { return 0; }
int clients_webprobe_init(struct ubus_context *ctx) { return 0; }

static int failures;
#define CHECK(cond, ...) do { \
	if (cond) printf("PASS "); else { printf("FAIL "); failures++; } \
	printf(__VA_ARGS__); printf("\n"); } while (0)

static const uint8_t v6a[16] = { 0x20,0x01,0x0d,0xb8,0,0,0,0,0,0,0,0,0,0,0,1 };
static const uint8_t v6b[16] = { 0x20,0x01,0x0d,0xb8,0,0,0,0,0,0,0,0,0,0,0,2 };
static const uint8_t v6ll[16] = { 0xfe,0x80,0,0,0,0,0,0,0,0,0,0,0,0,0,3 };
static const uint8_t v4[4] = { 192, 168, 1, 9 };
static const uint8_t mac1[6] = { 0xaa, 0xbb, 0xcc, 0, 0, 1 };
static const uint8_t mac_multicast[6] = { 0x33, 0x33, 0, 0, 0, 1 };
static const uint8_t zero_mac_bytes[6];
static const uint8_t tunnel_ll4[4] = { 10, 1, 1, 1 };

static void fresh(struct neigh_ctx *n)
{
	free(n->entries);
	memset(n, 0, sizeof(*n));
	n->entries = calloc(NEIGH_SNAP_MAX, sizeof(*n->entries));
	n->d.lan_ifindices[0] = 3;
	n->d.n_lan_ifindices = 1;
	n->d.dump_status = DISCOVER_DUMP_PENDING;
}

static int feed_on(struct neigh_ctx *n, int ifindex, int family, int state,
		   const void *dst, size_t dlen, const void *mac, size_t mlen)
{
	struct nl_msg *m = nlmsg_alloc_simple(RTM_NEWNEIGH, NLM_F_MULTI);
	struct ndmsg nd = { .ndm_family = family, .ndm_ifindex = ifindex, .ndm_state = state };
	int r;

	nlmsg_append(m, &nd, sizeof(nd), 0);
	if (dst) nla_put(m, NDA_DST, dlen, dst);
	if (mac) nla_put(m, NDA_LLADDR, mlen, mac);
	r = nl_cb_snapshot_neigh(m, n);
	nlmsg_free(m);
	return r;
}

static int feed(struct neigh_ctx *n, int family, int state,
		const void *dst, size_t dlen, const void *mac, size_t mlen)
{
	return feed_on(n, 3, family, state, dst, dlen, mac, mlen);
}

int main(void)
{
	struct neigh_ctx n = { 0 };

	fresh(&n);
	feed(&n, AF_INET6, NUD_INCOMPLETE, v6a, 16, NULL, 0);
	feed(&n, AF_INET6, NUD_REACHABLE, v6b, 16, mac1, 6);
	CHECK(n.d.dump_status == DISCOVER_DUMP_PENDING && n.n == 1 && !n.skipped,
	      "INCOMPLETE (MAC not resolved yet) is ignored and the next record is kept (status=%d n=%zu)", n.d.dump_status, n.n);

	fresh(&n);
	feed(&n, AF_INET6, NUD_FAILED, v6a, 16, NULL, 0);
	feed(&n, AF_INET, NUD_NONE, v4, 4, NULL, 0);
	CHECK(n.d.dump_status == DISCOVER_DUMP_PENDING && n.n == 0, "FAILED and NONE records are ignored (status=%d)", n.d.dump_status);

	fresh(&n);
	feed(&n, AF_INET6, NUD_STALE, v6a, 16, NULL, 0);
	feed(&n, AF_INET6, NUD_REACHABLE, v6b, 16, mac1, 6);
	CHECK(n.d.dump_status == DISCOVER_DUMP_PENDING && n.n == 1 && n.skipped == 1,
	      "valid state without a link address is skipped and counted, not fatal (status=%d n=%zu skipped=%zu)", n.d.dump_status, n.n, n.skipped);

	fresh(&n);
	feed(&n, AF_INET, NUD_PERMANENT, v4, 4, tunnel_ll4, 4);
	feed(&n, AF_INET6, NUD_REACHABLE, v6b, 16, mac1, 6);
	CHECK(n.d.dump_status == DISCOVER_DUMP_PENDING && n.n == 1 && n.skipped == 1,
	      "4-byte tunnel link address is skipped and counted, not fatal (status=%d n=%zu skipped=%zu)", n.d.dump_status, n.n, n.skipped);

	fresh(&n);
	feed(&n, AF_INET6, NUD_REACHABLE, v6a, 8, mac1, 6);
	feed(&n, AF_INET6, NUD_REACHABLE, v6b, 16, mac1, 6);
	CHECK(n.d.dump_status == DISCOVER_DUMP_PENDING && n.n == 1 && n.skipped == 1,
	      "wrong-length destination is a per-record skip (status=%d n=%zu)", n.d.dump_status, n.n);

	fresh(&n);
	feed(&n, AF_INET6, NUD_REACHABLE, v6ll, 16, mac1, 6);
	feed(&n, AF_INET6, NUD_STALE, v6b, 16, zero_mac_bytes, 6);
	feed(&n, AF_INET6, NUD_STALE, v6b, 16, mac_multicast, 6);
	feed_on(&n, 9, AF_INET6, NUD_REACHABLE, v6b, 16, mac1, 6);
	CHECK(n.d.dump_status == DISCOVER_DUMP_PENDING && n.n == 1 && !n.skipped,
	      "link-local kept as online evidence; zero/multicast MAC and non-LAN ifindex ignored (n=%zu)", n.n);

	fresh(&n);
	{
		struct nl_msg *m = nlmsg_alloc_simple(RTM_NEWNEIGH, NLM_F_MULTI);
		struct ndmsg nd = { .ndm_family = AF_INET6, .ndm_ifindex = 3, .ndm_state = NUD_REACHABLE };
		int r;

		nlmsg_append(m, &nd, sizeof(nd), 0);
		nla_put(m, NDA_DST, 16, v6b);
		nlmsg_hdr(m)->nlmsg_len = NLMSG_LENGTH(2);
		r = nl_cb_snapshot_neigh(m, &n);
		nlmsg_free(m);
		CHECK(r == NL_STOP && n.d.dump_status == DISCOVER_DUMP_MALFORMED,
		      "a truncated message still fails the dump (status=%d)", n.d.dump_status);
	}

	fresh(&n);
	{
		struct nl_msg *m = nlmsg_alloc_simple(RTM_NEWNEIGH, NLM_F_MULTI | NLM_F_DUMP_INTR);
		struct ndmsg nd = { .ndm_family = AF_INET6, .ndm_ifindex = 3, .ndm_state = NUD_REACHABLE };

		nlmsg_append(m, &nd, sizeof(nd), 0);
		nla_put(m, NDA_DST, 16, v6b);
		nla_put(m, NDA_LLADDR, 6, mac1);
		nl_cb_snapshot_neigh(m, &n);
		nlmsg_free(m);
		CHECK(n.d.dump_status == DISCOVER_DUMP_INTERRUPTED, "an interrupted dump is still reported (status=%d)", n.d.dump_status);
	}

	printf("== %s (%d failures)\n", failures ? "FAILED" : "OK", failures);
	return failures ? 1 : 0;
}
