#ifndef _NPU_FW_MOD_CAVE_COMMON_H_
#define _NPU_FW_MOD_CAVE_COMMON_H_

#include <stdint.h>

#ifndef NPU_MOD_ROLE
#error "NPU_MOD_ROLE must be defined (0=mgmt, 1=offload)"
#endif

#ifndef NPU_MOD_CAVE_VA
#error "NPU_MOD_CAVE_VA must be defined"
#endif

#ifndef NPU_MOD_STATE_PA
#error "NPU_MOD_STATE_PA must be defined (uncached alias 0x0922C000 or 0x09814000)"
#endif

#ifndef NPU_MOD_ORIG_HANDLER
#error "NPU_MOD_ORIG_HANDLER must be defined"
#endif

#define NPU_MOD_MAGIC		0x4d4f4431u /* "MOD1" */
#define NPU_MOD_STATE_MAGIC	0x4d535431u /* "MST1" */
#define NPU_MOD_ABI_VERSION	0x00020000u

#define NPU_MOD_CMD_PING	0x80u
#define NPU_MOD_CMD_READ32	0x81u
#define NPU_MOD_CMD_STAT_ECHO	0x82u
#define NPU_MOD_CMD_TELEMETRY	0x83u
#define NPU_MOD_CMD_CONFIG	0x84u
#define NPU_MOD_CMD_STATS	0x85u
#define NPU_MOD_CMD_RING5_INIT	0x86u
#define NPU_MOD_CMD_RING5_RUN	0x87u
#define NPU_MOD_CMD_RING5_RESET	0x88u

#define NPU_MOD_FLAG_ACK_PRIO		(1u << 0)
#define NPU_MOD_FLAG_ANTIFLOOD		(1u << 1)
#define NPU_MOD_FLAG_RING5_ACTIVE	(1u << 2)

#define NPU_MOD_DEFAULT_ACK_QID		13u
#define NPU_MOD_MAX_QID			63u
#define NPU_MOD_QID_IS_VALID(q)		((q) <= NPU_MOD_MAX_QID && (q) != 14u && (q) != 15u)
#define NPU_MOD_DEFAULT_FLOOD_PPS	1000u

struct npu_mbox_msg {
	uint32_t msg1;
	uint32_t msg2;
	uint32_t msg3;
	uint32_t msg4;
};

struct npu_mod_core_counters {
	uint32_t ack_hit;
	uint32_t ack_pass;
	uint32_t flood_pass;
	uint32_t flood_drop;
	uint32_t rx_hook_pass;
	uint32_t flood_win_start;
	uint32_t flood_win_cnt;
	uint32_t last_err;
};

/*
 * Shared mutable state strictly placed in hardware-uncached physical L2SRAM alias
 * (TOP 0x0922C000..0x0922FFFF for mgmt, CLUST 0x09814000..0x09817FFF for offload).
 * Never map or access this struct through cached 0x4E10xxxx VA.
 */
struct npu_mod_state {
	uint32_t magic;
	uint32_t feature_flags;
	uint32_t ack_prio_qid;
	uint32_t antiflood_pps_limit;
	uint32_t ring5_cdr_pa;
	uint32_t ring5_rdr_pa;
	uint32_t ring5_sa_base;
	uint32_t ring5_size;
	uint32_t ack_hit;
	uint32_t ack_pass;
	uint32_t flood_pass;
	uint32_t flood_drop;
	uint32_t ring5_ok;
	uint32_t ring5_err;
	uint32_t rx_hook_pass;
	uint32_t last_err;
	uint32_t ring5_cdr_idx;
	uint32_t ring5_rdr_idx;
	uint32_t ring5_cdr_desc_size;
	uint32_t ring5_rdr_desc_size;
	uint32_t ring5_cdr_dma_cfg;
	uint32_t ring5_rdr_dma_cfg;
	uint32_t ring5_rdr_own_en;
	uint32_t ring5_last_stat;
	uint32_t ring5_last_cycles;
	uint32_t reserved[7];
	struct npu_mod_core_counters per_core[4];
} __attribute__((aligned(128)));

/*
 * Placed in .mod_state (boot-zeroed at state_pa by NPU firmware loader).
 */
volatile struct npu_mod_state mod_state_area __attribute__((section(".mod_state"), used));

#define MOD_STATE_PTR() ((volatile struct npu_mod_state *)&mod_state_area)

typedef uint32_t (*npu_mbox_handler_fn)(void *mdev, struct npu_mbox_msg *msg);

static inline uint32_t npu_mod_core_slot(void)
{
	uint32_t prid = 0u;

	__asm__ volatile("rsr %0, prid" : "=r"(prid));
	return prid & 3u;
}

/*
 * PREFCTL (SR 40 = 0x28) is missing from LLVM-21 Xtensa tablegen, so we read it
 * via a tiny deterministic helper whose exact bytes (entry a1,32; or a7,a1,a1;
 * rsr a2, 40 [0x20,0x28,0x03]; retw.n) match stock IRAM0 WSR a2,40 [0x20,0x28,0x13].
 */
__attribute__((noinline, section(".text.mod_prefctl")))
static uint32_t npu_mod_read_prefctl(void)
{
	register uint32_t v __asm__("a2");

	__asm__ volatile(".byte 0x20, 0x28, 0x03" : "=r"(v));
	return v;
}

__attribute__((noinline, section(".text.mod_helper_init")))
static void npu_mod_ensure_state_init(volatile struct npu_mod_state *st)
{
	if (st->magic != NPU_MOD_STATE_MAGIC) {
		st->ack_prio_qid = NPU_MOD_DEFAULT_ACK_QID;
		st->antiflood_pps_limit = NPU_MOD_DEFAULT_FLOOD_PPS;
		__asm__ volatile("memw" ::: "memory");
		st->magic = NPU_MOD_STATE_MAGIC;
	}
}

__attribute__((noinline, section(".text.mod_helper_sum")))
static uint32_t npu_mod_sum_field(volatile struct npu_mod_state *st, uint32_t base_val, uint32_t off)
{
	uint32_t sum = base_val;
	uint32_t i;

	for (i = 0u; i < 4u; i++) {
		const volatile uint32_t *p =
			(const volatile uint32_t *)((uintptr_t)&st->per_core[i] + off);
		sum += *p;
	}
	return sum;
}

#define npu_offsetof(type, member) ((uint32_t)__builtin_offsetof(type, member))

__attribute__((noinline, section(".text.mod_helper_cfg")))
static uint32_t npu_mod_handle_config(volatile struct npu_mod_state *st,
				      struct npu_mbox_msg *msg)
{
	uint32_t sub = msg->msg2;
	uint32_t val = msg->msg3;
	uint32_t old_flags;

	npu_mod_ensure_state_init(st);
	old_flags = st->feature_flags;

	if (sub == 0u) {
		/* Set Route A policy flags (bits 0..1); keep BIT(2) owned by Ring5 cmds */
		uint32_t new_flags = (val & 0x3u) | (old_flags & NPU_MOD_FLAG_RING5_ACTIVE);

		st->feature_flags = new_flags;
		__asm__ volatile("memw" ::: "memory");
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = old_flags;
		msg->msg3 = new_flags;
		msg->msg4 = st->ack_prio_qid;
		return 4u;
	}

	if (sub == 1u) {
		if (!NPU_MOD_QID_IS_VALID(val)) {
			msg->msg1 = 0xdead0084u;
			msg->msg2 = val;
			msg->msg3 = NPU_MOD_MAX_QID;
			msg->msg4 = old_flags;
			return 4u;
		}
		st->ack_prio_qid = val;
		__asm__ volatile("memw" ::: "memory");
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = st->ack_prio_qid;
		msg->msg3 = old_flags;
		msg->msg4 = 0u;
		return 4u;
	}

	if (sub == 2u) {
		st->antiflood_pps_limit = val;
		__asm__ volatile("memw" ::: "memory");
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = st->antiflood_pps_limit;
		msg->msg3 = old_flags;
		msg->msg4 = 0u;
		return 4u;
	}

	if (sub == 3u) {
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = st->feature_flags;
		msg->msg3 = st->ack_prio_qid;
		msg->msg4 = st->antiflood_pps_limit;
		return 4u;
	}

	if (sub == 0x10u || sub == 0x11u) {
		uint32_t bit = val & 0x3u;
		uint32_t new_flags = (sub == 0x10u) ? (old_flags | bit) : (old_flags & ~bit);

		st->feature_flags = new_flags;
		__asm__ volatile("memw" ::: "memory");
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = old_flags;
		msg->msg3 = new_flags;
		msg->msg4 = st->ack_prio_qid;
		return 4u;
	}

	msg->msg1 = 0xdead0084u;
	msg->msg2 = sub;
	msg->msg3 = old_flags;
	msg->msg4 = 0u;
	return 4u;
}

__attribute__((noinline, section(".text.mod_helper_stats")))
static uint32_t npu_mod_handle_stats(volatile struct npu_mod_state *st,
				     struct npu_mbox_msg *msg)
{
	uint32_t sub = msg->msg2;
	uint32_t i;

	npu_mod_ensure_state_init(st);

	if (sub == 0u) {
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = npu_mod_sum_field(st, st->ack_hit,
					      npu_offsetof(struct npu_mod_core_counters, ack_hit));
		msg->msg3 = npu_mod_sum_field(st, st->ack_pass,
					      npu_offsetof(struct npu_mod_core_counters, ack_pass));
		msg->msg4 = npu_mod_sum_field(st, st->rx_hook_pass,
					      npu_offsetof(struct npu_mod_core_counters, rx_hook_pass));
		return 4u;
	}

	if (sub == 1u) {
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = npu_mod_sum_field(st, st->flood_pass,
					      npu_offsetof(struct npu_mod_core_counters, flood_pass));
		msg->msg3 = npu_mod_sum_field(st, st->flood_drop,
					      npu_offsetof(struct npu_mod_core_counters, flood_drop));
		msg->msg4 = st->ring5_ok;
		return 4u;
	}

	if (sub == 2u) {
		uint32_t err = st->last_err;

		for (i = 0u; i < 4u; i++) {
			if (st->per_core[i].last_err)
				err = st->per_core[i].last_err;
		}
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = st->ring5_err;
		msg->msg3 = err;
		msg->msg4 = st->feature_flags;
		return 4u;
	}

	if (sub == 3u) {
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = st->ring5_cdr_pa;
		msg->msg3 = st->ring5_rdr_pa;
		msg->msg4 = st->ring5_size;
		return 4u;
	}

	if (sub == 0xffu) {
		st->ack_hit = 0u;
		st->ack_pass = 0u;
		st->flood_pass = 0u;
		st->flood_drop = 0u;
		st->ring5_ok = 0u;
		st->ring5_err = 0u;
		st->rx_hook_pass = 0u;
		st->last_err = 0u;
		for (i = 0u; i < 4u; i++) {
			st->per_core[i].ack_hit = 0u;
			st->per_core[i].ack_pass = 0u;
			st->per_core[i].flood_pass = 0u;
			st->per_core[i].flood_drop = 0u;
			st->per_core[i].rx_hook_pass = 0u;
			st->per_core[i].flood_win_start = 0u;
			st->per_core[i].flood_win_cnt = 0u;
			st->per_core[i].last_err = 0u;
		}
		__asm__ volatile("memw" ::: "memory");
		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = 0u;
		msg->msg3 = 0u;
		msg->msg4 = st->feature_flags;
		return 4u;
	}

	msg->msg1 = 0xdead0085u;
	msg->msg2 = sub;
	msg->msg3 = st->feature_flags;
	msg->msg4 = 0u;
	return 4u;
}

#ifdef NPU_MOD_HAS_RING5_CMDS
static uint32_t npu_mod_ring5_dispatch(volatile struct npu_mod_state *st,
				       uint32_t cmd, struct npu_mbox_msg *msg);
#endif

__attribute__((section(".text.entry"), used))
uint32_t mod_misc_handler(void *mdev, struct npu_mbox_msg *msg)
{
	uint32_t cmd = msg->msg1;
	volatile struct npu_mod_state *st = MOD_STATE_PTR();

	if (cmd == NPU_MOD_CMD_PING) {
		uint32_t arg1 = msg->msg2;

		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = NPU_MOD_ABI_VERSION | (uint32_t)NPU_MOD_ROLE;
		msg->msg3 = (uint32_t)NPU_MOD_CAVE_VA;
		msg->msg4 = arg1 ^ 0x5a5aa5a5u;
		return 4u;
	}

	if (cmd == NPU_MOD_CMD_READ32) {
		uint32_t addr = msg->msg2;
		uint32_t val;

		if (addr == 0u || (addr & 3u) != 0u) {
			msg->msg1 = 0xdead0001u;
			msg->msg2 = addr;
			msg->msg3 = 0u;
			msg->msg4 = 0u;
			return 4u;
		}

		__asm__ volatile("memw" ::: "memory");
		val = *(volatile uint32_t *)(uintptr_t)addr;
		__asm__ volatile("memw" ::: "memory");

		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = addr;
		msg->msg3 = val;
		msg->msg4 = 0u;
		return 4u;
	}

	if (cmd == NPU_MOD_CMD_STAT_ECHO) {
		uint32_t arg2 = msg->msg3;

		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = (uint32_t)NPU_MOD_ORIG_HANDLER;
		msg->msg3 = arg2 ^ 0xa5a55a5au;
		msg->msg4 = (uint32_t)(uintptr_t)&mod_state_area;
		return 4u;
	}

	if (cmd == NPU_MOD_CMD_TELEMETRY) {
		uint32_t sub = msg->msg2;
		uint32_t role_abi = NPU_MOD_ABI_VERSION | (uint32_t)NPU_MOD_ROLE;

		if (sub == 0u) {
			uint32_t ccount = 0u, prid = 0u;

			__asm__ volatile("rsr %0, ccount" : "=r"(ccount));
			__asm__ volatile("rsr %0, prid" : "=r"(prid));
			msg->msg1 = NPU_MOD_MAGIC;
			msg->msg2 = ccount;
			msg->msg3 = prid;
			msg->msg4 = role_abi;
			return 4u;
		}

		if (sub == 1u) {
			uint32_t cfg0 = 0u, cfg1 = 0u;

			__asm__ volatile("rsr %0, 176" : "=r"(cfg0));
			__asm__ volatile("rsr %0, 208" : "=r"(cfg1));
			msg->msg1 = NPU_MOD_MAGIC;
			msg->msg2 = cfg0;
			msg->msg3 = cfg1;
			msg->msg4 = role_abi;
			return 4u;
		}

		if (sub == 2u) {
			uint32_t memctl = 0u, vecbase = 0u, prefctl = 0u;

			__asm__ volatile("rsr %0, memctl" : "=r"(memctl));
			__asm__ volatile("rsr %0, vecbase" : "=r"(vecbase));
			prefctl = npu_mod_read_prefctl();
			msg->msg1 = NPU_MOD_MAGIC;
			msg->msg2 = memctl;
			msg->msg3 = vecbase;
			msg->msg4 = prefctl;
			return 4u;
		}

		msg->msg1 = NPU_MOD_MAGIC;
		msg->msg2 = 0xffffffffu;
		msg->msg3 = sub;
		msg->msg4 = role_abi;
		return 4u;
	}

	if (cmd == NPU_MOD_CMD_CONFIG)
		return npu_mod_handle_config(st, msg);

	if (cmd == NPU_MOD_CMD_STATS)
		return npu_mod_handle_stats(st, msg);

#ifdef NPU_MOD_HAS_RING5_CMDS
	if (cmd >= NPU_MOD_CMD_RING5_INIT && cmd <= NPU_MOD_CMD_RING5_RESET)
		return npu_mod_ring5_dispatch(st, cmd, msg);
#endif

	return ((npu_mbox_handler_fn)(uintptr_t)NPU_MOD_ORIG_HANDLER)(mdev, msg);
}

#endif /* _NPU_FW_MOD_CAVE_COMMON_H_ */
