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

__attribute__((noinline, section(".text.mod_ring5")))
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

__attribute__((noinline, section(".text.mod_ring5")))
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

__attribute__((noinline, section(".text.mod_ring5")))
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

__attribute__((noinline, section(".text.mod_ring5")))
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

__attribute__((noinline, section(".text.mod_ring5")))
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
