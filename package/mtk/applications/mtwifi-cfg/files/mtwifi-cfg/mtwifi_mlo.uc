// SPDX-License-Identifier: GPL-2.0-or-later

function enabled(value) {
	return value === true || value == "1" || value == "true";
}

function chip_id(radio) {
	if (!radio || radio.INDEX == null || radio.mainidx == null)
		return null;
	return radio.INDEX + ":" + radio.mainidx;
}

function usable_radio(topology, radio) {
	let dev = topology[radio];
	if (!dev || !match(dev.INDEX ?? "", /^MT799[02]$/) ||
	    dev.subidx == null || !dev.main_ifname || !dev.profile_path)
		return false;
	for (let name, other in topology) {
		if (name != radio && (other.main_ifname == dev.main_ifname ||
				     other.profile_path == dev.profile_path))
			return false;
	}
	return true;
}

function networks(config) {
	let value = config.network;
	let result = [];
	for (let name in (type(value) == "array" ? value : split(value ?? "", /[[:space:]]+/))) {
		if (name != "" && index(result, name) < 0)
			push(result, name);
	}
	return join(" ", sort(result));
}

function consistent(a, b) {
	for (let key in ["ssid", "authmode", "encryptype", "pmf_req", "key",
			 "network", "isolate", "emlsr", "t2lm", "rekey"]) {
		if (a[key] !== b[key])
			return false;
	}
	return true;
}

function usable_mac(mac) {
	if (type(mac) != "string" || !match(mac, /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i))
		return false;
	return mac != "00:00:00:00:00:00" && (int("0x" + substr(mac, 0, 2), 0) & 1) == 0;
}

/* Read declared membership from UCI, then bind it to the effective netifd APs.
 * wifi-iface section order is not a substitute for netifd's active VIF order.
 */
function plan(wireless, configs, topology, chip, options) {
	let groups = {}, ids = {}, macs = {}, by_radio = {};
	let expected = {}, owners = {}, warnings = [], legacy = false;
	let reject = function(group, reason) {
		return { error: reason, group: group };
	};

	for (let name, section in wireless) {
		if (section[".type"] == "mlo_group") {
			let raw_id = "" + section.mlo_group_id;
			if (!match(raw_id, /^([1-9]|1[0-6])$/))
				return reject(name, "invalid group number");
			let id = int(raw_id);
			if (ids[id])
				return reject(name, "group number is already reserved");
			ids[id] = name;
			if (section.mlo_group_mac) {
				let mac = lc(section.mlo_group_mac);
				if (!usable_mac(mac) || macs[mac])
					return reject(name, "invalid or duplicate MLD address");
				macs[mac] = name;
			}
		}
		if (section[".type"] != "wifi-iface")
			continue;
		let radio = section.device;
		let device = wireless[radio];
		let owner = chip_id(topology[radio]);
		let name_group = section.mlo_group;
		let active_ap = section.mode == "ap" && !enabled(section.disabled) &&
				device && !enabled(device.disabled);
		if (!name_group) {
			if (active_ap && owner && enabled(section.mlo) &&
			    match(device.htmode ?? "", /^EHT/)) {
				if (owner == chip)
					return reject(name, "import the existing MLO group first");
				legacy = true;
			}
			continue;
		}
		owners[name_group] ??= {};
		owners[name_group][owner ?? "unknown"] = true;
		if (owner != chip)
			continue;
		if (!active_ap)
			return reject(name_group, "member is not an enabled AP");
		if (wireless[name_group]?.[".type"] != "mlo_group")
			return reject(name_group, "group definition is missing");
		expected[name_group] ??= {};
		if (expected[name_group][radio])
			return reject(name_group, "more than one member on a radio");
		expected[name_group][radio] = name;
	}

	for (let radio, cfg in configs) {
		for (let _, vif in cfg.interfaces) {
			let name = vif.config.mlo_group;
			if (name && !expected[name]?.[radio] && !enabled(vif.config.disabled))
				return reject(name, "effective AP profile is from another wireless configuration");
		}
	}

	for (let name, members in expected) {
		if (length(keys(owners[name])) != 1)
			return reject(name, "links must belong to the same wireless chip");
		let section = wireless[name];
		let id = int(section.mlo_group_id);
		if (id > options.limit || (id == 1 && legacy))
			return reject(name, "group number is unavailable with this driver or legacy configuration");
		if (length(keys(members)) < 2 || length(keys(members)) > 3)
			return reject(name, "group needs two or three enabled radios");

		let group = { id: id, members: {} }, first, link_ids = {};
		let hidden_true = false, hidden_false = false;
		for (let radio, member in members) {
			let cfg = configs[radio], dev = topology[radio];
			if (!cfg || !cfg.config || !dev || !match(cfg.config.htmode ?? "", /^EHT/))
				return reject(name, "member radio is missing or EHT is disabled");
			if (dev.subidx == null || link_ids[dev.subidx])
				return reject(name, "member radio has no unique link index");
			link_ids[dev.subidx] = true;

			let selected, slot = 0;
			for (let _, vif in cfg.interfaces) {
				if (vif.config.mode != "ap" || enabled(vif.config.disabled))
					continue;
				if (++slot > options.slots || !vif.mtwifi_ifname)
					return reject(name, "effective AP slot is unavailable");
				if (vif.config.mlo_group != name)
					continue;
				if (selected)
					return reject(name, "effective profile has duplicate group members");
				selected = { slot, iface: vif.mtwifi_ifname, config: vif.config };
			}
			if (!selected)
				return reject(name, "member is missing from the effective AP profile");

			let c = selected.config, desired = wireless[member];
			if (enabled(c.hidden))
				hidden_true = true;
			else
				hidden_false = true;
			let tuple = options.tuple(c.ssid, c.encryption, cfg.config.band, c.key);
			let wanted = options.tuple(desired.ssid, desired.encryption, cfg.config.band, desired.key);
			if (!tuple || !length(tuple.ssid) || length(tuple.ssid) > 32 ||
			    match(tuple.ssid, /[\r\n]/) || index(tuple.ssid, "\x00") >= 0 ||
			    (tuple.authmode != "OWE" && tuple.key == ""))
				return reject(name, "member SSID or security settings are invalid");
			if (!wanted || wanted.ssid != tuple.ssid || wanted.key != tuple.key ||
			    wanted.authmode != tuple.authmode || wanted.encryptype != tuple.encryptype ||
			    networks(c) != networks(desired))
				return reject(name, "effective AP profile is from another wireless configuration");
			tuple.network = networks(c);
			tuple.isolate = enabled(c.isolate);
			tuple.emlsr = enabled(c.mlo_emlsr);
			tuple.t2lm = enabled(c.mlo_t2lm);
			tuple.rekey = "" + (c.wpa_group_rekey ?? "0");
			if (first && !consistent(first, tuple))
				return reject(name, "members have different effective SSID, security, network or group settings");
			first = tuple;
			group.members[radio] = { slot: selected.slot, iface: selected.iface, section: member };
		}

		let radios = keys(group.members);
		if (!options.topology_ok(radios, configs))
			return reject(name, "selected radio combination is unavailable on this device");
		let mac = lc(section.mlo_group_mac || options.default_mac(radios[0], id) || "");
		if (!usable_mac(mac) || (macs[mac] && macs[mac] != name))
			return reject(name, "group needs a unique MLD address");
		group.hidden = hidden_true;
		if (hidden_true && hidden_false)
			push(warnings, sprintf("MLO group %s: members have inconsistent hidden ESSID settings; forcing HideSSID=1 across all links", name));
		macs[mac] = name;
		group.mac = mac;
		groups[name] = group;
		for (let radio in radios) {
			by_radio[radio] ??= {};
			by_radio[radio][group.members[radio].slot] = group;
		}
	}

	return { groups, by_radio, warnings };
}

return { chip_id, usable_radio, plan };
