// SPDX-License-Identifier: Apache-2.0
// Original-Author: coolsnowwolf <coolsnowwolf@gmail.com>
// Upstream: https://github.com/coolsnowwolf/luci (openwrt-25.12)
// Retain discovered clients in RAM for this boot, independently of the browser.
const MAX_SLAAC_ADDRS = 8;

function parse_ipv6(ip) {
	if (type(ip) != 'string')
		return null;
	ip = replace(ip, /\/\d+$/, '');
	let groups;
	if (index(ip, '::') >= 0) {
		let halves = split(ip, '::');
		if (length(halves) != 2)
			return null;
		let left = length(halves[0]) ? split(halves[0], ':') : [];
		let right = length(halves[1]) ? split(halves[1], ':') : [];
		let fill = 8 - length(left) - length(right);
		if (fill < 1)
			return null;
		groups = [ ...left ];
		for (let i = 0; i < fill; i++)
			push(groups, '0');
		for (let g in right)
			push(groups, g);
	} else {
		groups = split(ip, ':');
		if (length(groups) != 8)
			return null;
	}
	let words = [];
	for (let g in groups) {
		if (!match(g, /^[0-9a-f]{1,4}$/i))
			return null;
		push(words, int(g, 16));
	}
	return words;
}

function ipv6_key(w) {
	return w ? sprintf('%x:%x:%x:%x:%x:%x:%x:%x', w[0], w[1], w[2], w[3], w[4], w[5], w[6], w[7]) : null;
}

function is_display_ipv6_words(w) {
	if (!w)
		return false;
	if ((w[0] & 0xffc0) == 0xfe80 || (w[0] & 0xff00) == 0xff00)
		return false;
	let nonzero = false;
	for (let i = 0; i < 7; i++) {
		if (w[i] != 0) {
			nonzero = true;
			break;
		}
	}
	if (!nonzero && w[7] <= 1)
		return false;
	return true;
}

function lan_ipv6_info(lan_status) {
	let info = { prefixes: [], local_keys: {} };
	if (type(lan_status) != 'object')
		return info;

	let add_local = function(addr) {
		let key = ipv6_key(parse_ipv6(addr));
		if (key)
			info.local_keys[key] = true;
	};
	let add_prefix = function(addr, mask) {
		let w = parse_ipv6(addr);
		let m = int(mask);
		if (w && is_display_ipv6_words(w) && m >= 1 && m <= 128)
			push(info.prefixes, { words: w, mask: m });
	};

	for (let item in type(lan_status['ipv6-prefix-assignment']) == 'array' ? lan_status['ipv6-prefix-assignment'] : []) {
		if (type(item) != 'object')
			continue;
		add_prefix(item.address, item.mask || 64);
		if (type(item['local-address']) == 'object')
			add_local(item['local-address'].address);
	}
	for (let item in type(lan_status['ipv6-address']) == 'array' ? lan_status['ipv6-address'] : []) {
		if (type(item) != 'object')
			continue;
		add_prefix(item.address, item.mask || 64);
		add_local(item.address);
	}
	return info;
}

function ipv6_in_prefixes(w, prefixes) {
	if (!length(prefixes))
		return true;
	for (let p in prefixes) {
		let rem = p.mask;
		let matched = true;
		for (let i = 0; i < 8 && rem > 0; i++) {
			let bits = rem >= 16 ? 16 : rem;
			let mask = bits == 16 ? 0xffff : ((0xffff << (16 - bits)) & 0xffff);
			if ((w[i] & mask) != (p.words[i] & mask)) {
				matched = false;
				break;
			}
			rem -= bits;
		}
		if (matched)
			return true;
	}
	return false;
}

export function slaac_leases(hints, lan_status, known_macs) {
	let leases = [];
	if (type(hints) != 'object')
		return leases;
	let info = lan_ipv6_info(lan_status);

	for (let raw_mac in keys(hints)) {
		let host = hints[raw_mac];
		if (!match(raw_mac, /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i) ||
		    raw_mac == '00:00:00:00:00:00' || (int(substr(raw_mac, 0, 2), 16) & 1))
			continue;
		let mac = uc(raw_mac);
		if (type(known_macs) == 'object' && !known_macs[mac])
			continue;
		if (type(host) != 'object')
			continue;

		let raw_ips = type(host.ip6addrs) == 'array' ? host.ip6addrs :
			(type(host.ipv6) == 'array' ? host.ipv6 : []);
		let ips = [], seen = {};
		for (let ip in raw_ips) {
			if (length(ips) >= MAX_SLAAC_ADDRS)
				break;
			let w = parse_ipv6(ip);
			if (!is_display_ipv6_words(w))
				continue;
			let key = ipv6_key(w);
			if (info.local_keys[key] || seen[key])
				continue;
			if (!ipv6_in_prefixes(w, info.prefixes))
				continue;
			seen[key] = true;
			push(ips, replace(ip, /\/\d+$/, ''));
		}
		if (length(ips))
			push(leases, { macaddr: mac, interface: 'br-lan', ip6addrs: ips, _slaac: true });
	}
	return leases;
};

export function arp_leases(text) {
	let leases = [];
	for (let line in split(text || '', '\n')) {
		let f = split(trim(line), /\s+/);
		if (length(f) != 6 || f[5] != 'br-lan' || !(int(f[2], 16) & 2) ||
		    !match(f[0], /^\d+\.\d+\.\d+\.\d+$/) ||
		    !match(f[3], /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i) ||
		    f[3] == '00:00:00:00:00:00' || (int(substr(f[3], 0, 2), 16) & 1))
			continue;
		push(leases, { ipaddr: f[0], macaddr: uc(f[3]), interface: f[5] });
	}
	return leases;
};

export function update_history(previous, current, boot_id, lan_status) {
	if (type(previous) != 'object' || previous.version != 1 || previous.boot_id != boot_id)
		previous = {};
	let info = lan_ipv6_info(lan_status);
	let result = { version: 1, boot_id, dhcp_leases: [], dhcp6_leases: [] };
	for (let family in ['dhcp_leases', 'dhcp6_leases']) {
		let records = {};
		for (let source in [previous, current]) {
			for (let lease in type(source[family]) == 'array' ? source[family] : []) {
				if (type(lease) != 'object')
					continue;
				let mac = type(lease.macaddr) == 'string' ? uc(lease.macaddr) : '';
				let identity = mac || lc(lease.duid || '');
				let key = sprintf('%J', [identity, lease.interface || '',
					family == 'dhcp_leases' ? lease.ipaddr : [lease.duid || '', lease.iaid || '', lease.ip6addr || '']]);
				let old = records[key] || {};
				let record = { ...old, ...lease };
				if (mac)
					record.macaddr = mac;
				if (family == 'dhcp6_leases') {
					let ips = [];
					if (record._slaac) {
						let seen = {};
						for (let item in [lease, old]) {
							for (let ip in type(item.ip6addrs) == 'array' ? item.ip6addrs : []) {
								if (length(ips) >= MAX_SLAAC_ADDRS)
									break;
								let w = parse_ipv6(ip);
								if (!is_display_ipv6_words(w))
									continue;
								let ip_key = ipv6_key(w);
								if (info.local_keys[ip_key] || seen[ip_key])
									continue;
								if (length(info.prefixes) && !ipv6_in_prefixes(w, info.prefixes))
									continue;
								seen[ip_key] = true;
								push(ips, replace(ip, /\/\d+$/, ''));
							}
						}
					} else {
						for (let item in [old, lease])
							for (let ip in type(item.ip6addrs) == 'array' ? item.ip6addrs : [])
								if (index(ips, ip) < 0)
									push(ips, ip);
					}
					record.ip6addrs = ips;
				}
				records[key] = record;
			}
		}
		if (family == 'dhcp6_leases') {
			let list = [];
			for (let r in values(records)) {
				if (r._slaac && !length(r.ip6addrs))
					continue;
				push(list, r);
			}
			result[family] = list;
		} else {
			result[family] = values(records);
		}
	}
	return result;
};

// Cache both successful and unsuccessful PTR lookups. Bind results to MAC + IP
// so an address handed to another client cannot inherit the former name.
export function reverse_names(previous, current, active, boot_id, now, lookup) {
	let old = type(previous) == 'object' && previous.boot_id == boot_id &&
		type(previous.reverse_dns) == 'object' ? previous.reverse_dns : {};
	let cache = {}, named = {}, pending = [];
	for (let family in ['dhcp_leases', 'dhcp6_leases'])
		for (let lease in current[family] || [])
			if (type(lease.hostname) == 'string' && length(lease.hostname) &&
			    lease.hostname != '*' && lease.hostname != lease.ipaddr && lease.macaddr)
				named[uc(lease.macaddr)] = true;
	for (let lease in active) {
		if (named[lease.macaddr])
			continue;
		let key = lease.macaddr + '@' + lease.ipaddr;
		let entry = type(old[key]) == 'object' ? old[key] : {};
		cache[key] = entry;
		if ((!entry.next || entry.next <= now) && length(pending) < 32) {
			push(pending, lease.ipaddr);
			entry.next = now + 300;
		}
	}
	let answers = length(pending) ? lookup(pending) : {};
	for (let lease in active) {
		let entry = cache[lease.macaddr + '@' + lease.ipaddr];
		if (!entry)
			continue;
		let name = answers?.[lease.ipaddr];
		if (type(name) == 'string') {
			name = replace(name, /\.$/, '');
			if (length(name) <= 253 && match(name, /^[a-z0-9_][a-z0-9_.-]*$/i) &&
			    !match(name, /^[0-9.]+$/))
				entry.hostname = name;
		}
		if (entry.hostname)
			lease.hostname = entry.hostname;
	}
	return cache;
};
