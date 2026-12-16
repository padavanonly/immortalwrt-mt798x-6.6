/* SPDX-License-Identifier: Apache-2.0 */
/*
 * Client discovery helpers and rpcd plugin entry for rpcd-mod-clients.
 * Derived from rpcd-mod-luci/src/luci.c:
 *   Copyright (C) 2019 Jo-Philipp Wich <jo@mein.io>
 *   Original-Author (traffic/webprobe discovery hooks): coolsnowwolf <coolsnowwolf@gmail.com>
 *   Upstream: https://github.com/coolsnowwolf/luci (openwrt-25.12)
 *   Cherry-picked commits:
 *     8ac42d9a355f89ccd7414e17f65a6bff5ce62d95
 *     725ddc051fe44eac07cf39b70708e24bf1539bcc
 */

#define _GNU_SOURCE

#include <arpa/inet.h>
#include <ctype.h>
#include <errno.h>
#include <net/if.h>
#include <net/if_arp.h>
#include <netinet/ether.h>
#include <poll.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

#include <linux/rtnetlink.h>
#include <netlink/attr.h>
#include <netlink/errno.h>
#include <netlink/msg.h>
#include <netlink/socket.h>

#include <libubox/avl-cmp.h>
#include <libubox/avl.h>
#include <libubox/uloop.h>
#include <libubox/utils.h>
#include <libubus.h>
#include <uci.h>
#include <rpcd/plugin.h>

#include "clients.h"

enum discover_dump_status {
	DISCOVER_DUMP_PENDING,
	DISCOVER_DUMP_COMPLETE,
	DISCOVER_DUMP_FAILED,
	DISCOVER_DUMP_TIMEOUT,
	DISCOVER_DUMP_INTERRUPTED,
	DISCOVER_DUMP_OVERRUN,
	DISCOVER_DUMP_MALFORMED,
	DISCOVER_DUMP_INCOMPLETE,
	DISCOVER_DUMP_TRUNCATED,
	DISCOVER_DUMP_SCOPE,
	DISCOVER_DUMP_SCOPE_CHANGED,
	DISCOVER_DUMP_NOMEM,
	DISCOVER_DUMP_PARTIAL
};

struct discover_context {
	struct avl_tree avl;
	int wan_ifindices[64];
	size_t n_wan_ifindices;
	int lan_ifindices[64];
	char lan_ifnames[64][IFNAMSIZ];
	unsigned short lan_iftypes[64];
	size_t n_lan_ifindices;
	bool lan_scope_ready;
	enum discover_dump_status dump_status;
	uint64_t dump_deadline;
};

struct host_hint {
	struct avl_node avl;
	struct avl_tree ipaddrs;
	struct avl_tree ip6addrs;
};

#define HOST_HINT_PRIO_IGNORE -1
#define HOST_HINT_PRIO_NL     10

struct host_hint_addr {
	struct avl_node avl;
	int af;
	int prio;
	union {
		struct in_addr in;
		struct in6_addr in6;
	} addr;
};

static bool
ea_empty(struct ether_addr *ea)
{
	struct ether_addr empty = { 0 };

	return !memcmp(ea, &empty, sizeof(empty));
}

static char *
ea2str(struct ether_addr *ea)
{
	static char mac[18];

	if (!ea)
		return NULL;

	snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X",
	         ea->ether_addr_octet[0], ea->ether_addr_octet[1],
	         ea->ether_addr_octet[2], ea->ether_addr_octet[3],
	         ea->ether_addr_octet[4], ea->ether_addr_octet[5]);

	return mac;
}

static struct ether_addr *
duid2ea(const char *duid)
{
	static struct ether_addr ea;
	const char *p = NULL;
	size_t len;

	if (!duid)
		return NULL;

	for (len = 0; duid[len]; len++)
		if (!isxdigit((unsigned char)duid[len]))
			return NULL;

#define hex(x) \
	(((x) <= '9') ? ((x) - '0') : \
		(((x) <= 'F') ? ((x) - 'A' + 10) : \
			((x) - 'a' + 10)))

	switch (len) {
	case 28:
		if (!strncmp(duid, "00010001", 8))
			p = duid + 16;
		break;
	case 20:
		if (!strncmp(duid, "00030001", 8))
			p = duid + 8;
		break;
	case 12:
		p = duid;
		break;
	}

	if (!p)
		return NULL;

	ea.ether_addr_octet[0] = hex(p[0]) * 16 + hex(p[1]);
	ea.ether_addr_octet[1] = hex(p[2]) * 16 + hex(p[3]);
	ea.ether_addr_octet[2] = hex(p[4]) * 16 + hex(p[5]);
	ea.ether_addr_octet[3] = hex(p[6]) * 16 + hex(p[7]);
	ea.ether_addr_octet[4] = hex(p[8]) * 16 + hex(p[9]);
	ea.ether_addr_octet[5] = hex(p[10]) * 16 + hex(p[11]);

#undef hex
	return &ea;
}

static void strip_colon(char *str)
{
	char *pr = str, *pw = str;

	while (*pr) {
		*pw = *pr++;
		pw += (*pw != ':');
	}
	*pw = '\0';
}

#define DISCOVER_CFG_CACHE_MS 30000ULL
#define DISCOVER_MAX_LEASEFILES 16
#define DISCOVER_MAX_WAN_IFNAMES 64
#define DISCOVER_MAX_LAN_IFNAMES 64
#define DISCOVER_MAX_EXTRA_ZONES 8

struct cached_leasefile {
	char path[256];
	bool odhcpd;
};

struct discover_file_sig {
	bool present;
	time_t mtime_sec;
	long mtime_nsec;
	time_t ctime_sec;
	long ctime_nsec;
	off_t size;
	ino_t ino;
};

static struct discover_file_sig
discover_stat_sig(const char *path)
{
	struct stat st;
	struct discover_file_sig sig = { };

	if (stat(path, &st) == 0) {
		sig.present = true;
		sig.mtime_sec = st.st_mtim.tv_sec;
		sig.mtime_nsec = st.st_mtim.tv_nsec;
		sig.ctime_sec = st.st_ctim.tv_sec;
		sig.ctime_nsec = st.st_ctim.tv_nsec;
		sig.size = st.st_size;
		sig.ino = st.st_ino;
	}
	return sig;
}

static bool
discover_file_sig_eq(const struct discover_file_sig *a,
		     const struct discover_file_sig *b)
{
	if (a->present != b->present)
		return false;
	if (!a->present)
		return true;
	return a->mtime_sec == b->mtime_sec &&
	       a->mtime_nsec == b->mtime_nsec &&
	       a->ctime_sec == b->ctime_sec &&
	       a->ctime_nsec == b->ctime_nsec &&
	       a->size == b->size &&
	       a->ino == b->ino;
}

static struct {
	struct cached_leasefile entries[DISCOVER_MAX_LEASEFILES];
	size_t count;
	struct discover_file_sig dhcp_sig;
	uint64_t ts;
	bool valid;
} lease_cache = { };

static struct {
	char ifnames[DISCOVER_MAX_WAN_IFNAMES][IFNAMSIZ];
	size_t count;
	struct discover_file_sig net_sig;
	struct discover_file_sig dhcp_sig;
	struct discover_file_sig fw_sig;
	uint64_t ts;
	bool valid;
} wan_cache = { };

static struct {
	char ifnames[DISCOVER_MAX_LAN_IFNAMES][IFNAMSIZ];
	size_t count;
	struct discover_file_sig net_sig;
	struct discover_file_sig fw_sig;
	struct discover_file_sig cfg_sig;
	uint64_t ts;
	bool complete;
	bool valid;
} lan_cache = { };

static uint64_t discover_now_ms(void)
{
	struct timespec ts;

	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (uint64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static struct {
	time_t now;
	size_t num, off;
	struct {
		FILE *fh;
		bool odhcpd;
	} *files;
} lease_state = { };

struct lease_entry {
	int af, n_addr;
	char buf[512];
	int32_t expire;
	struct ether_addr mac;
	char *iface;
	char *hostname;
	char *duid;
	char *iaid;
	union {
		struct in_addr in;
		struct in6_addr in6;
	} addr[10];
	uint8_t mask;
};

static bool
add_leasefile(const char *path, bool is_odhcpd)
{
	void *ptr;
	FILE *fh;

	fh = fopen(path, "r");
	if (!fh)
		return false;

	ptr = realloc(lease_state.files, sizeof(*lease_state.files) * (lease_state.num + 1));
	if (!ptr) {
		fclose(fh);
		return false;
	}

	lease_state.files = ptr;
	lease_state.files[lease_state.num].fh = fh;
	lease_state.files[lease_state.num].odhcpd = is_odhcpd;
	lease_state.num++;
	return true;
}

static void
cache_add_lease_path(const char *path, bool is_odhcpd)
{
	if (!path || !*path || strlen(path) >= sizeof(lease_cache.entries[0].path))
		return;

	for (size_t i = 0; i < lease_cache.count; i++) {
		if (!strcmp(lease_cache.entries[i].path, path) &&
		    lease_cache.entries[i].odhcpd == is_odhcpd)
			return;
	}
	if (lease_cache.count >= DISCOVER_MAX_LEASEFILES)
		return;

	snprintf(lease_cache.entries[lease_cache.count].path,
	         sizeof(lease_cache.entries[lease_cache.count].path), "%s", path);
	lease_cache.entries[lease_cache.count].odhcpd = is_odhcpd;
	lease_cache.count++;
}

static bool
find_leasefiles(struct uci_context *uci, bool is_odhcpd)
{
	struct uci_ptr ptr = { .package = "dhcp" };
	struct uci_package *pkg = NULL;
	struct uci_section *s;
	struct uci_element *e;
	bool found = false;

	pkg = uci_lookup_package(uci, ptr.package);
	if (!pkg) {
		uci_load(uci, ptr.package, &pkg);
		if (!pkg)
			return false;
	}

	uci_foreach_element(&pkg->sections, e) {
		s = uci_to_section(e);
		if (strcmp(s->type, is_odhcpd ? "odhcpd" : "dnsmasq"))
			continue;

		ptr.flags = 0;
		ptr.section = s->e.name;
		ptr.s = NULL;
		ptr.option = "leasefile";
		ptr.o = NULL;

		if (uci_lookup_ptr(uci, &ptr, NULL, true) || ptr.o == NULL)
			continue;
		if (ptr.o->type != UCI_TYPE_STRING)
			continue;
		cache_add_lease_path(ptr.o->v.string, is_odhcpd);
		found = true;
	}

	return found;
}

static void
refresh_lease_paths(uint64_t now)
{
	struct discover_file_sig sig = discover_stat_sig("/etc/config/dhcp");
	struct uci_context *uci;

	if (lease_cache.valid &&
	    ((sig.present && discover_file_sig_eq(&sig, &lease_cache.dhcp_sig)) ||
	     (!sig.present && !lease_cache.dhcp_sig.present &&
	      now - lease_cache.ts < DISCOVER_CFG_CACHE_MS)))
		return;

	lease_cache.count = 0;
	uci = uci_alloc_context();
	if (uci) {
		if (!find_leasefiles(uci, false))
			cache_add_lease_path("/tmp/dhcp.leases", false);
		if (!find_leasefiles(uci, true))
			cache_add_lease_path("/tmp/odhcpd.leases", true);
		uci_free_context(uci);
	} else {
		cache_add_lease_path("/tmp/dhcp.leases", false);
		cache_add_lease_path("/tmp/odhcpd.leases", true);
	}
	lease_cache.dhcp_sig = sig;
	lease_cache.ts = now;
	lease_cache.valid = true;
}

static void
lease_close(void)
{
	while (lease_state.num > 0)
		fclose(lease_state.files[--lease_state.num].fh);

	free(lease_state.files);
	lease_state.files = NULL;
	lease_state.num = 0;
	lease_state.off = 0;
}

static void
lease_open(void)
{
	lease_close();
	refresh_lease_paths(discover_now_ms());
	lease_state.now = time(NULL);
	for (size_t i = 0; i < lease_cache.count; i++)
		add_leasefile(lease_cache.entries[i].path, lease_cache.entries[i].odhcpd);
}

bool
clients_discover_leases_changed(void)
{
	static uint64_t last_sig;
	static bool has_sig;
	uint64_t sig = 0;

	refresh_lease_paths(discover_now_ms());
	for (size_t i = 0; i < lease_cache.count; i++) {
		struct stat st;

		sig *= 1315423911ULL;
		if (!stat(lease_cache.entries[i].path, &st)) {
			sig ^= (uint64_t)st.st_mtime ^ ((uint64_t)st.st_size << 20) ^
			       ((uint64_t)st.st_ctime << 10) ^ (uint64_t)st.st_ino;
		} else {
			sig ^= 0x9e3779b97f4a7c15ULL;
		}
	}
	if (!has_sig || sig != last_sig) {
		last_sig = sig;
		has_sig = true;
		return true;
	}
	return false;
}

static struct lease_entry *
lease_next(void)
{
	static struct lease_entry e;
	struct ether_addr *ea;
	char *p;
	long n;

	while (lease_state.off < lease_state.num) {
		memset(&e, 0, sizeof(e));

		while (fgets(e.buf, sizeof(e.buf), lease_state.files[lease_state.off].fh)) {
			ea = NULL;

			if (lease_state.files[lease_state.off].odhcpd) {
				p = strtok(e.buf, " \t\n");
				if (!p || strcmp(p, "#"))
					continue;
				e.iface = strtok(NULL, " \t\n");
				if (!e.iface)
					continue;
				e.duid = strtok(NULL, " \t\n");
				if (!e.duid)
					continue;
				e.iaid = strtok(NULL, " \t\n");
				if (!e.iaid)
					continue;

				if (!strcmp(e.iaid, "ipv4")) {
					e.af = AF_INET;
					e.mask = 32;
					ea = ether_aton(e.duid);
					if (!ea)
						ea = duid2ea(e.duid);
					e.duid = NULL;
					e.iaid = NULL;
				} else {
					e.af = AF_INET6;
					e.mask = 128;
				}

				e.hostname = strtok(NULL, " \t\n");
				if (!e.hostname)
					continue;
				p = strtok(NULL, " \t\n");
				if (!p)
					continue;

				n = strtol(p, NULL, 10);
				if (n > lease_state.now)
					e.expire = n - lease_state.now;
				else if (n >= 0)
					e.expire = 0;
				else
					e.expire = -1;

				strtok(NULL, " \t\n");
				p = strtok(NULL, " \t\n");
				if (!p)
					continue;
				n = atoi(p);
				if (n != 0)
					e.mask = n;

				for (e.n_addr = 0, p = strtok(NULL, "/ \t\n");
				     e.n_addr < ARRAY_SIZE(e.addr) && p != NULL;
				     p = strtok(NULL, "/ \t\n")) {
					if (inet_pton(e.af, p, &e.addr[e.n_addr].in6))
						e.n_addr++;
				}

				if (!ea)
					ea = duid2ea(e.duid);
				if (ea)
					e.mac = *ea;
				if (!strcmp(e.hostname, "-"))
					e.hostname = NULL;
				if (e.duid && !strcmp(e.duid, "-"))
					e.duid = NULL;
			} else {
				p = strtok(e.buf, " \t\n");
				if (!p)
					continue;
				n = strtol(p, NULL, 10);
				if (n > lease_state.now)
					e.expire = n - lease_state.now;
				else if (n > 0)
					e.expire = 0;
				else
					e.expire = -1;

				p = strtok(NULL, " \t\n");
				if (!p)
					continue;
				ea = ether_aton(p);

				p = strtok(NULL, " \t\n");
				if (p && inet_pton(AF_INET6, p, &e.addr[0].in6)) {
					e.af = AF_INET6;
					e.mask = 128;
					e.n_addr = 1;
				} else if (p && inet_pton(AF_INET, p, &e.addr[0].in)) {
					e.af = AF_INET;
					e.mask = 32;
					e.n_addr = 1;
				} else {
					continue;
				}

				if (!ea && e.af != AF_INET6)
					continue;

				e.hostname = strtok(NULL, " \t\n");
				e.duid = strtok(NULL, " \t\n");
				e.iaid = NULL;
				if (!e.hostname || !e.duid)
					continue;
				if (!strcmp(e.hostname, "*"))
					e.hostname = NULL;

				if (e.af == AF_INET && strlen(e.duid) > 15 && !strncmp(e.duid, "ff:", 3)) {
					e.duid[14] = '\0';
					e.iaid = &e.duid[3];
					strip_colon(e.iaid);
					e.duid = &e.duid[15];
					strip_colon(e.duid);
				} else if (e.af == AF_INET && strlen(e.duid) == 20 && !strncmp(e.duid, "01:", 3)) {
					if (!ea)
						ea = ether_aton(&e.duid[3]);
					e.duid = NULL;
				} else if (!strcmp(e.duid, "*")) {
					e.duid = NULL;
				} else {
					strip_colon(e.duid);
				}

				if (!ea && e.duid)
					ea = duid2ea(e.duid);
				if (ea)
					e.mac = *ea;
			}

			return &e;
		}

		lease_state.off++;
	}

	return NULL;
}

static int
host_hint_addr_avl_cmp(const void *k1, const void *k2, void *ptr)
{
	const struct host_hint_addr *a1 = k1;
	const struct host_hint_addr *a2 = k2;

	if (a1->prio != a2->prio &&
	    a1->prio != HOST_HINT_PRIO_IGNORE &&
	    a2->prio != HOST_HINT_PRIO_IGNORE)
		return a1->prio < a2->prio ? 1 : -1;

	if (a1->af != a2->af)
		return a1->af < a2->af ? -1 : 1;

	return memcmp(&a1->addr, &a2->addr, sizeof(a1->addr));
}

static bool discover_dump_check(struct discover_context *dctx, struct nlmsghdr *hdr);

static int
nl_cb_done(struct nl_msg *msg, void *arg)
{
	struct discover_context *dctx = arg;
	struct nlmsghdr *hdr = nlmsg_hdr(msg);
	int error = 0;

	if (discover_dump_check(dctx, hdr))
		return NL_STOP;
	if (hdr->nlmsg_len > NLMSG_LENGTH(0) &&
	    hdr->nlmsg_len < NLMSG_LENGTH(sizeof(error))) {
		dctx->dump_status = DISCOVER_DUMP_MALFORMED;
		return NL_STOP;
	}
	if (hdr->nlmsg_len >= NLMSG_LENGTH(sizeof(error))) {
		memcpy(&error, nlmsg_data(hdr), sizeof(error));
		if (error) {
			dctx->dump_status = DISCOVER_DUMP_FAILED;
			return NL_STOP;
		}
	}
	dctx->dump_status = DISCOVER_DUMP_COMPLETE;
	return NL_STOP;
}
static int
nl_cb_error(struct sockaddr_nl *nla, struct nlmsgerr *err, void *arg)
{
	struct discover_context *dctx = arg;
	dctx->dump_status = DISCOVER_DUMP_FAILED;
	return NL_STOP;
}

static int
nl_cb_overrun(struct nl_msg *msg, void *arg)
{
	struct discover_context *dctx = arg;
	dctx->dump_status = DISCOVER_DUMP_OVERRUN;
	return NL_STOP;
}

static int
nl_cb_invalid(struct nl_msg *msg, void *arg)
{
	struct discover_context *dctx = arg;
	dctx->dump_status = DISCOVER_DUMP_MALFORMED;
	return NL_STOP;
}

static bool
discover_dump_check(struct discover_context *dctx, struct nlmsghdr *hdr)
{
	if (dctx->dump_status != DISCOVER_DUMP_PENDING)
		return true;
	if (dctx->dump_deadline && discover_now_ms() >= dctx->dump_deadline) {
		dctx->dump_status = DISCOVER_DUMP_TIMEOUT;
		return true;
	}
	if (hdr && (hdr->nlmsg_flags & NLM_F_DUMP_INTR)) {
		dctx->dump_status = DISCOVER_DUMP_INTERRUPTED;
		return true;
	}
	return false;
}

static struct host_hint *
discover_get_host_hint(struct discover_context *dctx, struct ether_addr *ea)
{
	struct host_hint *hint;
	char *p, *mac;

	if (!ea)
		return NULL;

	mac = ea2str(ea);
	hint = avl_find_element(&dctx->avl, mac, hint, avl);
	if (!hint) {
		hint = calloc_a(sizeof(*hint), &p, strlen(mac) + 1);
		if (!hint)
			return NULL;
		hint->avl.key = strcpy(p, mac);
		avl_init(&hint->ipaddrs, host_hint_addr_avl_cmp, false, NULL);
		avl_init(&hint->ip6addrs, host_hint_addr_avl_cmp, false, NULL);
		avl_insert(&dctx->avl, &hint->avl);
	}
	return hint;
}

static void
discover_add_host_hint_addr(struct host_hint *hint, int af, int prio, void *addr)
{
	struct host_hint_addr e, *a;
	struct avl_tree *addrs = af == AF_INET ? &hint->ipaddrs : &hint->ip6addrs;

	if (!addr)
		return;

	memset(&e, 0, sizeof(e));
	e.af = af;
	e.prio = HOST_HINT_PRIO_IGNORE;
	if (af == AF_INET)
		memcpy(&e.addr.in, addr, sizeof(e.addr.in));
	else
		memcpy(&e.addr.in6, addr, sizeof(e.addr.in6));

	a = avl_find_element(addrs, &e, a, avl);
	if (a) {
		if (prio <= a->prio)
			return;
		avl_delete(addrs, &a->avl);
		a->prio = prio;
		avl_insert(addrs, &a->avl);
		return;
	}

	a = calloc(1, sizeof(*a));
	if (!a)
		return;

	memcpy(a, &e, sizeof(*a));
	a->prio = prio;
	a->avl.key = a;
	avl_insert(addrs, &a->avl);
}

static void
discover_add_wan_ifindex(struct discover_context *dctx, int ifindex)
{
	if (ifindex <= 0)
		return;

	for (size_t i = 0; i < dctx->n_wan_ifindices; i++) {
		if (dctx->wan_ifindices[i] == ifindex)
			return;
	}

	if (dctx->n_wan_ifindices < ARRAY_SIZE(dctx->wan_ifindices))
		dctx->wan_ifindices[dctx->n_wan_ifindices++] = ifindex;
}

/*
 * Read /sys/class/net/<ifname>/ifindex directly rather than calling
 * if_nametoindex() (SIOCGIFINDEX), because querying non-existent logical or
 * pppoe-* interface names via ioctl as root triggers kernel dev_load() and
 * blocks single-threaded rpcd in synchronous modprobe execution.
 */
static unsigned int
discover_lookup_ifindex(const char *ifname)
{
	char path[sizeof("/sys/class/net/") + IFNAMSIZ + sizeof("/ifindex")];
	FILE *fh;
	unsigned int idx = 0;

	if (!ifname || !*ifname || strlen(ifname) >= IFNAMSIZ)
		return 0;
	if (!strcmp(ifname, ".") || !strcmp(ifname, "..") || strchr(ifname, '/'))
		return 0;

	snprintf(path, sizeof(path), "/sys/class/net/%s/ifindex", ifname);
	fh = fopen(path, "r");
	if (!fh)
		return 0;
	if (fscanf(fh, "%u", &idx) != 1)
		idx = 0;
	fclose(fh);
	return idx;
}

static void
discover_add_wan_ifname(struct discover_context *dctx, const char *ifname)
{
	unsigned int idx;

	if (!ifname || !*ifname)
		return;

	idx = discover_lookup_ifindex(ifname);
	if (idx > 0)
		discover_add_wan_ifindex(dctx, (int)idx);
}

static void
wan_cache_add_name(const char *ifname)
{
	if (!ifname || !*ifname || strlen(ifname) >= IFNAMSIZ)
		return;
	if (!strcmp(ifname, ".") || !strcmp(ifname, "..") || strchr(ifname, '/'))
		return;

	for (size_t i = 0; i < wan_cache.count; i++) {
		if (!strcmp(wan_cache.ifnames[i], ifname))
			return;
	}
	if (wan_cache.count < DISCOVER_MAX_WAN_IFNAMES) {
		snprintf(wan_cache.ifnames[wan_cache.count], IFNAMSIZ, "%s", ifname);
		wan_cache.count++;
	}
}

static void
discover_add_wan_ifname_tokens(const char *val)
{
	char buf[256], *tok, *saveptr = NULL;

	if (!val || !*val)
		return;

	snprintf(buf, sizeof(buf), "%s", val);
	for (tok = strtok_r(buf, " \t\r\n", &saveptr); tok; tok = strtok_r(NULL, " \t\r\n", &saveptr))
		wan_cache_add_name(tok);
}

static void
discover_resolve_network_iface(struct uci_context *uci, struct uci_package *net_pkg,
                               const char *iface, int depth)
{
	struct uci_section *s;
	const char *opts[] = { "device", "ifname" };
	char ppp_dev[IFNAMSIZ];

	if (!iface || !*iface || depth > 1)
		return;

	wan_cache_add_name(iface);
	if (snprintf(ppp_dev, sizeof(ppp_dev), "pppoe-%s", iface) < (int)sizeof(ppp_dev))
		wan_cache_add_name(ppp_dev);

	if (!net_pkg)
		return;

	s = uci_lookup_section(uci, net_pkg, iface);
	if (!s)
		return;

	for (size_t i = 0; i < ARRAY_SIZE(opts); i++) {
		struct uci_option *o = uci_lookup_option(uci, s, opts[i]);
		if (!o)
			continue;
		if (o->type == UCI_TYPE_STRING) {
			const char *v = o->v.string;
			if (v && v[0] == '@' && v[1])
				discover_resolve_network_iface(uci, net_pkg, v + 1, depth + 1);
			else
				discover_add_wan_ifname_tokens(v);
		} else if (o->type == UCI_TYPE_LIST) {
			struct uci_element *le;
			uci_foreach_element(&o->v.list, le) {
				if (le->name && le->name[0] == '@' && le->name[1])
					discover_resolve_network_iface(uci, net_pkg, le->name + 1, depth + 1);
				else
					wan_cache_add_name(le->name);
			}
		}
	}
}

static bool
discover_uci_opt_enabled(struct uci_context *uci, struct uci_section *s, const char *opt)
{
	const char *v = uci_lookup_option_string(uci, s, opt);

	return v && (!strcmp(v, "1") || !strcasecmp(v, "true") || !strcasecmp(v, "yes"));
}

static void
discover_populate_wan_ifindices(struct discover_context *dctx)
{
	uint64_t now = discover_now_ms();
	FILE *fh;
	char line[512];
	struct discover_file_sig net_sig = discover_stat_sig("/etc/config/network");
	struct discover_file_sig dhcp_sig = discover_stat_sig("/etc/config/dhcp");
	struct discover_file_sig fw_sig = discover_stat_sig("/etc/config/firewall");
	bool any_present = net_sig.present || dhcp_sig.present || fw_sig.present;
	bool uci_cached = wan_cache.valid &&
		(any_present
		 ? (discover_file_sig_eq(&net_sig, &wan_cache.net_sig) &&
		    discover_file_sig_eq(&dhcp_sig, &wan_cache.dhcp_sig) &&
		    discover_file_sig_eq(&fw_sig, &wan_cache.fw_sig))
		 : (!wan_cache.net_sig.present && !wan_cache.dhcp_sig.present &&
		    !wan_cache.fw_sig.present &&
		    now - wan_cache.ts < DISCOVER_CFG_CACHE_MS));

	fh = fopen("/proc/net/route", "r");
	if (fh) {
		if (fgets(line, sizeof(line), fh)) {
			while (fgets(line, sizeof(line), fh)) {
				char ifname[64];
				unsigned long dest = 1;
				if (sscanf(line, "%63s %lx", ifname, &dest) == 2 && dest == 0)
					discover_add_wan_ifname(dctx, ifname);
			}
		}
		fclose(fh);
	}

	fh = fopen("/proc/net/ipv6_route", "r");
	if (fh) {
		while (fgets(line, sizeof(line), fh)) {
			char dest[40], plen[8], devname[64];
			if (sscanf(line, "%39s %7s %*s %*s %*s %*s %*s %*s %*s %63s",
			           dest, plen, devname) == 3 &&
			    !strcmp(dest, "00000000000000000000000000000000") &&
			    strtoul(plen, NULL, 16) == 0) {
				discover_add_wan_ifname(dctx, devname);
			}
		}
		fclose(fh);
	}

	if (!uci_cached) {
		struct uci_context *uci = uci_alloc_context();
		if (uci) {
			struct uci_package *net_pkg = NULL, *dhcp_pkg = NULL, *fw_pkg = NULL;
			struct uci_element *e;

			wan_cache.count = 0;
			uci_load(uci, "network", &net_pkg);
			if (!uci_load(uci, "dhcp", &dhcp_pkg) && dhcp_pkg) {
				uci_foreach_element(&dhcp_pkg->sections, e) {
					struct uci_section *s = uci_to_section(e);
					const char *iface;
					if (strcmp(s->type, "dhcp") || !discover_uci_opt_enabled(uci, s, "ignore"))
						continue;
					iface = uci_lookup_option_string(uci, s, "interface");
					if (iface)
						discover_resolve_network_iface(uci, net_pkg, iface, 0);
				}
			}

			if (!uci_load(uci, "firewall", &fw_pkg) && fw_pkg) {
				uci_foreach_element(&fw_pkg->sections, e) {
					struct uci_section *s = uci_to_section(e);
					struct uci_option *o;
					if (strcmp(s->type, "zone"))
						continue;
					if (!discover_uci_opt_enabled(uci, s, "masq") &&
					    !discover_uci_opt_enabled(uci, s, "masq6"))
						continue;

					o = uci_lookup_option(uci, s, "network");
					if (o) {
						if (o->type == UCI_TYPE_STRING) {
							char buf[256], *tok, *sp = NULL;
							snprintf(buf, sizeof(buf), "%s", o->v.string);
							for (tok = strtok_r(buf, " \t\r\n", &sp); tok; tok = strtok_r(NULL, " \t\r\n", &sp))
								discover_resolve_network_iface(uci, net_pkg, tok, 0);
						} else if (o->type == UCI_TYPE_LIST) {
							struct uci_element *le;
							uci_foreach_element(&o->v.list, le)
								discover_resolve_network_iface(uci, net_pkg, le->name, 0);
						}
					}

					o = uci_lookup_option(uci, s, "device");
					if (o) {
						if (o->type == UCI_TYPE_STRING)
							discover_add_wan_ifname_tokens(o->v.string);
						else if (o->type == UCI_TYPE_LIST) {
							struct uci_element *le;
							uci_foreach_element(&o->v.list, le)
								wan_cache_add_name(le->name);
						}
					}
				}
			}

			uci_free_context(uci);
			wan_cache.net_sig = net_sig;
			wan_cache.dhcp_sig = dhcp_sig;
			wan_cache.fw_sig = fw_sig;
			wan_cache.ts = now;
			wan_cache.valid = true;
		}
	}

	for (size_t i = 0; i < wan_cache.count; i++)
		discover_add_wan_ifname(dctx, wan_cache.ifnames[i]);
}

static bool
discover_is_wan_ifindex(const struct discover_context *dctx, int ifindex)
{
	for (size_t i = 0; i < dctx->n_wan_ifindices; i++) {
		if (dctx->wan_ifindices[i] == ifindex)
			return true;
	}
	return false;
}

static bool
discover_lan_cache_add_name(const char *ifname)
{
	if (!ifname || !*ifname || strlen(ifname) >= IFNAMSIZ ||
	    !strcmp(ifname, ".") || !strcmp(ifname, "..") || strchr(ifname, '/'))
		return false;

	for (size_t i = 0; i < lan_cache.count; i++)
		if (!strcmp(lan_cache.ifnames[i], ifname))
			return true;

	if (lan_cache.count >= ARRAY_SIZE(lan_cache.ifnames))
		return false;

	snprintf(lan_cache.ifnames[lan_cache.count++], IFNAMSIZ, "%s", ifname);
	return true;
}

static const char *
discover_lan_device_ref(struct uci_context *uci, struct uci_package *net_pkg,
		       const char *ref)
{
	struct uci_section *s;
	struct uci_ptr ptr = { 0 };
	char path[128];

	if (!ref || ref[0] != '@' || !ref[1] || strchr(ref, '/') ||
	    strlen(ref) >= sizeof(path) - sizeof("network..name"))
		return NULL;

	if (strchr(ref, '[')) {
		if (strncmp(ref, "@device[", sizeof("@device[") - 1) ||
		    ref[strlen(ref) - 1] != ']')
			return NULL;
		snprintf(path, sizeof(path), "network.%s.name", ref);
		if (uci_lookup_ptr(uci, &ptr, path, true) || !ptr.o ||
		    ptr.o->type != UCI_TYPE_STRING)
			return NULL;
		return ptr.o->v.string;
	}

	s = uci_lookup_section(uci, net_pkg, ref + 1);
	if (!s || strcmp(s->type, "device"))
		return NULL;

	return uci_lookup_option_string(uci, s, "name");
}

static bool
discover_lan_add_name_token(struct uci_context *uci, struct uci_package *net_pkg,
			    const char *token)
{
	const char *ifname = token;

	if (token && token[0] == '@')
		ifname = discover_lan_device_ref(uci, net_pkg, token);

	return discover_lan_cache_add_name(ifname);
}

static bool
discover_lan_add_name_tokens(struct uci_context *uci, struct uci_package *net_pkg,
			     const char *value, bool *added)
{
	char buf[256], *tok, *saveptr = NULL;
	bool complete = true;

	if (!value || !*value || strlen(value) >= sizeof(buf))
		return false;

	snprintf(buf, sizeof(buf), "%s", value);
	for (tok = strtok_r(buf, " \t\r\n", &saveptr); tok;
	     tok = strtok_r(NULL, " \t\r\n", &saveptr)) {
		*added = true;
		if (!discover_lan_add_name_token(uci, net_pkg, tok))
			complete = false;
	}

	return complete;
}

static bool
discover_lan_add_name_option(struct uci_context *uci, struct uci_package *net_pkg,
			     struct uci_option *o, bool *added)
{
	bool complete = true;

	if (!o)
		return true;

	if (o->type == UCI_TYPE_STRING)
		return discover_lan_add_name_tokens(uci, net_pkg, o->v.string, added);

	if (o->type != UCI_TYPE_LIST)
		return false;

	struct uci_element *e;
	uci_foreach_element(&o->v.list, e) {
		*added = true;
		if (!discover_lan_add_name_token(uci, net_pkg, e->name))
			complete = false;
	}

	return complete;
}

static bool
discover_lan_add_network(struct uci_context *uci, struct uci_package *net_pkg,
			 const char *ifname)
{
	struct uci_section *s = uci_lookup_section(uci, net_pkg, ifname);
	const char *opts[] = { "device", "ifname" };
	bool added = false, complete = true;

	if (!s || strcmp(s->type, "interface"))
		return false;

	for (size_t i = 0; i < ARRAY_SIZE(opts); i++) {
		struct uci_option *o = uci_lookup_option(uci, s, opts[i]);
		if (!discover_lan_add_name_option(uci, net_pkg, o, &added))
			complete = false;
	}

	return complete && added;
}

static bool
discover_lan_add_network_tokens(struct uci_context *uci, struct uci_package *net_pkg,
				struct uci_option *o, bool *added)
{
	char buf[256], *tok, *saveptr = NULL;
	bool complete = true;

	if (!o)
		return true;

	if (o->type == UCI_TYPE_STRING) {
		if (!o->v.string || strlen(o->v.string) >= sizeof(buf))
			return false;
		snprintf(buf, sizeof(buf), "%s", o->v.string);
		for (tok = strtok_r(buf, " \t\r\n", &saveptr); tok;
		     tok = strtok_r(NULL, " \t\r\n", &saveptr)) {
			*added = true;
			if (!discover_lan_add_network(uci, net_pkg, tok))
				complete = false;
		}
		return complete;
	}

	if (o->type != UCI_TYPE_LIST)
		return false;

	struct uci_element *e;
	uci_foreach_element(&o->v.list, e) {
		*added = true;
		if (!discover_lan_add_network(uci, net_pkg, e->name))
			complete = false;
	}

	return complete;
}

static bool
discover_refresh_lan_names(void)
{
	uint64_t now = discover_now_ms();
	struct discover_file_sig net_sig = discover_stat_sig("/etc/config/network");
	struct discover_file_sig fw_sig = discover_stat_sig("/etc/config/firewall");
	struct discover_file_sig cfg_sig = discover_stat_sig("/etc/config/clients");
	bool any_present = net_sig.present || fw_sig.present;
	bool same = lan_cache.valid &&
		(any_present
		 ? (discover_file_sig_eq(&net_sig, &lan_cache.net_sig) &&
		    discover_file_sig_eq(&fw_sig, &lan_cache.fw_sig) &&
		    discover_file_sig_eq(&cfg_sig, &lan_cache.cfg_sig))
		 : (!lan_cache.net_sig.present && !lan_cache.fw_sig.present &&
		    now - lan_cache.ts < DISCOVER_CFG_CACHE_MS));
	struct uci_context *uci;
	struct uci_package *net_pkg = NULL, *fw_pkg = NULL;
	struct uci_element *e;
	bool found_zone = false, added = false, complete = true;
	char extra[DISCOVER_MAX_EXTRA_ZONES][64];
	bool extra_seen[DISCOVER_MAX_EXTRA_ZONES] = { false };
	size_t n_extra = 0;

	if (same && (lan_cache.complete || now - lan_cache.ts < DISCOVER_CFG_CACHE_MS))
		return lan_cache.complete;

	lan_cache.valid = false;
	lan_cache.complete = false;
	lan_cache.count = 0;
	uci = uci_alloc_context();
	if (!uci)
		return false;
	if (uci_load(uci, "network", &net_pkg) || !net_pkg ||
	    uci_load(uci, "firewall", &fw_pkg) || !fw_pkg)
		complete = false;

	if (complete) {
		/*
		 * Optional extra zones: /etc/config/clients, section type
		 * "neighbors", list "zone". Missing file means lan only.
		 */
		struct uci_package *cfg_pkg = NULL;

		if (!uci_load(uci, "clients", &cfg_pkg) && cfg_pkg) {
			uci_foreach_element(&cfg_pkg->sections, e) {
				struct uci_section *cs = uci_to_section(e);
				struct uci_option *zl;
				struct uci_element *ze;

				if (strcmp(cs->type, "neighbors"))
					continue;
				zl = uci_lookup_option(uci, cs, "zone");
				if (!zl || zl->type != UCI_TYPE_LIST)
					continue;
				uci_foreach_element(&zl->v.list, ze) {
					if (!strcmp(ze->name, "lan"))
						continue;
					if (n_extra >= DISCOVER_MAX_EXTRA_ZONES ||
					    strlen(ze->name) >= sizeof(extra[0])) {
						complete = false;
						continue;
					}
					snprintf(extra[n_extra++], sizeof(extra[0]), "%s", ze->name);
				}
			}
		}
	}

	if (complete) {
		uci_foreach_element(&fw_pkg->sections, e) {
			struct uci_section *s = uci_to_section(e);
			struct uci_option *network, *device;
			bool zone_added = false;
			const char *name;

			if (strcmp(s->type, "zone"))
				continue;
			name = uci_lookup_option_string(uci, s, "name");
			bool is_lan, is_extra = false;

			if (!name)
				continue;
			is_lan = !strcmp(name, "lan");
			for (size_t i = 0; !is_lan && i < n_extra; i++)
				if (!strcmp(name, extra[i])) {
					extra_seen[i] = true;
					is_extra = true;
				}
			if (!is_lan && !is_extra)
				continue;
			if (is_lan) {
				if (found_zone) {
					complete = false;
					break;
				}
				found_zone = true;
			}
			network = uci_lookup_option(uci, s, "network");
			device = uci_lookup_option(uci, s, "device");
			if (!discover_lan_add_network_tokens(uci, net_pkg, network, &zone_added))
				complete = false;
			if (!discover_lan_add_name_option(uci, net_pkg, device, &zone_added))
				complete = false;
			if (!zone_added)
				complete = false;
			added |= zone_added;
		}
	}

	uci_free_context(uci);
	for (size_t i = 0; i < n_extra; i++)
		if (!extra_seen[i])
			complete = false;
	if (!found_zone || !added || !lan_cache.count)
		complete = false;

	lan_cache.net_sig = net_sig;
	lan_cache.fw_sig = fw_sig;
	lan_cache.cfg_sig = cfg_sig;
	lan_cache.ts = now;
	lan_cache.complete = complete;
	lan_cache.valid = true;
	return complete;
}

static bool
discover_add_lan_ifindex(struct discover_context *dctx, int ifindex)
{
	if (ifindex <= 0)
		return false;

	for (size_t i = 0; i < dctx->n_lan_ifindices; i++)
		if (dctx->lan_ifindices[i] == ifindex)
			return true;

	if (dctx->n_lan_ifindices >= ARRAY_SIZE(dctx->lan_ifindices))
		return false;

	dctx->lan_ifindices[dctx->n_lan_ifindices++] = ifindex;
	return true;
}

static bool
discover_read_iftype(const char *ifname, unsigned short *type)
{
	char path[64];
	FILE *f;
	unsigned short value;
	int ret;

	if (!ifname || !*ifname || !type)
		return false;

	snprintf(path, sizeof(path), "/sys/class/net/%s/type", ifname);
	f = fopen(path, "r");
	if (!f)
		return false;
	ret = fscanf(f, "%hu", &value);
	fclose(f);
	if (ret != 1)
		return false;

	*type = value;
	return true;
}

static bool
discover_populate_lan_ifindices(struct discover_context *dctx)
{
	bool complete = discover_refresh_lan_names();

	dctx->n_lan_ifindices = 0;
	dctx->lan_scope_ready = false;
	if (!complete)
		return false;

	for (size_t i = 0; i < lan_cache.count; i++) {
		unsigned int idx = discover_lookup_ifindex(lan_cache.ifnames[i]);
		if (!idx || !discover_add_lan_ifindex(dctx, (int)idx))
			complete = false;
	}

	for (size_t i = 1; i < dctx->n_lan_ifindices; i++) {
		int value = dctx->lan_ifindices[i];
		size_t j = i;
		while (j && dctx->lan_ifindices[j - 1] > value) {
			dctx->lan_ifindices[j] = dctx->lan_ifindices[j - 1];
			j--;
		}
		dctx->lan_ifindices[j] = value;
	}
	for (size_t i = 0; complete && i < dctx->n_lan_ifindices; i++)
		if (!if_indextoname(dctx->lan_ifindices[i], dctx->lan_ifnames[i]) ||
		    !discover_read_iftype(dctx->lan_ifnames[i], &dctx->lan_iftypes[i]))
			complete = false;
	dctx->lan_scope_ready = complete && dctx->n_lan_ifindices > 0;
	return dctx->lan_scope_ready;
}

static const char *
discover_lan_ifname(const struct discover_context *dctx, int ifindex)
{
	for (size_t i = 0; i < dctx->n_lan_ifindices; i++)
		if (dctx->lan_ifindices[i] == ifindex)
			return dctx->lan_ifnames[i];

	return NULL;
}

static bool
discover_lan_if_is_ethernet(const struct discover_context *dctx, int ifindex)
{
	for (size_t i = 0; i < dctx->n_lan_ifindices; i++)
		if (dctx->lan_ifindices[i] == ifindex)
			return dctx->lan_iftypes[i] == ARPHRD_ETHER;

	return false;
}

static bool
discover_is_lan_ifindex(const struct discover_context *dctx, int ifindex)
{
	for (size_t i = 0; i < dctx->n_lan_ifindices; i++)
		if (dctx->lan_ifindices[i] == ifindex)
			return true;

	return false;
}

static bool
valid_neigh_addr(int af, const void *dst)
{
	if (af == AF_INET) {
		uint32_t ip, host_ip;
		memcpy(&ip, dst, sizeof(ip));
		host_ip = ntohl(ip);
		if (ip == INADDR_ANY || ip == INADDR_BROADCAST ||
		    (host_ip >> 24) == 127 || IN_MULTICAST(host_ip))
			return false;
		return true;
	}

	if (af == AF_INET6) {
		const struct in6_addr *ip6 = dst;
		if (IN6_IS_ADDR_UNSPECIFIED(ip6) ||
		    IN6_IS_ADDR_LOOPBACK(ip6) ||
		    IN6_IS_ADDR_LINKLOCAL(ip6) ||
		    IN6_IS_ADDR_MULTICAST(ip6))
			return false;
		return true;
	}

	return false;
}

static int
nl_cb_dump_neigh(struct nl_msg *msg, void *arg)
{
	struct discover_context *dctx = arg;
	const struct ether_addr *mac;
	const void *dst;
	struct nlmsghdr *hdr = nlmsg_hdr(msg);
	const struct ndmsg *nd;
	struct nlattr *tb[NDA_MAX + 1];
	struct host_hint *hint;
	struct ether_addr ea;

	if (discover_dump_check(dctx, hdr))
		return NL_STOP;

	if (hdr->nlmsg_type != RTM_NEWNEIGH)
		return NL_SKIP;
	if (!nlmsg_valid_hdr(hdr, (int)sizeof(*nd))) {
		dctx->dump_status = DISCOVER_DUMP_MALFORMED;
		return NL_STOP;
	}

	nd = nlmsg_data(hdr);
	if (nd->ndm_family != AF_INET && nd->ndm_family != AF_INET6)
		return NL_SKIP;

	if (discover_is_wan_ifindex(dctx, nd->ndm_ifindex))
		return NL_SKIP;

	if (!(nd->ndm_state & (NUD_REACHABLE | NUD_STALE | NUD_DELAY | NUD_PROBE | NUD_PERMANENT)))
		return NL_SKIP;

	if (nlmsg_parse(hdr, sizeof(*nd), tb, NDA_MAX, NULL) < 0) {
		dctx->dump_status = DISCOVER_DUMP_MALFORMED;
		return NL_STOP;
	}

	if (!tb[NDA_LLADDR] || nla_len(tb[NDA_LLADDR]) < (int)sizeof(*mac) ||
	    !tb[NDA_DST] || nla_len(tb[NDA_DST]) < (nd->ndm_family == AF_INET ? 4 : 16))
		return NL_SKIP;

	mac = nla_data(tb[NDA_LLADDR]);
	dst = nla_data(tb[NDA_DST]);
	memcpy(&ea, mac, sizeof(ea));
	if (ea_empty(&ea) || (ea.ether_addr_octet[0] & 1))
		return NL_SKIP;
	if (!valid_neigh_addr(nd->ndm_family, dst))
		return NL_SKIP;

	hint = discover_get_host_hint(dctx, &ea);
	if (!hint)
		return NL_SKIP;

	discover_add_host_hint_addr(hint, nd->ndm_family, HOST_HINT_PRIO_NL, (void *)dst);
	return NL_SKIP;
}

static struct nl_sock *persist_nl_sock = NULL;

#define NEIGH_DUMP_TIMEOUT_MS 1000ULL

static void __attribute__((destructor))
discover_cleanup(void)
{
	if (persist_nl_sock) {
		nl_socket_free(persist_nl_sock);
		persist_nl_sock = NULL;
	}
}

/* Dump the kernel neighbour table once and feed each valid entry to cb_fn.
 * The persistent netlink socket is shared by every caller. */
static enum discover_dump_status
discover_neigh_dump(struct discover_context *dctx, int (*cb_fn)(struct nl_msg *, void *))
{
	struct nl_msg *msg = NULL;
	struct nl_cb *cb = NULL;
	struct ndmsg ndm = { };
	bool reset_sock = false;
	struct pollfd pfd;
	int ret;

	dctx->dump_status = DISCOVER_DUMP_PENDING;
	dctx->dump_deadline = discover_now_ms() + NEIGH_DUMP_TIMEOUT_MS;

	if (!persist_nl_sock) {
		persist_nl_sock = nl_socket_alloc();
		if (!persist_nl_sock) {
			dctx->dump_status = DISCOVER_DUMP_FAILED;
			goto out;
		}
		reset_sock = true;
		if (nl_connect(persist_nl_sock, NETLINK_ROUTE)) {
			dctx->dump_status = DISCOVER_DUMP_FAILED;
			goto out;
		}
	}
	nl_socket_disable_auto_ack(persist_nl_sock);
	if (nl_socket_set_nonblocking(persist_nl_sock) < 0) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		reset_sock = true;
		goto out;
	}
	cb = nl_cb_alloc(NL_CB_DEFAULT);
	if (!cb) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		goto out;
	}
	msg = nlmsg_alloc_simple(RTM_GETNEIGH, NLM_F_REQUEST | NLM_F_DUMP);
	if (!msg) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		goto out;
	}

	if (nlmsg_append(msg, &ndm, sizeof(ndm), 0) < 0) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		goto out;
	}
	if (nl_cb_set(cb, NL_CB_VALID, NL_CB_CUSTOM, cb_fn, dctx) < 0 ||
	    nl_cb_set(cb, NL_CB_FINISH, NL_CB_CUSTOM, nl_cb_done, dctx) < 0 ||
	    nl_cb_set(cb, NL_CB_OVERRUN, NL_CB_CUSTOM, nl_cb_overrun, dctx) < 0 ||
	    nl_cb_set(cb, NL_CB_INVALID, NL_CB_CUSTOM, nl_cb_invalid, dctx) < 0 ||
	    nl_cb_err(cb, NL_CB_CUSTOM, nl_cb_error, dctx) < 0) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		goto out;
	}

	reset_sock = true;
	if (nl_send_auto_complete(persist_nl_sock, msg) < 0) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		goto out;
	}
	pfd.fd = nl_socket_get_fd(persist_nl_sock);
	pfd.events = POLLIN;
	pfd.revents = 0;
	if (pfd.fd < 0) {
		dctx->dump_status = DISCOVER_DUMP_FAILED;
		goto out;
	}

	while (dctx->dump_status == DISCOVER_DUMP_PENDING) {
		uint64_t now = discover_now_ms();
		int timeout;

		if (now >= dctx->dump_deadline) {
			dctx->dump_status = DISCOVER_DUMP_TIMEOUT;
			break;
		}
		timeout = (int)(dctx->dump_deadline - now);
		pfd.revents = 0;
		ret = poll(&pfd, 1, timeout);
		if (ret < 0) {
			if (errno == EINTR)
				continue;
			dctx->dump_status = DISCOVER_DUMP_FAILED;
			break;
		}
		if (!ret) {
			dctx->dump_status = DISCOVER_DUMP_TIMEOUT;
			break;
		}
		if (pfd.revents & POLLIN) {
			ret = nl_recvmsgs(persist_nl_sock, cb);
			if (ret < 0 && ret != -NLE_AGAIN &&
			    dctx->dump_status == DISCOVER_DUMP_PENDING)
				dctx->dump_status = DISCOVER_DUMP_FAILED;
		} else if (pfd.revents & (POLLERR | POLLHUP | POLLNVAL)) {
			dctx->dump_status = DISCOVER_DUMP_FAILED;
		} else {
			dctx->dump_status = DISCOVER_DUMP_FAILED;
		}
		if (discover_now_ms() >= dctx->dump_deadline &&
		    dctx->dump_status == DISCOVER_DUMP_PENDING) {
			dctx->dump_status = DISCOVER_DUMP_TIMEOUT;
			break;
		}
		if (dctx->dump_status != DISCOVER_DUMP_PENDING)
			break;
	}
	if (dctx->dump_status == DISCOVER_DUMP_COMPLETE)
		reset_sock = false;

out:
	if (dctx->dump_status == DISCOVER_DUMP_PENDING)
		dctx->dump_status = DISCOVER_DUMP_FAILED;
	if (reset_sock && persist_nl_sock) {
		nl_socket_free(persist_nl_sock);
		persist_nl_sock = NULL;
	}
	if (cb)
		nl_cb_put(cb);
	if (msg)
		nlmsg_free(msg);
	return dctx->dump_status;
}

static void
discover_host_hints_nl(struct discover_context *dctx)
{
	(void)discover_neigh_dump(dctx, nl_cb_dump_neigh);
}

/*
 * Read-only neighbour snapshot for the Online Hosts page.
 *
 * Unlike the host hints above, state and interface survive here, so a host
 * that only has SLAAC/NDP entries can be shown and judged online without a
 * lease. WAN neighbours are left out. One snapshot is shared by every page
 * and poller for NEIGH_SNAP_TTL_MS; if a refresh fails the previous
 * snapshot is returned flagged stale together with its age.
 */
#define NEIGH_SNAP_MAX		4096
#define NEIGH_SNAP_TTL_MS	1500ULL
#define NEIGH_SNAP_RETRY_MS	3000ULL
#define NEIGH_SNAP_STALE_TTL_MS	180000ULL
#define NEIGH_VALID_STATES	(NUD_REACHABLE | NUD_STALE | NUD_DELAY | NUD_PROBE | NUD_PERMANENT)

struct neigh_entry {
	char ifname[IFNAMSIZ];
	uint8_t family, state;
	char address[INET6_ADDRSTRLEN];
	uint8_t mac[6];
};

struct neigh_ctx {
	struct discover_context d;	/* must stay first: nl_cb_done/error cast arg */
	struct neigh_entry *entries;
	size_t n, skipped;
	bool truncated, partial;
};

static struct neigh_entry *neigh_snap;
static size_t neigh_snap_n;
static bool neigh_snap_valid;
static uint64_t neigh_snap_taken, neigh_last_attempt;
static enum discover_dump_status neigh_last_status = DISCOVER_DUMP_FAILED;
static int neigh_snap_ifindices[64];
static char neigh_snap_ifnames[64][IFNAMSIZ];
static unsigned short neigh_snap_iftypes[64];
static size_t neigh_snap_ifindex_count;
static size_t neigh_last_skipped;
static struct blob_buf neigh_result;

static int
nl_cb_snapshot_neigh(struct nl_msg *msg, void *arg)
{
	struct neigh_ctx *nctx = arg;
	struct nlmsghdr *hdr = nlmsg_hdr(msg);
	const struct ndmsg *nd;
	struct nlattr *tb[NDA_MAX + 1];
	struct neigh_entry *e;
	size_t alen;
	static const uint8_t zero_mac[ETH_ALEN];
	const uint8_t *mac, *dst;
	const char *ifname;
	char address[INET6_ADDRSTRLEN];

	if (discover_dump_check(&nctx->d, hdr))
		return NL_STOP;

	if (hdr->nlmsg_type != RTM_NEWNEIGH)
		return NL_SKIP;
	if (!nlmsg_valid_hdr(hdr, (int)sizeof(*nd))) {
		nctx->d.dump_status = DISCOVER_DUMP_MALFORMED;
		return NL_STOP;
	}

	nd = nlmsg_data(hdr);
	if (nd->ndm_family != AF_INET && nd->ndm_family != AF_INET6)
		return NL_SKIP;
	if (!discover_is_lan_ifindex(&nctx->d, nd->ndm_ifindex))
		return NL_SKIP;
	if (!(nd->ndm_state & NEIGH_VALID_STATES))
		return NL_SKIP;
	/* Non-Ethernet entries cannot identify a LAN client by MAC. */
	if (!discover_lan_if_is_ethernet(&nctx->d, nd->ndm_ifindex))
		return NL_SKIP;
	if (nlmsg_parse(hdr, sizeof(*nd), tb, NDA_MAX, NULL) < 0) {
		nctx->d.dump_status = DISCOVER_DUMP_MALFORMED;
		return NL_STOP;
	}

	alen = nd->ndm_family == AF_INET ? 4 : 16;
	if (!tb[NDA_DST] || nla_len(tb[NDA_DST]) != (int)alen) {
		nctx->skipped++;
		nctx->partial = true;
		return NL_SKIP;
	}
	dst = nla_data(tb[NDA_DST]);
	if (nd->ndm_family == AF_INET) {
		uint32_t ip, host_ip;
		memcpy(&ip, dst, sizeof(ip));
		host_ip = ntohl(ip);
		if (ip == INADDR_ANY || ip == INADDR_BROADCAST ||
		    (host_ip >> 24) == 127 || IN_MULTICAST(host_ip))
			return NL_SKIP;
	} else {
		const struct in6_addr *ip6 = (const void *)dst;
		/* Link-local entries still prove the MAC is on the link. */
		if (IN6_IS_ADDR_UNSPECIFIED(ip6) || IN6_IS_ADDR_LOOPBACK(ip6) ||
		    IN6_IS_ADDR_MULTICAST(ip6))
			return NL_SKIP;
	}
	/* Non-host routes are normal exclusions even when their MAC is a group
	 * address. An applicable unicast Ethernet neighbor without a usable MAC
	 * makes absence inconclusive, but does not discard later records. */
	if (!tb[NDA_LLADDR] || nla_len(tb[NDA_LLADDR]) != ETH_ALEN) {
		nctx->skipped++;
		nctx->partial = true;
		return NL_SKIP;
	}
	mac = nla_data(tb[NDA_LLADDR]);
	if (!memcmp(mac, zero_mac, ETH_ALEN) || (mac[0] & 1)) {
		nctx->skipped++;
		nctx->partial = true;
		return NL_SKIP;
	}
	if (!(ifname = discover_lan_ifname(&nctx->d, nd->ndm_ifindex))) {
		nctx->skipped++;
		nctx->partial = true;
		return NL_SKIP;
	}
	if (!inet_ntop(nd->ndm_family, dst, address, sizeof(address))) {
		nctx->skipped++;
		nctx->partial = true;
		return NL_SKIP;
	}

	if (nctx->n >= NEIGH_SNAP_MAX) {
		nctx->truncated = true;
		return NL_SKIP;
	}
	e = &nctx->entries[nctx->n++];
	memset(e, 0, sizeof(*e));
	snprintf(e->ifname, sizeof(e->ifname), "%s", ifname);
	e->family = nd->ndm_family;
	e->state = nd->ndm_state;
	snprintf(e->address, sizeof(e->address), "%s", address);
	memcpy(e->mac, mac, ETH_ALEN);
	return NL_SKIP;
}

static const char *
neigh_state_name(unsigned int state)
{
	if (state & NUD_PERMANENT) return "permanent";
	if (state & NUD_REACHABLE) return "reachable";
	if (state & NUD_STALE) return "stale";
	if (state & NUD_DELAY) return "delay";
	if (state & NUD_PROBE) return "probe";
	if (state & NUD_INCOMPLETE) return "incomplete";
	if (state & NUD_FAILED) return "failed";
	return "other";
}

static bool
neigh_scope_equal(const struct discover_context *a,
		  const struct discover_context *b)
{
	return a->n_lan_ifindices == b->n_lan_ifindices &&
	       !memcmp(a->lan_ifindices, b->lan_ifindices,
		       a->n_lan_ifindices * sizeof(a->lan_ifindices[0])) &&
	       !memcmp(a->lan_ifnames, b->lan_ifnames,
		       a->n_lan_ifindices * sizeof(a->lan_ifnames[0])) &&
	       !memcmp(a->lan_iftypes, b->lan_iftypes,
		       a->n_lan_ifindices * sizeof(a->lan_iftypes[0]));
}

static enum discover_dump_status
neigh_snapshot_refresh(const struct discover_context *scope, size_t *skipped)
{
	struct neigh_ctx nctx = { .d = *scope };
	enum discover_dump_status status;
	struct discover_context verify = { 0 };

	nctx.entries = calloc(NEIGH_SNAP_MAX, sizeof(*nctx.entries));
	avl_init(&nctx.d.avl, avl_strcmp, false, NULL);
	if (!nctx.entries)
		return DISCOVER_DUMP_NOMEM;
	status = discover_neigh_dump(&nctx.d, nl_cb_snapshot_neigh);
	if (status == DISCOVER_DUMP_COMPLETE && nctx.truncated)
		status = DISCOVER_DUMP_TRUNCATED;
	else if (status == DISCOVER_DUMP_COMPLETE && nctx.partial)
		status = DISCOVER_DUMP_PARTIAL;
	if (skipped)
		*skipped = nctx.skipped;
	/* A failed or partial refresh may still serve last-good data, so validate
	 * scope after every dump before either replacing or retaining that cache. */
	if (!discover_populate_lan_ifindices(&verify) ||
	    !neigh_scope_equal(scope, &verify)) {
		free(nctx.entries);
		return DISCOVER_DUMP_SCOPE_CHANGED;
	}
	if (status != DISCOVER_DUMP_COMPLETE) {
		free(nctx.entries);
		return status;
	}
	free(neigh_snap);
	neigh_snap = nctx.entries;
	neigh_snap_n = nctx.n;
	neigh_snap_valid = true;
	neigh_snap_taken = discover_now_ms();
	memcpy(neigh_snap_ifindices, scope->lan_ifindices,
	       scope->n_lan_ifindices * sizeof(neigh_snap_ifindices[0]));
	memcpy(neigh_snap_ifnames, scope->lan_ifnames,
	       scope->n_lan_ifindices * sizeof(scope->lan_ifnames[0]));
	memcpy(neigh_snap_iftypes, scope->lan_iftypes,
	       scope->n_lan_ifindices * sizeof(scope->lan_iftypes[0]));
	neigh_snap_ifindex_count = scope->n_lan_ifindices;
	return DISCOVER_DUMP_COMPLETE;
}

static void
neigh_snapshot_invalidate(void)
{
	free(neigh_snap);
	neigh_snap = NULL;
	neigh_snap_n = 0;
	neigh_snap_valid = false;
	neigh_snap_ifindex_count = 0;
	memset(neigh_snap_ifindices, 0, sizeof(neigh_snap_ifindices));
	memset(neigh_snap_ifnames, 0, sizeof(neigh_snap_ifnames));
	memset(neigh_snap_iftypes, 0, sizeof(neigh_snap_iftypes));
}

static bool
neigh_snapshot_scope_matches(const struct discover_context *scope)
{
	return neigh_snap_valid && scope->n_lan_ifindices == neigh_snap_ifindex_count &&
	       !memcmp(scope->lan_ifindices, neigh_snap_ifindices,
		       scope->n_lan_ifindices * sizeof(neigh_snap_ifindices[0])) &&
	       !memcmp(scope->lan_ifnames, neigh_snap_ifnames,
		       scope->n_lan_ifindices * sizeof(neigh_snap_ifnames[0])) &&
	       !memcmp(scope->lan_iftypes, neigh_snap_iftypes,
		       scope->n_lan_ifindices * sizeof(neigh_snap_iftypes[0]));
}

static const char *
neigh_status_name(enum discover_dump_status status)
{
	switch (status) {
	case DISCOVER_DUMP_COMPLETE: return "ok";
	case DISCOVER_DUMP_TIMEOUT: return "timeout";
	case DISCOVER_DUMP_INTERRUPTED: return "interrupted";
	case DISCOVER_DUMP_OVERRUN: return "overrun";
	case DISCOVER_DUMP_MALFORMED: return "malformed";
	case DISCOVER_DUMP_INCOMPLETE: return "incomplete";
	case DISCOVER_DUMP_TRUNCATED: return "truncated";
	case DISCOVER_DUMP_SCOPE: return "scope_unavailable";
	case DISCOVER_DUMP_SCOPE_CHANGED: return "scope_changed";
	case DISCOVER_DUMP_NOMEM: return "no_memory";
	case DISCOVER_DUMP_PARTIAL: return "partial";
	default: return "netlink_error";
	}
}

static int
neighbors_get(struct ubus_context *ctx, struct ubus_object *obj,
	      struct ubus_request_data *req, const char *method,
	      struct blob_attr *msg)
{
	uint64_t now = discover_now_ms();
	uint64_t age;
	struct discover_context scope = { 0 };
	bool scope_ready, scope_changed = false, expired, ok, stale;
	size_t skipped = 0;
	void *interfaces, *list;

	scope_ready = discover_populate_lan_ifindices(&scope);
	if (!scope_ready) {
		scope_changed = neigh_snap_valid;
		neigh_snapshot_invalidate();
		neigh_last_status = DISCOVER_DUMP_SCOPE;
		neigh_last_skipped = 0;
		neigh_last_attempt = now;
	} else {
		if (neigh_snap_valid && !neigh_snapshot_scope_matches(&scope)) {
			scope_changed = true;
			neigh_snapshot_invalidate();
			neigh_last_status = DISCOVER_DUMP_SCOPE_CHANGED;
			neigh_last_skipped = 0;
			neigh_last_attempt = 0;
		}

		expired = !neigh_snap_valid || now - neigh_snap_taken >= NEIGH_SNAP_TTL_MS;
		if (expired && (neigh_last_status == DISCOVER_DUMP_COMPLETE ||
			!neigh_last_attempt || now - neigh_last_attempt >= NEIGH_SNAP_RETRY_MS)) {
			neigh_last_attempt = now;
			neigh_last_status = neigh_snapshot_refresh(&scope, &skipped);
			neigh_last_skipped = skipped;
			if (neigh_last_status == DISCOVER_DUMP_SCOPE_CHANGED) {
				neigh_snapshot_invalidate();
				neigh_last_status = DISCOVER_DUMP_SCOPE_CHANGED;
				neigh_last_skipped = 0;
				scope_changed = true;
				scope_ready = false;
				neigh_last_attempt = now;
			} else if (neigh_last_status == DISCOVER_DUMP_COMPLETE) {
				neigh_last_skipped = 0;
				scope_changed = false;
			}
		}
	}

	now = discover_now_ms();
	if (neigh_snap_valid && now - neigh_snap_taken > NEIGH_SNAP_STALE_TTL_MS)
		neigh_snapshot_invalidate();
	age = neigh_snap_valid ? now - neigh_snap_taken : 0;
	ok = neigh_snap_valid && age < NEIGH_SNAP_TTL_MS &&
	     neigh_last_status == DISCOVER_DUMP_COMPLETE;
	stale = neigh_snap_valid && !ok;

	if (blob_buf_init(&neigh_result, 0))
		return UBUS_STATUS_UNKNOWN_ERROR;
	if (blobmsg_add_u8(&neigh_result, "ok", ok) < 0 ||
	    blobmsg_add_u8(&neigh_result, "stale", stale) < 0 ||
	    blobmsg_add_u8(&neigh_result, "partial", neigh_last_status == DISCOVER_DUMP_PARTIAL) < 0 ||
	    blobmsg_add_u8(&neigh_result, "truncated", neigh_last_status == DISCOVER_DUMP_TRUNCATED) < 0 ||
	    blobmsg_add_u32(&neigh_result, "skipped_records",
			neigh_last_skipped > UINT32_MAX ? UINT32_MAX : (uint32_t)neigh_last_skipped) < 0 ||
	    blobmsg_add_u8(&neigh_result, "scope_changed", scope_changed) < 0 ||
	    blobmsg_add_string(&neigh_result, "status",
			ok ? "ok" : neigh_status_name(neigh_last_status)) < 0 ||
	    blobmsg_add_u32(&neigh_result, "age_ms", age > UINT32_MAX ? UINT32_MAX : (uint32_t)age) < 0)
		goto reply_error;
	interfaces = blobmsg_open_array(&neigh_result, "interfaces");
	if (!interfaces)
		goto reply_error;
	for (size_t i = 0; scope_ready && i < scope.n_lan_ifindices; i++)
		if (blobmsg_add_string(&neigh_result, NULL, scope.lan_ifnames[i]) < 0)
			goto reply_error;
	blobmsg_close_array(&neigh_result, interfaces);
	list = blobmsg_open_array(&neigh_result, "neighbors");
	if (!list)
		goto reply_error;
	for (size_t i = 0; neigh_snap_valid && i < neigh_snap_n; i++) {
		const struct neigh_entry *e = &neigh_snap[i];
		char macstr[18];
		void *row;

		snprintf(macstr, sizeof(macstr), "%02X:%02X:%02X:%02X:%02X:%02X",
			 e->mac[0], e->mac[1], e->mac[2], e->mac[3], e->mac[4], e->mac[5]);
		row = blobmsg_open_table(&neigh_result, NULL);
		if (!row ||
		    blobmsg_add_string(&neigh_result, "ifname", e->ifname) < 0 ||
		    blobmsg_add_u32(&neigh_result, "family", e->family == AF_INET ? 4 : 6) < 0 ||
		    blobmsg_add_string(&neigh_result, "address", e->address) < 0 ||
		    blobmsg_add_string(&neigh_result, "mac", macstr) < 0 ||
		    blobmsg_add_string(&neigh_result, "state", neigh_state_name(e->state)) < 0 ||
		    blobmsg_add_u8(&neigh_result, "valid", !!(e->state & NEIGH_VALID_STATES)) < 0)
			goto reply_error;
		blobmsg_close_table(&neigh_result, row);
	}
	blobmsg_close_array(&neigh_result, list);
	return ubus_send_reply(ctx, req, neigh_result.head);

reply_error:
	blob_buf_free(&neigh_result);
	return UBUS_STATUS_UNKNOWN_ERROR;
}

static int
clients_neighbors_init(struct ubus_context *ctx)
{
	static const struct ubus_method methods[] = { UBUS_METHOD_NOARG("get", neighbors_get) };
	static struct ubus_object_type type = UBUS_OBJECT_TYPE("luci-client-neighbors", methods);
	static struct ubus_object object = { .name = "luci.client-neighbors", .type = &type,
		.methods = methods, .n_methods = 1 };

	return ubus_add_object(ctx, &object);
}

void
clients_dhcp4_clients(void (*add)(const struct in_addr *, const unsigned char *))
{
	struct lease_entry *lease;

	lease_open();
	while ((lease = lease_next()) != NULL) {
		if (lease->af == AF_INET && lease->expire != 0 && !ea_empty(&lease->mac))
			add(&lease->addr[0].in, lease->mac.ether_addr_octet);
	}
	lease_close();
}

/* Discover accounting identities without DNS lookups or browser requests. */
void
clients_traffic_discover(void (*add)(int, const void *, const unsigned char *))
{
	struct discover_context dctx = { 0 };
	struct host_hint *hint, *next;
	struct host_hint_addr *addr, *anext;
	struct lease_entry *lease;

	avl_init(&dctx.avl, avl_strcmp, false, NULL);
	discover_populate_wan_ifindices(&dctx);
	discover_host_hints_nl(&dctx);
	avl_for_each_element_safe(&dctx.avl, hint, avl, next) {
		struct ether_addr *mac = ether_aton(hint->avl.key);
		avl_for_each_element_safe(&hint->ipaddrs, addr, avl, anext) {
			if (mac)
				add(AF_INET, &addr->addr.in, mac->ether_addr_octet);
			avl_delete(&hint->ipaddrs, &addr->avl);
			free(addr);
		}
		avl_for_each_element_safe(&hint->ip6addrs, addr, avl, anext) {
			if (mac)
				add(AF_INET6, &addr->addr.in6, mac->ether_addr_octet);
			avl_delete(&hint->ip6addrs, &addr->avl);
			free(addr);
		}
		avl_delete(&dctx.avl, &hint->avl);
		free(hint);
	}

	/* Current leases take precedence over stale neighbour cache entries. */
	lease_open();
	while ((lease = lease_next()) != NULL) {
		if (lease->expire == 0 || ea_empty(&lease->mac))
			continue;
		for (int i = 0; i < lease->n_addr; i++)
			add(lease->af, &lease->addr[i], lease->mac.ether_addr_octet);
	}
	lease_close();
}

static int
clients_plugin_init(const struct rpc_daemon_ops *o, struct ubus_context *ctx)
{
	int ret = clients_traffic_init(ctx);
	if (!ret)
		ret = clients_webprobe_init(ctx);
	if (!ret)
		ret = clients_neighbors_init(ctx);
	return ret;
}

struct rpc_plugin rpc_plugin = {
	.init = clients_plugin_init
};
