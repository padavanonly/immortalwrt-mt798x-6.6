#define NPU_MOD_ROLE		1u
#define NPU_MOD_CAVE_VA		0x4e10c000u
#define NPU_MOD_STATE_PA	0x09814000u
#define NPU_MOD_ORIG_HANDLER	0x4e108254u
#define NPU_MOD_HAS_RING5_CMDS	1u

#include "cave_common.h"

#define EIP202_CDR5_BASE	0x15685000u
#define EIP202_RDR5_BASE	0x15685800u

#define R5_BASE_LO		0x00u
#define R5_BASE_HI		0x04u
#define R5_RING_SIZE		0x18u
#define R5_DESC_SIZE		0x1cu
#define R5_CFG			0x20u
#define R5_DMA_CFG		0x24u
#define R5_THRESH		0x28u
#define R5_COUNT		0x2cu
#define R5_PROC_COUNT		0x30u
#define R5_PNTR			0x34u
#define R5_PROC_PNTR		0x38u
#define R5_STAT			0x3cu
#define R5_VERSION		0x7fcu

static inline void npu_mmio_w32(uint32_t addr, uint32_t val)
{
	*(volatile uint32_t *)(uintptr_t)addr = val;
}

static inline uint32_t npu_mmio_r32(uint32_t addr)
{
	return *(volatile uint32_t *)(uintptr_t)addr;
}

__attribute__((noinline, section(".text.mod_r5_mul")))
static uint32_t npu_mul_u32(uint32_t a, uint32_t b)
{
	uint32_t res = 0u;

	while (b) {
		if (b & 1u)
			res += a;
		a <<= 1u;
		b >>= 1u;
	}
	return res;
}

__attribute__((noinline, section(".text.mod_r5_rst")))
static void npu_ring5_hw_reset(void)
{
	__asm__ volatile("memw" ::: "memory");
	npu_mmio_w32(EIP202_CDR5_BASE + R5_COUNT, (1u << 31));
	npu_mmio_w32(EIP202_CDR5_BASE + R5_PROC_COUNT, (1u << 31));
	npu_mmio_w32(EIP202_CDR5_BASE + R5_PNTR, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_RING_SIZE, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_BASE_LO, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_BASE_HI, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_DESC_SIZE, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_CFG, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_DMA_CFG, 0x01000000u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_THRESH, 0u);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_STAT, 0xffu);

	npu_mmio_w32(EIP202_RDR5_BASE + R5_COUNT, (1u << 31));
	npu_mmio_w32(EIP202_RDR5_BASE + R5_PROC_COUNT, (1u << 31));
	npu_mmio_w32(EIP202_RDR5_BASE + R5_PNTR, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_PROC_PNTR, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_RING_SIZE, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_BASE_LO, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_BASE_HI, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_DESC_SIZE, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_CFG, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_DMA_CFG, 0x01800000u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_THRESH, 0u);
	npu_mmio_w32(EIP202_RDR5_BASE + R5_STAT, 0xffu);
	__asm__ volatile("memw" ::: "memory");
}

__attribute__((noinline, section(".text.mod_r5_init")))
static uint32_t npu_mod_ring5_init_cmd(volatile struct npu_mod_state *st,
				       struct npu_mbox_msg *msg)
{
	uint32_t sub = msg->msg2;
	uint32_t val = msg->msg3;

	if (sub == 0u) {
		st->ring5_cdr_pa = val;
	} else if (sub == 1u) {
		st->ring5_rdr_pa = val;
	} else if (sub == 2u) {
		st->ring5_cdr_desc_size = val;
	} else if (sub == 3u) {
		st->ring5_rdr_desc_size = val;
	} else if (sub == 4u) {
		st->ring5_cdr_dma_cfg = val;
	} else if (sub == 5u) {
		st->ring5_rdr_dma_cfg = val;
	} else if (sub == 6u) {
		uint32_t entries = val & 0xffu;
		uint32_t own_en = (val >> 8) & 1u;
		uint32_t stride = (st->ring5_cdr_desc_size >> 16) & 0xffu;
		uint32_t rd_stride = (st->ring5_rdr_desc_size >> 16) & 0xffu;
		uint32_t ver = npu_mmio_r32(EIP202_CDR5_BASE + R5_VERSION);
		uint32_t ring_words;

		if ((ver & 0xffffu) != 0x35cau ||
		    st->ring5_cdr_pa == 0u || st->ring5_rdr_pa == 0u ||
		    entries == 0u || entries > 64u ||
		    stride == 0u || stride != rd_stride) {
			st->last_err = 0x86000001u;
			msg->msg1 = 0xdead0086u;
			msg->msg2 = ver;
			msg->msg3 = stride;
			msg->msg4 = rd_stride;
			return 4u;
		}

		ring_words = npu_mul_u32(entries, stride);
		st->ring5_size = entries;
		st->ring5_rdr_own_en = own_en;
		st->ring5_cdr_idx = 0u;
		st->ring5_rdr_idx = 0u;

		npu_ring5_hw_reset();

		npu_mmio_w32(EIP202_CDR5_BASE + R5_BASE_LO, st->ring5_cdr_pa);
		npu_mmio_w32(EIP202_CDR5_BASE + R5_BASE_HI, 0u);
		npu_mmio_w32(EIP202_CDR5_BASE + R5_RING_SIZE,
			     (ring_words & 0x3fffffu) << 2);
		npu_mmio_w32(EIP202_CDR5_BASE + R5_DESC_SIZE,
			     st->ring5_cdr_desc_size);
		npu_mmio_w32(EIP202_CDR5_BASE + R5_CFG,
			     ((stride & 0x3ffu) << 16) | (stride & 0xffffu));
		npu_mmio_w32(EIP202_CDR5_BASE + R5_DMA_CFG,
			     st->ring5_cdr_dma_cfg);
		npu_mmio_w32(EIP202_CDR5_BASE + R5_THRESH, 0u);

		npu_mmio_w32(EIP202_RDR5_BASE + R5_BASE_LO, st->ring5_rdr_pa);
		npu_mmio_w32(EIP202_RDR5_BASE + R5_BASE_HI, 0u);
		npu_mmio_w32(EIP202_RDR5_BASE + R5_RING_SIZE,
			     (ring_words & 0x3fffffu) << 2);
		npu_mmio_w32(EIP202_RDR5_BASE + R5_DESC_SIZE,
			     st->ring5_rdr_desc_size);
		npu_mmio_w32(EIP202_RDR5_BASE + R5_CFG,
			     (own_en ? (1u << 31) : 0u) |
			     ((stride & 0xfffu) << 16) | (stride & 0xffffu));
		npu_mmio_w32(EIP202_RDR5_BASE + R5_THRESH,
			     ring_words & 0x3fffffu);
		npu_mmio_w32(EIP202_RDR5_BASE + R5_DMA_CFG,
			     st->ring5_rdr_dma_cfg);

		st->feature_flags |= NPU_MOD_FLAG_RING5_ACTIVE;
		__asm__ volatile("memw" ::: "memory");

		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = ver;
		msg->msg3 = ring_words;
		msg->msg4 = st->feature_flags;
		return 4u;
	} else {
		msg->msg1 = 0xdead0086u;
		msg->msg2 = sub;
		msg->msg3 = val;
		msg->msg4 = 0u;
		return 4u;
	}

	__asm__ volatile("memw" ::: "memory");
	msg->msg1 = NPU_MOD_MAGIC;
	msg->msg2 = sub;
	msg->msg3 = val;
	msg->msg4 = st->feature_flags;
	return 4u;
}

__attribute__((noinline, section(".text.mod_r5_run")))
static uint32_t npu_mod_ring5_run_cmd(volatile struct npu_mod_state *st,
				      struct npu_mbox_msg *msg)
{
	uint32_t prep_words = msg->msg2 ? msg->msg2 : 32u;
	uint32_t max_polls = msg->msg3;
	uint32_t polls, proc_raw = 0u, cdr_stat, rdr_stat;
	uint32_t t0 = 0u, t1 = 0u, cycles, done = 0u;

	if (!(st->feature_flags & NPU_MOD_FLAG_RING5_ACTIVE) ||
	    prep_words == 0u || prep_words > 0x3fffu) {
		st->ring5_err++;
		st->last_err = 0x87000001u;
		msg->msg1 = 0xdead0087u;
		msg->msg2 = st->feature_flags;
		msg->msg3 = prep_words;
		msg->msg4 = 0u;
		return 4u;
	}

	if (max_polls < 1000u)
		max_polls = 100000u;
	if (max_polls > 500000u)
		max_polls = 500000u;

	__asm__ volatile("rsr %0, ccount" : "=r"(t0));
	__asm__ volatile("memw" ::: "memory");
	npu_mmio_w32(EIP202_RDR5_BASE + R5_COUNT, (prep_words & 0x3fffu) << 2);
	__asm__ volatile("memw" ::: "memory");
	npu_mmio_w32(EIP202_CDR5_BASE + R5_COUNT, (prep_words & 0x3fffu) << 2);
	__asm__ volatile("memw" ::: "memory");

	for (polls = 0u; polls < max_polls; polls++) {
		proc_raw = npu_mmio_r32(EIP202_RDR5_BASE + R5_PROC_COUNT);
		if (((proc_raw >> 2) & 0x3fffffu) >= prep_words ||
		    ((proc_raw >> 24) & 0x7fu) >= 1u) {
			done = 1u;
			break;
		}
	}
	__asm__ volatile("rsr %0, ccount" : "=r"(t1));
	cycles = t1 - t0;

	cdr_stat = npu_mmio_r32(EIP202_CDR5_BASE + R5_STAT);
	rdr_stat = npu_mmio_r32(EIP202_RDR5_BASE + R5_STAT);
	st->ring5_last_stat = ((cdr_stat & 0xffffu) << 16) | (rdr_stat & 0xffffu);
	st->ring5_last_cycles = cycles;

	if (!done) {
		st->ring5_err++;
		st->last_err = 0x87000002u;
		msg->msg1 = 0xdead0087u;
		msg->msg2 = st->ring5_last_stat;
		msg->msg3 = cycles;
		msg->msg4 = proc_raw;
		return 4u;
	}

	npu_mmio_w32(EIP202_RDR5_BASE + R5_PROC_COUNT,
		     (1u << 24) | ((prep_words & 0x3fffu) << 2));
	npu_mmio_w32(EIP202_RDR5_BASE + R5_STAT, 0xffu);
	npu_mmio_w32(EIP202_CDR5_BASE + R5_STAT, 0xffu);
	st->ring5_ok++;
	__asm__ volatile("memw" ::: "memory");

	msg->msg1 = NPU_MOD_MAGIC;
	msg->msg2 = st->ring5_last_stat;
	msg->msg3 = cycles;
	msg->msg4 = proc_raw;
	return 4u;
}

__attribute__((noinline, section(".text.mod_r5_disp")))
static uint32_t npu_mod_ring5_dispatch(volatile struct npu_mod_state *st,
				       uint32_t cmd, struct npu_mbox_msg *msg)
{
	npu_mod_ensure_state_init(st);

	if (cmd == NPU_MOD_CMD_RING5_INIT)
		return npu_mod_ring5_init_cmd(st, msg);
	if (cmd == NPU_MOD_CMD_RING5_RUN)
		return npu_mod_ring5_run_cmd(st, msg);
	if (cmd == NPU_MOD_CMD_RING5_RESET) {
		st->feature_flags &= ~NPU_MOD_FLAG_RING5_ACTIVE;
		st->ring5_cdr_pa = 0u;
		st->ring5_rdr_pa = 0u;
		st->ring5_size = 0u;
		npu_ring5_hw_reset();
		__asm__ volatile("memw" ::: "memory");
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = 0u;
		msg->msg3 = 0u;
		msg->msg4 = st->feature_flags;
		return 4u;
	}

	msg->msg1 = 0xdead0088u;
	msg->msg2 = cmd;
	msg->msg3 = 0u;
	msg->msg4 = 0u;
	return 4u;
}

#define NPU_STOCK_NET_RECV	0x4e106a54u
#define NPU_STOCK_TDMA_SEND	0x4e1057a8u
#define NPU_STOCK_SET_QID	0x4e1058f0u
#define NPU_STOCK_FWD_CPU	0x4e105934u
#define NPU_STOCK_DHI		0x4e100cb0u

typedef uint32_t (*npu_net_recv_fn)(void *pkt);
typedef int (*npu_tdma_send_fn)(void *pkt);
typedef void (*npu_tdma_set_qid_fn)(void *pkt, uint8_t qid);
typedef void (*npu_tdma_fwd_cpu_fn)(void *pkt);
typedef void (*npu_dhi_fn)(uint32_t addr, uint32_t size);

static inline uint16_t npu_rd_be16(const uint8_t *p)
{
	return ((uint16_t)p[0] << 8) | (uint16_t)p[1];
}

__attribute__((noinline, section(".text.mod_rx_ack")))
static int npu_pkt_is_pure_tcp_ack(void *pkt)
{
	uint32_t buf_ptr = *(const volatile uint32_t *)((uintptr_t)pkt + 40u);
	int32_t headroom = (int32_t)*(const volatile int16_t *)((uintptr_t)pkt + 52u);
	uint32_t pkt_len = (uint32_t)*(const volatile uint16_t *)((uintptr_t)pkt + 62u);
	uint32_t data_base, frame_addr, off, vcnt, tcp_off, l4_len;
	const uint8_t *p;
	uint16_t etype;

	if (buf_ptr == 0u || headroom < 0 || headroom >= 1024 ||
	    pkt_len < 54u || pkt_len > 128u)
		return 0;

	data_base = *(const volatile uint32_t *)((uintptr_t)buf_ptr + 4u);
	if (!((data_base >= 0x09700000u && data_base <= 0x097fffffu) ||
	      (data_base >= 0x4e000000u && data_base <= 0x4e3fffffu)))
		return 0;

	frame_addr = data_base + (uint32_t)headroom;
	if ((frame_addr & 0xf0000000u) == 0x40000000u)
		((npu_dhi_fn)(uintptr_t)NPU_STOCK_DHI)(frame_addr & ~127u, 256u);

	p = (const uint8_t *)(uintptr_t)frame_addr;
	off = 12u;
	if (off + 2u > pkt_len)
		return 0;
	etype = npu_rd_be16(p + off);
	off += 2u;

	for (vcnt = 0u; vcnt < 2u; vcnt++) {
		if (etype != 0x8100u && etype != 0x88a8u)
			break;
		if (off + 4u > pkt_len)
			return 0;
		etype = npu_rd_be16(p + off + 2u);
		off += 4u;
	}

	if (etype == 0x8864u) {
		uint16_t ppp;

		if (off + 8u > pkt_len)
			return 0;
		ppp = npu_rd_be16(p + off + 6u);
		off += 8u;
		if (ppp == 0x0021u)
			etype = 0x0800u;
		else if (ppp == 0x0057u)
			etype = 0x86ddu;
		else
			return 0;
	}

	if (etype == 0x0800u) {
		uint32_t ihl, tot_len;

		if (off + 20u > pkt_len || (p[off] >> 4) != 4u)
			return 0;
		ihl = (uint32_t)(p[off] & 0x0fu) << 2;
		if (ihl < 20u || p[off + 9u] != 6u)
			return 0;
		if ((npu_rd_be16(p + off + 6u) & 0x3fffu) != 0u)
			return 0;
		tot_len = (uint32_t)npu_rd_be16(p + off + 2u);
		if (tot_len < ihl + 20u || off + tot_len > pkt_len)
			return 0;
		tcp_off = off + ihl;
		l4_len = tot_len - ihl;
	} else if (etype == 0x86ddu) {
		uint32_t plen;

		if (off + 40u > pkt_len || (p[off] >> 4) != 6u)
			return 0;
		if (p[off + 6u] != 6u)
			return 0;
		plen = (uint32_t)npu_rd_be16(p + off + 4u);
		if (plen < 20u || off + 40u + plen > pkt_len)
			return 0;
		tcp_off = off + 40u;
		l4_len = plen;
	} else {
		return 0;
	}

	{
		uint32_t doff = (uint32_t)(p[tcp_off + 12u] >> 4) << 2;
		uint8_t flags = p[tcp_off + 13u];

		return (doff >= 20u && l4_len == doff && (flags & 0x17u) == 0x10u) ? 1 : 0;
	}
}

__attribute__((section(".text.rx_hook"), used))
uint32_t mod_rx_dispatch(void *pkt)
{
	uint8_t tops_entry = *(const volatile uint8_t *)((uintptr_t)pkt + 68u) & 0x3fu;
	volatile struct npu_mod_state *st = MOD_STATE_PTR();
	volatile struct npu_mod_core_counters *cc = &st->per_core[npu_mod_core_slot()];

	if (tops_entry != 26u && tops_entry != 27u) {
		cc->rx_hook_pass++;
		return ((npu_net_recv_fn)(uintptr_t)NPU_STOCK_NET_RECV)(pkt);
	}

	npu_mod_ensure_state_init(st);

	if (tops_entry == 26u) {
		if ((st->feature_flags & NPU_MOD_FLAG_ACK_PRIO) &&
		    npu_pkt_is_pure_tcp_ack(pkt)) {
			uint32_t qid = st->ack_prio_qid;

			if (!NPU_MOD_QID_IS_VALID(qid))
				qid = NPU_MOD_DEFAULT_ACK_QID;
			((npu_tdma_set_qid_fn)(uintptr_t)NPU_STOCK_SET_QID)(pkt, (uint8_t)qid);
			cc->ack_hit++;
		} else {
			cc->ack_pass++;
		}
		return (uint32_t)((npu_tdma_send_fn)(uintptr_t)NPU_STOCK_TDMA_SEND)(pkt);
	}

	/* tops_entry == 27u: MUST reset pkt+69 via tdma_fwd_cpu BEFORE stamping verdict */
	((npu_tdma_fwd_cpu_fn)(uintptr_t)NPU_STOCK_FWD_CPU)(pkt);

	if (st->feature_flags & NPU_MOD_FLAG_ANTIFLOOD) {
		uint32_t now = 0u, lim, per_core;

		__asm__ volatile("rsr %0, ccount" : "=r"(now));
		if (cc->flood_win_start == 0u ||
		    (uint32_t)(now - cc->flood_win_start) >= 800000000u) {
			cc->flood_win_start = now;
			cc->flood_win_cnt = 0u;
		}
		lim = st->antiflood_pps_limit;
		per_core = (lim == 0u) ? 0u : ((lim + 3u) >> 2);
		if (cc->flood_win_cnt >= per_core) {
			*(volatile uint8_t *)((uintptr_t)pkt + 69u) = 0x82u;
			cc->flood_drop++;
		} else {
			cc->flood_win_cnt++;
			*(volatile uint8_t *)((uintptr_t)pkt + 69u) = 0x81u;
			cc->flood_pass++;
		}
	} else {
		*(volatile uint8_t *)((uintptr_t)pkt + 69u) = 0x81u;
		cc->flood_pass++;
	}

	return (uint32_t)((npu_tdma_send_fn)(uintptr_t)NPU_STOCK_TDMA_SEND)(pkt);
}
