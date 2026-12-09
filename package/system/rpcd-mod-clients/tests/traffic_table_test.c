// SPDX-License-Identifier: Apache-2.0
/*
 * Host-side checks for flow table capacity handling in traffic.c.
 * The translation unit is included directly so the real parser and sampler
 * run against synthetic conntrack records; see run.sh for the build.
 *
 * usage: traffic_table_test <records> or traffic_table_test --lifecycle
 */
#ifndef STATE_FILE
#error "tests/run.sh must set STATE_FILE to a private temporary path"
#endif
#include "../src/traffic.c"

/* Symbols that live in other translation units of the plugin. */
void clients_traffic_discover(void (*add)(int, const void *, const unsigned char *)) { (void)add; }
bool clients_discover_leases_changed(void) { return false; }

static int failures;
#define CHECK(cond, ...) do { \
	if (cond) printf("PASS "); else { printf("FAIL "); failures++; } \
	printf(__VA_ARGS__); printf("\n"); } while (0)

static const unsigned char mac_a[6] = { 0x02, 0, 0, 0, 0, 0x01 };
static const unsigned char mac_b[6] = { 0x02, 0, 0, 0, 0, 0x02 };
static const uint8_t ip_a[4] = { 10, 0, 0, 1 };
static const uint8_t ip_b[4] = { 10, 0, 0, 2 };

struct buf { unsigned char d[512]; size_t n; };

static struct nlattr *put(struct buf *b, unsigned short type, const void *data, size_t len)
{
	struct nlattr *a = (void *)(b->d + b->n);
	a->nla_len = NLA_HDRLEN + len;
	a->nla_type = type;
	if (len)
		memcpy((char *)a + NLA_HDRLEN, data, len);
	b->n += NLA_ALIGN(NLA_HDRLEN + len);
	return a;
}

static void close_nest(struct buf *b, struct nlattr *a)
{
	a->nla_len = (unsigned char *)(b->d + b->n) - (unsigned char *)a;
}

static void be64(uint64_t v, unsigned char out[8])
{
	for (int i = 7; i >= 0; i--) { out[i] = v & 0xff; v >>= 8; }
}

/* Build one conntrack record; src/dst are the original tuple endpoints. */
static void ct_record(unsigned char *out, size_t *outlen, const uint8_t *src, uint32_t id,
                      uint64_t up, uint64_t down, bool destroy)
{
	struct buf b = { .n = 0 };
	static const uint8_t remote[4] = { 8, 8, 8, 8 };
	uint8_t proto = IPPROTO_TCP;
	uint16_t sport = htons(1000 + (id & 0x7fff)), dport = htons(443);
	unsigned char cnt[8];
	struct nlattr *t, *ip, *pr, *c;

	t = put(&b, CTA_TUPLE_ORIG | NLA_F_NESTED, NULL, 0);
	ip = put(&b, CTA_TUPLE_IP | NLA_F_NESTED, NULL, 0);
	put(&b, CTA_IP_V4_SRC, src, 4);
	put(&b, CTA_IP_V4_DST, remote, 4);
	close_nest(&b, ip);
	pr = put(&b, CTA_TUPLE_PROTO | NLA_F_NESTED, NULL, 0);
	put(&b, CTA_PROTO_NUM, &proto, 1);
	put(&b, CTA_PROTO_SRC_PORT, &sport, 2);
	put(&b, CTA_PROTO_DST_PORT, &dport, 2);
	close_nest(&b, pr);
	close_nest(&b, t);

	t = put(&b, CTA_TUPLE_REPLY | NLA_F_NESTED, NULL, 0);
	ip = put(&b, CTA_TUPLE_IP | NLA_F_NESTED, NULL, 0);
	put(&b, CTA_IP_V4_SRC, remote, 4);
	put(&b, CTA_IP_V4_DST, src, 4);
	close_nest(&b, ip);
	close_nest(&b, t);

	put(&b, CTA_ID, &id, 4);

	c = put(&b, CTA_COUNTERS_ORIG | NLA_F_NESTED, NULL, 0);
	be64(up, cnt);
	put(&b, CTA_COUNTERS_BYTES, cnt, 8);
	close_nest(&b, c);
	c = put(&b, CTA_COUNTERS_REPLY | NLA_F_NESTED, NULL, 0);
	be64(down, cnt);
	put(&b, CTA_COUNTERS_BYTES, cnt, 8);
	close_nest(&b, c);

	struct nlmsghdr *nlh = (void *)out;
	struct nfgenmsg *nfg = NLMSG_DATA(nlh);
	memset(nlh, 0, sizeof(*nlh) + sizeof(*nfg));
	nlh->nlmsg_type = (NFNL_SUBSYS_CTNETLINK << 8) |
		(destroy ? IPCTNL_MSG_CT_DELETE : IPCTNL_MSG_CT_NEW);
	nfg->nfgen_family = AF_INET;
	memcpy((char *)nfg + NLMSG_ALIGN(sizeof(*nfg)), b.d, b.n);
	nlh->nlmsg_len = NLMSG_LENGTH(sizeof(*nfg)) + b.n;
	*outlen = nlh->nlmsg_len;
}

static void feed(const uint8_t *src, uint32_t id, uint64_t up, uint64_t down, bool in_dump, bool destroy)
{
	unsigned char rec[1024];
	size_t len;
	ct_record(rec, &len, src, id, up, down, destroy);
	handle_conntrack_entry((struct nlmsghdr *)rec, in_dump && !destroy, true);
}

static void begin_round(void)
{
	struct host *h;
	avl_for_each_element(&hosts, h, avl)
		h->pending_connections = h->pending_routed_connections = 0;
	generation++;
	dumping = true;
	sampled = now_ms() - 1000;
}

static struct host *host_a(void) { return get_host(mac_a, false); }
static struct flow *first_flow(void)
{
	struct flow *f;
	avl_for_each_element(&flows, f, avl)
		return f;
	return NULL;
}
static struct client *client_a(void)
{
	struct address address = { .family = AF_INET };
	struct client *c;
	memcpy(address.bytes, ip_a, sizeof(ip_a));
	return avl_find_element(&clients, &address, c, avl);
}

/* Flow ids [first, last) with a per-flow cumulative byte count. */
static void round_flows(uint32_t first, uint32_t last, uint64_t up, uint64_t down)
{
	begin_round();
	for (uint32_t id = first; id < last; id++)
		feed(ip_a, id, up, down, true, false);
	finish_dump();
}

static void fixture_init(void)
{
	avl_init(&clients, address_cmp, false, NULL);
	avl_init(&flows, flow_cmp, false, NULL);
	avl_init(&hosts, mac_cmp, false, NULL);
	avl_init(&bindings, address_cmp, false, NULL);
	ct_fd.fd = -1;
	sequence = generation = 0;
	dump_started = sampled = 0;
	started = now_ms();
	incomplete = flow_overflow = coverage_gap = false;
	dumping = initialized = false;
	failure = "warming_up";
	last_state_save = last_rates_query = last_discover = last_ifaddrs = 0;
	state_saved = state_dirty = false;
	router_addresses = NULL;
}

static void fixture_reset(void)
{
	struct client *c, *cn;
	struct host *h, *hn;
	clear_flows();
	if (router_addresses)
		freeifaddrs(router_addresses);
	avl_for_each_element_safe(&clients, c, avl, cn) {
		avl_delete(&clients, &c->avl);
		free(c);
	}
	avl_for_each_element_safe(&hosts, h, avl, hn) {
		avl_delete(&hosts, &h->avl);
		free(h);
	}
	fixture_init();
}

static void fixture_bind_clients(void)
{
	bind_client(AF_INET, ip_a, mac_a);
	bind_client(AF_INET, ip_b, mac_b);
}

static int report_result(void)
{
	/* The plugin destructor would otherwise recreate this test-only checkpoint. */
	state_dirty = false;
	unlink(STATE_FILE);
	unlink(STATE_FILE ".new");
	printf("== %s (%d failures)\n", failures ? "FAILED" : "OK", failures);
	return failures ? 1 : 0;
}

static void test_destroy_tombstone(void)
{
	struct host *h;
	struct flow *f;
	unlink(STATE_FILE);
	unlink(STATE_FILE ".new");
	fixture_reset();
	fixture_bind_clients();

	round_flows(9, 10, 1000, 2000);
	round_flows(9, 10, 1300, 2600);
	h = host_a();
	CHECK(h && h->total[0] == 300 && h->total[1] == 600, "known flow has expected bidirectional delta before DESTROY");
	if (!h)
		return;

	/* The dump record and its queued DESTROY both contribute only their delta. */
	begin_round();
	feed(ip_a, 9, 1500, 2800, true, false);
	feed(ip_a, 9, 1700, 3100, false, true);
	finish_dump();
	f = first_flow();
	CHECK(f && f->destroyed, "known DESTROY leaves a tombstone");
	CHECK(h->total[0] == 700 && h->total[1] == 1100, "DESTROY contributes final bytes once");
	if (!f)
		return;

	/* A stale dump record for the same key cannot revive or recount the flow. */
	begin_round();
	feed(ip_a, 9, 1900, 3300, true, false);
	finish_dump();
	CHECK(flows.count == 1 && f->destroyed, "stale dump record remains behind tombstone");
	CHECK(h->total[0] == 700 && h->total[1] == 1100, "stale dump record adds no bytes");

	/* Tombstones expire after two complete dump generations without the flow. */
	begin_round();
	finish_dump();
	CHECK(flows.count == 0, "tombstone expires after two missed generations");
	CHECK(h->connections == 0, "connection count clears after the flow disappears");
}

static void test_restart_state(void)
{
	struct host *h;
	struct client *c;
	struct flow *f;
	uint64_t started_before;
	unlink(STATE_FILE);
	unlink(STATE_FILE ".new");
	fixture_reset();
	fixture_bind_clients();

	round_flows(19, 20, 1000, 2000);
	round_flows(19, 20, 1500, 2600);
	h = host_a();
	CHECK(h->total[0] == 500 && h->total[1] == 600, "pre-restart totals include measured deltas");
	started_before = started;
	save_state();

	fixture_reset();
	load_state();
	h = host_a();
	c = client_a();
	f = first_flow();
	CHECK(h && h->total[0] == 500 && h->total[1] == 600, "restart restores both totals");
	CHECK(f && f->bytes[0] == 1500 && f->bytes[1] == 2600, "restart restores flow baselines");
	CHECK(started == started_before && incomplete, "restart preserves session start and marks downtime incomplete");
	if (!h || !c || !f)
		return;

	round_flows(19, 20, 1500, 2600);
	CHECK(h->total[0] == 500 && h->total[1] == 600, "unchanged post-restart counters are not charged twice");
	CHECK(!h->ready && !c->ready, "first post-restart sample remains unready");
	round_flows(19, 20, 1800, 3000);
	CHECK(h->total[0] == 800 && h->total[1] == 1000, "next interval charges only post-restart growth");
	CHECK(h->ready && c->ready, "second post-restart sample is ready");

	/* A saved tombstone remains authoritative across another daemon restart. */
	begin_round();
	feed(ip_a, 19, 1900, 3100, true, false);
	feed(ip_a, 19, 2000, 3300, false, true);
	finish_dump();
	h = host_a();
	CHECK(h->total[0] == 1000 && h->total[1] == 1300, "pre-restart DESTROY final counters are included");
	save_state();

	fixture_reset();
	load_state();
	h = host_a();
	f = first_flow();
	CHECK(h->total[0] == 1000 && h->total[1] == 1300 && f && f->destroyed,
	      "restart restores totals and destroyed-flow tombstone");
	if (!h || !f)
		return;
	begin_round();
	feed(ip_a, 19, 2100, 3400, true, false);
	finish_dump();
	CHECK(h->total[0] == 1000 && h->total[1] == 1300, "restored tombstone blocks a stale record");
	begin_round();
	finish_dump();
	CHECK(flows.count == 0, "restored tombstone expires after two missed generations");
}

int main(int argc, char **argv)
{
	if (argc > 1 && !strcmp(argv[1], "--lifecycle")) {
		unlink(STATE_FILE);
		fixture_init();
		test_destroy_tombstone();
		test_restart_state();
		return report_result();
	}
	uint32_t n = argc > 1 ? (uint32_t)atoi(argv[1]) : 32769;
	uint32_t tracked = n < MAX_FLOWS ? n : MAX_FLOWS;

	unlink(STATE_FILE);
	fixture_init();
	fixture_bind_clients();
	printf("== %u records, capacity %d\n", n, MAX_FLOWS);

	round_flows(0, n, 1000, 2000);	/* baselines, nothing counted yet */
	round_flows(0, n, 2000, 4000);	/* +1000/+2000 per tracked flow */

	struct host *h = host_a();
	CHECK(flows.count == tracked, "flow table holds %u of %u records (count=%zu)", tracked, n, (size_t)flows.count);
	CHECK(failure == NULL, "sampler was not reset (failure=%s)", failure ? failure : "none");
	CHECK(h->connections == n, "connection count covers every record (%u)", h->connections);
	CHECK(h->routed_connections == n, "routed connection count covers every record (%u)", h->routed_connections);
	CHECK(h->total[0] == 1000ULL * tracked, "upload total counts tracked flows only (%llu)", (unsigned long long)h->total[0]);
	CHECK(h->total[1] == 2000ULL * tracked, "download total counts tracked flows only (%llu)", (unsigned long long)h->total[1]);
	if (n <= MAX_FLOWS) {
		CHECK(!incomplete, "totals not marked incomplete below capacity");
		CHECK(h->ready, "host rate ready below capacity");
		CHECK(!coverage_gap, "no coverage gap below capacity");
		goto out;
	}
	CHECK(incomplete, "totals marked incomplete when records were skipped");
	CHECK(!h->ready, "host rate held back while a flow is skipped");
	CHECK(coverage_gap, "coverage gap recorded");

	/* Keep overflowing for several rounds: still no reset, baselines kept. */
	uint64_t before = h->total[0];
	uint64_t before_down;
	for (int r = 0; r < 3; r++) {
		round_flows(0, n, 2000, 4000);
		CHECK(failure == NULL && flows.count == tracked, "overflow round %d keeps the table (count=%zu)", r, (size_t)flows.count);
	}
	CHECK(h->total[0] == before, "no phantom traffic while saturated");
	CHECK(h->connections == n && h->routed_connections == n,
	      "connection counts remain complete during repeated overflow");

	/* A destroy notification for an unknown flow at capacity is skipped too. */
	begin_round();
	dumping = false;
	feed(ip_a, 60000, 9, 9, false, true);
	CHECK(failure == NULL && flows.count == tracked, "destroy of an unknown flow at capacity does not reset");
	generation--;

	/* Free five slots (flows 0..4 vanish) while flow n-1 keeps a huge counter. */
	uint64_t huge = 5000000000ULL;
	for (int r = 0; r < 3; r++) {
		begin_round();
		for (uint32_t id = 5; id < n - 1; id++)
			feed(ip_a, id, 2000, 4000, true, false);
		feed(ip_a, n - 1, huge, huge, true, false);
		finish_dump();
	}
	CHECK(flows.count <= MAX_FLOWS - 4, "slots released (count=%zu)", (size_t)flows.count);
	before = h->total[0];
	CHECK(h->total[0] < huge, "history of the late flow was not credited (%llu)", (unsigned long long)h->total[0]);
	CHECK(h->rate[0] < 1000000ULL, "no rate spike after admission (%llu B/s)", (unsigned long long)h->rate[0]);
	CHECK(!coverage_gap, "coverage restored after a full dump");
	CHECK(h->connections == n - 5 && h->routed_connections == n - 5,
	      "connection counts reflect the complete recovery dump");
	struct client *admitted_owner = client_a();
	CHECK(admitted_owner && !h->ready && !admitted_owner->ready,
	      "owners stay unready for the baseline-only admission sample");

	/* Only growth after the baseline counts; a really new flow counts fully. */
	before = h->total[0];
	before_down = h->total[1];
	begin_round();
	for (uint32_t id = 5; id < n - 1; id++)
		feed(ip_a, id, 2000, 4000, true, false);
	feed(ip_a, n - 1, huge + 700, huge + 900, true, false);
	feed(ip_a, 70000, 300, 400, true, false);
	finish_dump();
	CHECK(h->total[0] == before + 700 + 300, "growth counted after baseline (+%llu)", (unsigned long long)(h->total[0] - before));
	CHECK(h->total[1] == before_down + 900 + 400, "download growth counted after baseline (+%llu)", (unsigned long long)(h->total[1] - before_down));
	CHECK(h->ready && client_a()->ready, "host and client ready after a measured post-baseline interval");

	/* Counter regression never subtracts. */
	begin_round();
	for (uint32_t id = 5; id < n - 1; id++)
		feed(ip_a, id, 2000, 4000, true, false);
	feed(ip_a, n - 1, 10, 10, true, false);
	feed(ip_a, 70000, 300, 400, true, false);
	uint64_t t = h->total[0];
	finish_dump();
	CHECK(h->total[0] == t, "counter regression adds nothing");
out:
	return report_result();
}
