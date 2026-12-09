// SPDX-License-Identifier: Apache-2.0
// Logic checks for the neighbour snapshot handling in online_hosts.js.
// Run: node tests/online_hosts_neighbors_test.js
'use strict';
const fs = require('fs'), net = require('net'), path = require('path');

const src = fs.readFileSync(path.join(__dirname,
	'../htdocs/luci-static/resources/view/status/online_hosts.js'), 'utf8');
const L = { toArray: x => x == null ? [] : Array.isArray(x) ? x : [x] };
const validation = {
	parseIPv4: ip => /^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip.split('.').map(Number) : null,
	parseIPv6: ip => {
		if (!net.isIPv6(ip)) return null;
		const [h, t] = ip.split('::');
		const hp = h ? h.split(':') : [], tp = t ? t.split(':') : [];
		if (t === undefined) return hp.map(x => parseInt(x, 16));
		return [...hp, ...Array(8 - hp.length - tp.length).fill('0'), ...tp].map(x => parseInt(x, 16));
	}
};
let clock = 1e6;
const perf = { now: () => clock };
const obj = new Function('L', 'rpc', 'baseclass', 'validation', 'uci', 'fs', 'network', 'poll',
	'E', '_', 'document', 'performance', '"use strict";' + src)(
	L, { declare: () => () => null }, { extend: o => o }, validation, {}, {}, {}, {},
	() => ({}), x => x, {}, perf);

let fails = 0;
const t = (name, ok) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name); };
const N = (mac, address, family, o = {}) => Object.assign(
	{ mac, address, family, ifname: 'br-lan', state: 'reachable', valid: true }, o);
const ok = (neighbors, age = 0) => ({ ok: true, status: 'ok', stale: false, truncated: false, age_ms: age, neighbors });
const hints = { hosts: {} };

// --- snapshot contract
let s = obj.neighborSnapshot(ok([N('AA:BB:CC:00:00:01', '2001:db8::1', 6)]));
t('complete ok reply is current and trusted', s.current && s.trusted && s.entries.length == 1);

clock += 60000; s = obj.neighborSnapshot(null);
t('RPC failure keeps the last good entries but is not current', s.cached && !s.current && s.entries.length == 1);
t('failure explains itself', typeof obj.neighborStatusMessage(s) == 'string');

clock += 130000; s = obj.neighborSnapshot(null);
t('entries older than 180 s are dropped', !s.cached && s.entries.length == 0 && !s.current);

obj.neighborSnapshot(ok([N('AA:BB:CC:00:00:01', '2001:db8::1', 6)]));
for (const status of ['timeout', 'truncated', 'malformed', 'interrupted', 'netlink_error']) {
	s = obj.neighborSnapshot({ ok: false, status, stale: true, age_ms: 10, neighbors: [] });
	t(`status ${status} is never current`, !s.current && s.status == status && obj.neighborStatusMessage(s) != null);
}
s = obj.neighborSnapshot({ ok: true, status: 'ok', truncated: true, neighbors: [] });
t('truncated flag blocks a current snapshot', !s.current);
s = obj.neighborSnapshot({ ok: true, neighbors: [] });
t('reply without status is not trusted as current', !s.current);

obj.neighborSnapshot(ok([N('AA:BB:CC:00:00:01', '2001:db8::1', 6)]));
s = obj.neighborSnapshot({ ok: false, status: 'scope_changed', scope_changed: true, neighbors: [] });
t('scope change drops the cache', s.scopeChanged && !s.cached && s.entries.length == 0);
s = obj.neighborSnapshot({ ok: false, status: 'scope_unavailable', neighbors: [] });
t('scope unavailable is never current', !s.current && obj.neighborStatusMessage(s) != null);

// --- indexing
let idx = obj.indexNeighbors([N('AA:BB:CC:00:00:05', '2001:db8::5', 6, { ifname: 'lan4' })], true);
t('trusted LAN scope accepts any LAN interface name', idx.has('AA:BB:CC:00:00:05'));
idx = obj.indexNeighbors([N('AA:BB:CC:00:00:05', '2001:db8::5', 6, { ifname: 'lan4' }),
	N('AA:BB:CC:00:00:07', '2001:db8::7', 6, { ifname: 'br-guest.20' })], false);
t('untrusted fallback keeps br-* only', !idx.has('AA:BB:CC:00:00:05') && idx.has('AA:BB:CC:00:00:07'));
idx = obj.indexNeighbors([N('AA:BB:CC:00:00:04', '2001:db8::4', 6, { state: 'failed', valid: false }),
	N('AA:BB:CC:00:00:08', 'not-an-ip', 4), N('zz', '2001:db8::9', 6)], true);
t('FAILED and malformed entries are ignored', idx.size == 1 && idx.get('AA:BB:CC:00:00:08').ip4.length == 0);

// --- rows
idx = obj.indexNeighbors([N('AA:BB:CC:00:00:01', '2001:db8::1', 6), N('AA:BB:CC:00:00:01', 'fe80::1', 6)], true);
let clients = [];
obj.applyNeighbors(clients, idx, hints, true);
t('SLAAC-only host gets a row with the global address only',
	clients.length == 1 && clients[0].ip6addrs.length == 1 && clients[0].ip6addrs[0] == '2001:db8::1');
t('row is active and not marked stale', clients[0].activeAddresses.length == 1 && !clients[0].neighborDataStale);

idx = obj.indexNeighbors([N('AA:BB:CC:00:00:02', '192.168.1.9', 4), N('AA:BB:CC:00:00:02', '2001:db8::2', 6)], true);
clients = [{ macaddr: 'AA:BB:CC:00:00:02', hostname: 'pc', ipaddrs: ['192.168.1.9'], ip6addrs: [],
	interfaces: ['lan'], leases: [], leases6: [], activeAddresses: ['192.168.1.9'] }];
obj.applyNeighbors(clients, idx, hints, true);
obj.applyNeighbors(clients, idx, hints, true);
t('dual-stack merges into the existing row without duplicates',
	clients.length == 1 && clients[0].ip6addrs.length == 1 && clients[0].ipaddrs.length == 1);

idx = obj.indexNeighbors([N('AA:BB:CC:00:00:03', '192.168.1.30', 4)], true);
clients = [];
obj.applyNeighbors(clients, idx, hints, true);
t('IPv4-only neighbour without a lease also gets a row', clients.length == 1 && clients[0].ipaddrs[0] == '192.168.1.30');

idx = obj.indexNeighbors([N('AA:BB:CC:00:00:06', '2001:db8::6', 6)], true);
clients = [];
obj.applyNeighbors(clients, idx, hints, false);
t('non-current data never marks addresses active', clients.length == 1 && clients[0].activeAddresses.length == 0 && clients[0].neighborDataStale);

// --- connection counts follow the online state
t('unknown online state shows no count', JSON.stringify(obj.rateValue([], { connections: { 'AA:BB:CC:00:00:01': 3 } }, 'connections', 'AA:BB:CC:00:00:01', null)) == '[-1,"-"]');
t('offline host shows zero connections', obj.rateValue([], { connections: {} }, 'connections', 'AA:BB:CC:00:00:01', false)[1] == '0');

console.log(fails ? `== FAILED (${fails})` : '== OK');
process.exit(fails ? 1 : 0);
