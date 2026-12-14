'use strict';
'require view';
'require dom';
'require poll';
'require ui';
'require rpc';
'require uci';
'require form';
'require network';
'require validation';
'require firewall';
'require tools.widgets as widgets';

var callWirelessDown = rpc.declare({
	object: 'network.wireless',
	method: 'down',
	params: [ 'device' ]
});

var callWirelessUp = rpc.declare({
	object: 'network.wireless',
	method: 'up',
	params: [ 'device' ]
});

var callLuciDHCPLeases = rpc.declare({
	object: 'luci-rpc',
	method: 'getDHCPLeases',
	expect: { '': {} }
});

var callClientNeighbors = rpc.declare({
	object: 'luci.client-neighbors',
	method: 'get',
	expect: { '': {} }
});

var callMloCapabilities = rpc.declare({
	object: 'mtwifi.mlo',
	method: 'capabilities',
	expect: { '': {} }
});

var isReadonlyView = !L.hasViewPermission();

function notifyDismissible(title, body, cls) {
	var msg = ui.addNotification(title, body, cls);
	if (msg) {
		msg.querySelectorAll('.btn').forEach(function(btn) {
			btn.addEventListener('click', function() {
				msg.classList.add('fade-out');
				msg.classList.remove('fade-in');
				window.setTimeout(function() {
					if (msg.parentNode)
						msg.parentNode.removeChild(msg);
				}, 180);
			});
		});
	}
	return msg;
}

/* ASSOCIATED-HOST-HELPERS-BEGIN */
function normalizeAssociatedIPv6(address) {
	var text = String(address || '').trim().replace(/\/\d+$/, ''),
	    words = validation.parseIPv6(text);

	if (!words)
		return null;

	var first = words[0], scope;

	if ((first & 0xe000) == 0x2000 || (first & 0xfe00) == 0xfc00)
		scope = 0;
	else if ((first & 0xffc0) == 0xfe80)
		scope = 1;
	else
		return null;

	return {
		key: words.map(function(word) { return word.toString(16); }).join(':'),
		address: text,
		scope: scope
	};
}

function addAssociatedIPv6Candidates(entry, addresses) {
	L.toArray(addresses).forEach(function(address) {
		var candidate = normalizeAssociatedIPv6(address);

		if (candidate == null || entry.ipv6Seen[candidate.key])
			return;

		entry.ipv6Seen[candidate.key] = true;
		entry.ipv6.push(candidate);
	});
}

function isCompleteAssociatedNeighborSnapshot(snapshot) {
	return snapshot != null && typeof(snapshot) == 'object' &&
		snapshot.status == 'ok' && snapshot.ok === true && snapshot.stale === false &&
		snapshot.partial === false && snapshot.truncated === false &&
		snapshot.scope_changed === false && snapshot.skipped_records === 0 &&
		Number.isInteger(snapshot.age_ms) && snapshot.age_ms >= 0 && snapshot.age_ms < 15000 &&
		Array.isArray(snapshot.interfaces) && snapshot.interfaces.length > 0 &&
		snapshot.interfaces.every(function(ifname) { return typeof(ifname) == 'string' && ifname.length > 0; }) &&
		Array.isArray(snapshot.neighbors);
}

function indexAssociatedLogicalNetworks(logicalNetworks) {
	var byName = Object.create(null);

	(logicalNetworks || []).forEach(function(logicalNetwork) {
		if (!logicalNetwork || typeof(logicalNetwork.getName) != 'function')
			return;

		var name = logicalNetwork.getName(),
		    device = typeof(logicalNetwork.getL3Device) == 'function' ? logicalNetwork.getL3Device() : null;

		if (!device && typeof(logicalNetwork.getL2Device) == 'function')
			device = logicalNetwork.getL2Device();

		var ifname = device ? network.getIfnameOf(device) : null;
		if (typeof(name) == 'string' && typeof(ifname) == 'string' && ifname.length) {
			byName[name] = byName[name] || [];
			if (byName[name].indexOf(ifname) < 0)
				byName[name].push(ifname);
		}
	});

	return byName;
}

function indexAssociatedIPv6Neighbors(snapshot) {
	if (!isCompleteAssociatedNeighborSnapshot(snapshot))
		return null;

	var snapshotIfnames = Object.create(null),
	    byMAC = Object.create(null);

	snapshot.interfaces.forEach(function(ifname) { snapshotIfnames[ifname] = true; });
	snapshot.neighbors.forEach(function(entry) {
		if (!entry || entry.valid !== true || entry.family !== 6 ||
		    (entry.state != 'reachable' && entry.state != 'stale' && entry.state != 'delay' && entry.state != 'probe') ||
		    typeof(entry.ifname) != 'string' || !snapshotIfnames[entry.ifname] ||
		    typeof(entry.mac) != 'string' || !/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(entry.mac))
			return;

		var normalized = normalizeAssociatedIPv6(entry.address);
		if (!normalized)
			return;

		var mac = entry.mac.toUpperCase();
		byMAC[mac] = byMAC[mac] || [];
		byMAC[mac].push({ ifname: entry.ifname, address: normalized });
	});

	return byMAC;
}

function getConfirmedAssociatedIPv6(neighborIndex, bss, logicalNetworksByName) {
	if (!neighborIndex || !bss || !bss.network)
		return [];

	var mac = String(bss.mac || '').toUpperCase(),
	    networkNames = [],
	    deviceIfnames = Object.create(null),
	    result = { ipv6: [], ipv6Seen: Object.create(null) };

	if (!/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac))
		return [];

	if (bss.vlan != null) {
		var vlanNetwork = typeof(bss.vlan.getNetwork) == 'function' ? bss.vlan.getNetwork() : null,
		    vlanIfname = typeof(bss.vlan.getIfname) == 'function' ? bss.vlan.getIfname() : null;
		if (typeof(vlanNetwork) == 'string' && vlanNetwork.length)
			networkNames.push(vlanNetwork);
		if (typeof(vlanIfname) == 'string' && vlanIfname.length)
			deviceIfnames[vlanIfname] = true;
	}
	else {
		if (typeof(bss.network.getNetworkNames) == 'function')
			networkNames = L.toArray(bss.network.getNetworkNames());
		var wifiIfname = typeof(bss.network.getIfname) == 'function' ? bss.network.getIfname() : null;
		if (typeof(wifiIfname) == 'string' && wifiIfname.length)
			deviceIfnames[wifiIfname] = true;
	}

	for (var i = 0; i < networkNames.length; i++) {
		var ifnames = logicalNetworksByName[networkNames[i]] || [];
		for (var j = 0; j < ifnames.length; j++)
			deviceIfnames[ifnames[j]] = true;
	}

	(neighborIndex[mac] || []).forEach(function(entry) {
		if (deviceIfnames[entry.ifname])
			addAssociatedIPv6Candidates(result, [ entry.address.address ]);
	});

	return result.ipv6;
}

function preferredAssociatedIPv6(candidates, hasIPv4) {
	var globalAddrs = [], ulaAddrs = [], linkLocal = [], seen = Object.create(null);

	(candidates || []).forEach(function(candidate) {
		if (!candidate || seen[candidate.key])
			return;

		seen[candidate.key] = true;
		if (candidate.scope == 0) {
			if (candidate.address.toLowerCase().indexOf('fc') === 0 || candidate.address.toLowerCase().indexOf('fd') === 0)
				ulaAddrs.push(candidate.address);
			else
				globalAddrs.push(candidate.address);
		}
		else if (candidate.scope == 1) {
			linkLocal.push(candidate.address);
		}
	});

	var routable = globalAddrs.concat(ulaAddrs);
	if (routable.length)
		return routable;

	return hasIPv4 ? [] : linkLocal;
}

function associatedIPv6Display(neighborIndex, bss, logicalNetworksByName, cachedCandidates, hasIPv4) {
	var merged = getConfirmedAssociatedIPv6(neighborIndex, bss, logicalNetworksByName).slice(),
	    seen = Object.create(null);

	merged.forEach(function(candidate) { seen[candidate.key] = true; });
	(cachedCandidates || []).forEach(function(candidate) {
		if (!candidate || seen[candidate.key])
			return;

		seen[candidate.key] = true;
		merged.push(candidate);
	});

	return preferredAssociatedIPv6(merged, hasIPv4);
}

function renderAssociatedHost(name, ipv4, ipv6List) {
	var children = [],
	    addrs = Array.isArray(ipv6List) ? ipv6List : [];

	if (name)
		children.push(E('span', { 'class': 'assoclist-host-name', 'style': 'display:block;overflow-wrap:anywhere' }, document.createTextNode(name)));

	if (ipv4)
		children.push(E('span', { 'class': 'assoclist-host-addresses', 'style': 'display:block;overflow-wrap:anywhere' },
			document.createTextNode(String(ipv4))));

	if (addrs.length) {
		var label = addrs[0];
		if (addrs.length > 1)
			label += ' (+' + (addrs.length - 1) + ')';
		children.push(E('span', {
			'class': 'assoclist-host-addresses',
			'style': 'display:block;overflow-wrap:anywhere',
			'title': addrs.length > 1 ? addrs.join('\n') : null
		}, document.createTextNode(label)));
	}

	if (!children.length)
		children.push(E('span', { 'class': 'assoclist-host-addresses', 'style': 'display:block;overflow-wrap:anywhere' }, document.createTextNode('?')));

	return E('span', {}, children);
}
/* ASSOCIATED-HOST-HELPERS-END */

function is_mtwifi_device(device_name) {
	return (typeof(device_name) == 'string' &&
		uci.get('wireless', device_name, 'type') == 'mtwifi');
}

function is_mtwifi_radio(radio) {
	return radio && is_mtwifi_device(radio.getName());
}

const max_runtime_ap = 4;

function getMtwifiApLimitError(deviceSections, ifaceSections) {
	for (let i = 0; i < deviceSections.length; i++) {
		let dev = deviceSections[i];
		if (dev.type !== 'mtwifi' || dev.disabled === '1')
			continue;

		let activeApCount = 0;
		for (let j = 0; j < ifaceSections.length; j++) {
			let sec = ifaceSections[j];
			if (sec.device === dev['.name'] && sec.mode === 'ap' && sec.disabled !== '1')
				activeApCount++;
		}

		if (activeApCount > max_runtime_ap)
			return _('Too many enabled AP interfaces on %s (%d > %d).').format(
				dev['.name'], activeApCount, max_runtime_ap);
	}

	return null;
}

/* MLO-GROUP-HELPERS-BEGIN */
// The Vendor l1 profile identifies a radio by chip, card index and link index.
// A band label is only for display and can be shared by separate radios.
function parseMloRadioIdentity(deviceName) {
	var match = String(deviceName || '').match(/^(.+)_([0-9]+)_([0-9]+)$/);
	if (!match)
		return null;

	return {
		id: String(deviceName),
		index: match[1],
		mainidx: match[2],
		subidx: match[3],
		chip: match[1] + '_' + match[2]
	};
}

function mloBandLabel(band) {
	return ({ '2g': _('2.4 GHz'), '5g': _('5 GHz'), '6g': _('6 GHz') })[band] || band || _('Unknown band');
}

function isMloGroupTopologySupported(model, radios, maxLinks) {
	if (!Array.isArray(radios) || radios.length < 2 || radios.length > (maxLinks || 2))
		return false;

	var bands = radios.map(function(radio) { return radio.band; });
	if (bands.some(function(band) { return !band; }) || bands.some(function(band, index) { return bands.indexOf(band) != index; }))
		return false;

	var has = function(band) { return bands.indexOf(band) >= 0; };
	if (model == 'MT7992')
		return bands.length == 2 && has('2g') && has('5g');

	if (model == 'MT7990')
		return bands.length >= 2 && bands.length <= 3 && bands.every(function(band) {
			return band == '2g' || band == '5g' || band == '6g';
		});

	return false;
}

/* MLO-FIELD-GUARD-HELPERS-BEGIN */
function normalizeMloList(value) {
	if (Array.isArray(value))
		return value.map(function(item) { return String(item).trim(); }).filter(Boolean);
	if (value == null)
		return [];
	return String(value).trim().split(/\s+/).filter(Boolean);
}

function sameMloList(a, b) {
	return JSON.stringify(normalizeMloList(a)) == JSON.stringify(normalizeMloList(b));
}

function normalizeMloEncryption(value) {
	return String(value || '').replace(/\+.+$/, '');
}

function normalizeMloCipher(value) {
	var text = String(value || '');
	if (!text.match(/\+/))
		return text === '' ? 'auto' : text;
	text = text.replace(/^[^+]+\+/, '');
	if (text == 'aes')
		return 'ccmp';
	if (text == 'tkip+aes' || text == 'aes+tkip' || text == 'ccmp+tkip')
		return 'tkip+ccmp';
	return text;
}

function mloEncryptionLabel(value) {
	var enc = normalizeMloEncryption(value);
	return ({
		'sae': _('WPA3-SAE'),
		'sae-mixed': _('WPA2-PSK/WPA3-SAE Mixed Mode'),
		'owe': _('OWE')
	})[enc] || value || _('Unknown');
}

function getEffectiveUciSections(uciApi, config, type) {
	return (uciApi.sections(config, type) || []).map(function(sec) {
		var sid = sec['.name'], out = {};
		Object.keys(sec).forEach(function(key) {
			if (key.charAt(0) == '.') {
				out[key] = sec[key];
			}
			else {
				var value = uciApi.get(config, sid, key);
				if (value != null)
					out[key] = value;
			}
		});
		return out;
	});
}

function mloManagedValueMatches(field, proposed, current) {
	if (field == 'encryption')
		return normalizeMloEncryption(proposed) == normalizeMloEncryption(current);
	if (field == 'cipher')
		return normalizeMloCipher(proposed) == normalizeMloCipher(current);
	if (field == 'network')
		return sameMloList(proposed, current);
	if (field == 'hidden' || field == 'isolate' || field == 'mlo' || field == 'mlo_emlsr' || field == 'mlo_t2lm')
		return (proposed == '1' || proposed === true) == (current == '1' || current === true);
	return String(proposed == null ? '' : proposed) == String(current == null ? '' : current);
}
/* MLO-FIELD-GUARD-HELPERS-END */

function addMloManagedFieldGuard(option, field, mloGroupName) {
	var originalValidate = option.validate;
	var originalWrite = option.write;
	var originalRemove = option.remove;

	if (mloGroupName) {
		option.readonly = true;
		option.write = function() {};
		option.remove = function() {};
		var grpSec = uci.get('wireless', mloGroupName) || {},
		    grpLabel = grpSec.label ? '%s (%s)'.format(grpSec.label, mloGroupName) : mloGroupName,
		    managedHint = _('Managed by MLO group "%s" (read-only here; edit in the Explicit MLO groups section).').format(grpLabel);
		if (!option.description)
			option.description = managedHint;
		else if (typeof(option.description) == 'string' && option.description.indexOf(managedHint) < 0)
			option.description = option.description + ' ' + managedHint;
	}

	option.validate = function(sectionId, value) {
		var groupName = uci.get('wireless', sectionId, 'mlo_group');
		if (groupName && this.readonly === true)
			return true;

		if (groupName) {
			var effective = value;
			if ((field == 'hidden' || field == 'isolate' || field == 'mlo' || field == 'mlo_emlsr' || field == 'mlo_t2lm') &&
			    typeof(this.formvalue) == 'function') {
				var fv = this.formvalue(sectionId);
				if (fv != null)
					effective = fv;
			}
			var cur = uci.get('wireless', sectionId, field == 'cipher' ? 'encryption' : field);
			if (!mloManagedValueMatches(field, effective, cur))
				return _('This AP belongs to MLO group "%s". Edit shared settings in the Explicit MLO groups section.').format(groupName);
		}

		return typeof(originalValidate) == 'function'
			? originalValidate.apply(this, arguments) : true;
	};

	if (!mloGroupName && typeof(originalWrite) == 'function')
		option.write = originalWrite;
	if (!mloGroupName && typeof(originalRemove) == 'function')
		option.remove = originalRemove;
}

// The AP driver uses a global group table. Legacy APs can still own group 1.
function getReservedMloGroupIds(groups, ifaces, importingSections) {
	var used = Object.create(null), importing = Object.create(null);

	(importingSections || []).forEach(function(section) { importing[section] = true; });
	(groups || []).forEach(function(group) {
		var id = parseInt(group.mlo_group_id, 10);
		if (Number.isInteger(id) && id >= 1 && id <= 16)
			used[id] = true;
	});

	var pendingLegacy = (ifaces || []).some(function(iface) {
		return iface.mode == 'ap' && iface.mlo == '1' && !iface.mlo_group && !importing[iface['.name']];
	});
	if (pendingLegacy)
		used[1] = true;

	return used;
}

function allocateMloGroupId(groups, ifaces, importingSections) {
	var used = getReservedMloGroupIds(groups, ifaces, importingSections);
	for (var id = 1; id <= 16; id++)
		if (!used[id])
			return String(id);
	return null;
}

function mloCapabilitiesEnabled(capabilities) {
	return capabilities != null && capabilities.enabled === true &&
		Number.isInteger(+capabilities.group_limit) && +capabilities.group_limit >= 1 &&
		Number.isInteger(+capabilities.max_links) && +capabilities.max_links >= 2;
}

function getImportableLegacyMloGroups(radios, ifaces, capabilities) {
	if (!mloCapabilitiesEnabled(capabilities))
		return [];

	var maxLinks = +capabilities.max_links,
	    byChip = Object.create(null),
	    presets = [];

	(radios || []).forEach(function(radio) {
		if (!radio || !radio.chip)
			return;
		byChip[radio.chip] = byChip[radio.chip] || Object.create(null);
		byChip[radio.chip][radio.name] = radio;
	});

	Object.keys(byChip).sort().forEach(function(chip) {
		var chipRadioMap = byChip[chip],
		    activeLegacy = (ifaces || []).filter(function(iface) {
			return iface && iface.mode == 'ap' && iface.mlo == '1' &&
				!iface.mlo_group && iface.disabled != '1' &&
				chipRadioMap[iface.device];
		    }),
		    membersByRadio = Object.create(null),
		    selectedRadios = [];

		if (activeLegacy.length < 2)
			return;

		for (var i = 0; i < activeLegacy.length; i++) {
			var iface = activeLegacy[i];
			if (membersByRadio[iface.device])
				return;
			membersByRadio[iface.device] = iface['.name'];
			selectedRadios.push(chipRadioMap[iface.device]);
		}

		var model = selectedRadios[0].model || (selectedRadios[0].identity && selectedRadios[0].identity.index) || '';
		if (!isMloGroupTopologySupported(model, selectedRadios, maxLinks))
			return;

		var source = activeLegacy[0];
		presets.push({
			chip: chip,
			model: model,
			ssid: source.ssid || '',
			source: source,
			membersByRadio: membersByRadio,
			radioNames: selectedRadios.map(function(radio) { return radio.name; })
		});
	});

	return presets;
}
/* MLO-GROUP-HELPERS-END */

function count_changes(section_id) {
	var changes = ui.changes.changes, n = 0;

	if (!L.isObject(changes))
		return n;

	if (Array.isArray(changes.wireless))
		for (var i = 0; i < changes.wireless.length; i++)
			n += (changes.wireless[i][1] == section_id);

	return n;
}

function render_radio_badge(radioDev) {
	return E('span', { 'class': 'ifacebadge' }, [
		E('img', { 'src': L.resource('icons/wifi%s.svg').format(radioDev.isUp() ? '' : '_disabled') }),
		' ',
		radioDev.getName()
	]);
}

function render_signal_badge(signalPercent, signalValue, noiseValue, wrap, mode) {
	var icon, title, value;

	if (signalPercent < 0)
		icon = L.resource('icons/signal-none.svg');
	else if (signalPercent == 0)
		icon = L.resource('icons/signal-000-000.svg');
	else if (signalPercent < 25)
		icon = L.resource('icons/signal-000-025.svg');
	else if (signalPercent < 50)
		icon = L.resource('icons/signal-025-050.svg');
	else if (signalPercent < 75)
		icon = L.resource('icons/signal-050-075.svg');
	else
		icon = L.resource('icons/signal-075-100.svg');

	if (signalValue != null && signalValue != 0) {
		if (noiseValue != null && noiseValue != 0) {
			value = '%d/%d\xa0%s'.format(signalValue, noiseValue, _('dBm'));
			title = '%s: %d %s / %s: %d %s / %s %d'.format(
				_('Signal'), signalValue, _('dBm'),
				_('Noise'), noiseValue, _('dBm'),
				_('SNR'), signalValue - noiseValue);
		}
		else {
			value = '%d\xa0%s'.format(signalValue, _('dBm'));
			title = '%s: %d %s'.format(_('Signal'), signalValue, _('dBm'));
		}
	}
	else if (signalPercent > -1) {
		switch (mode) {
			case 'ap':
				title = _('No client associated');
				break;

			case 'sta':
			case 'adhoc':
			case 'mesh':
				title = _('Not associated');
				break;

			default:
				title = _('No RX signal');
		}

		if (noiseValue != null && noiseValue != 0) {
			value = '---/%d\x0a%s'.format(noiseValue, _('dBm'));
			title = '%s / %s: %d %s'.format(title, _('Noise'), noiseValue, _('dBm'));
		}
		else {
			value = '---\xa0%s'.format(_('dBm'));
		}
	}
	else {
		value = E('em', {}, E('small', {}, [ _('disabled') ]));
		title = _('Interface is disabled');
	}

	return E('div', {
		'class': wrap ? 'center' : 'ifacebadge',
		'data-signal': signalValue,
		'data-noise': noiseValue
	}, [
		E('img', { 'src': icon }),
		E('span', {}, [
			wrap ? E('br') : ' ',
			value
		])
	]);
}

function render_network_badge(radioNet) {
	var hwtype = uci.get('wireless', radioNet.getWifiDeviceName(), 'type');

	if (hwtype == 'mtwifi')
		return render_signal_badge(
			radioNet.isUp() ? 100 : -1,
			radioNet.getSignal(), radioNet.getNoise(), false, radioNet.getMode());
	else
		return render_signal_badge(
			radioNet.isUp() ? radioNet.getSignalPercent() : -1,
			radioNet.getSignal(), radioNet.getNoise(), false, radioNet.getMode());
}

function render_radio_status(radioDev, wifiNets) {
	var name = radioDev.getI18n().replace(/ Wireless Controller .+$/, ''),
	    node = E('div', [ E('big', {}, E('strong', {}, name)), E('div') ]),
	    channel, frequency, bitrate;

	for (var i = 0; i < wifiNets.length; i++) {
		channel   = channel   || wifiNets[i].getChannel();
		frequency = frequency || wifiNets[i].getFrequency();
		bitrate   = bitrate   || wifiNets[i].getBitRate();
	}

	if (radioDev.isUp())
		L.itemlist(node.lastElementChild, [
			_('Channel'), '%s (%s %s)'.format(channel || '?', frequency || '?', _('GHz')),
			_('Bitrate'), '%s %s'.format(bitrate || '?', _('Mbit/s'))
		], ' | ');
	else
		node.lastElementChild.appendChild(E('em', _('Device is not active')));

	return node;
}

function render_network_status(radioNet) {
	var sid = radioNet.getName(),
	    mode = radioNet.getActiveMode(),
	    bssid = radioNet.getActiveBSSID(),
	    channel = radioNet.getChannel(),
	    disabled = (radioNet.get('disabled') == '1' || uci.get('wireless', radioNet.getWifiDeviceName(), 'disabled') == '1'),
	    is_assoc = (bssid && bssid != '00:00:00:00:00:00' && channel && mode != 'Unknown' && !disabled),
	    is_mesh = (radioNet.getMode() == 'mesh'),
	    changecount = count_changes(sid),
	    mloGroup = uci.get('wireless', sid, 'mlo_group'),
	    legacyMlo = uci.get('wireless', sid, 'mlo'),
	    mloStatus = null,
	    status_text = null;

	if (mloGroup) {
		var mloGroupLabel = uci.get('wireless', mloGroup, 'label'),
		    mloGroupId = uci.get('wireless', mloGroup, 'mlo_group_id');
		mloStatus = mloGroupLabel
			? '%s (#%s)'.format(mloGroupLabel, mloGroupId || '?')
			: _('Group #%s').format(mloGroupId || '?');
	}
	else if (legacyMlo == '1' && radioNet.getMode() == 'ap') {
		mloStatus = _('Legacy');
	}

	if (changecount)
		status_text = E('a', {
			href: '#',
			click: L.bind(ui.changes.displayChanges, ui.changes)
		}, _('Interface has %d pending changes').format(changecount));
	else if (!is_assoc)
		status_text = E('em', disabled ? _('Wireless is disabled') : _('Wireless is not associated'));

	return L.itemlist(E('div'), [
		is_mesh ? _('Mesh ID') : _('SSID'), (is_mesh ? radioNet.getMeshID() : radioNet.getSSID()) || '?',
		_('Mode'),       mode,
		_('MLO'),        mloStatus,
		_('BSSID'),      (!changecount && is_assoc) ? bssid : null,
		_('Encryption'), (!changecount && is_assoc) ? radioNet.getActiveEncryption() || _('None') : null,
		null,            status_text
	], [ ' | ', E('br') ]);
}

function render_modal_status(node, radioNet) {
	var mode = radioNet.getActiveMode(),
	    noise = radioNet.getNoise(),
	    bssid = radioNet.getActiveBSSID(),
	    channel = radioNet.getChannel(),
	    disabled = (radioNet.get('disabled') == '1'),
	    is_assoc = (bssid && bssid != '00:00:00:00:00:00' && channel && mode != 'Unknown' && !disabled),
	    hwtype = uci.get('wireless', radioNet.getWifiDeviceName(), 'type');

	if (node == null)
		node = E('span', { 'class': 'ifacebadge large', 'data-network': radioNet.getName() }, [ E('small'), E('span') ]);

	if (hwtype == 'mtwifi') {
		noise = null;
		dom.content(node.firstElementChild, render_signal_badge(
			disabled ? -1 : 100,
			radioNet.getTXPower(), noise, true, radioNet.getMode()));
	} else {
		dom.content(node.firstElementChild, render_signal_badge(
			disabled ? -1 : radioNet.getSignalPercent(),
			radioNet.getSignal(), noise, true, radioNet.getMode()));
	}

	L.itemlist(node.lastElementChild, [
		_('Mode'),       mode,
		_('SSID'),       radioNet.getSSID() || '?',
		_('BSSID'),      is_assoc ? bssid : null,
		_('Encryption'), is_assoc ? radioNet.getActiveEncryption() || _('None') : null,
		_('Channel'),    is_assoc ? '%d (%.3f %s)'.format(radioNet.getChannel(), radioNet.getFrequency() || 0, _('GHz')) : null,
		_('Tx-Power'),   is_assoc ? '%d %s'.format(radioNet.getTXPower(), _('dBm')) : null,
		_('Signal'),     (is_assoc && (hwtype != 'mtwifi')) ? '%d %s'.format(radioNet.getSignal(), _('dBm')) : null,
		_('Noise'),      (is_assoc && noise != null) ? '%d %s'.format(noise, _('dBm')) : null,
		_('Bitrate'),    is_assoc ? '%.1f %s'.format(radioNet.getBitRate() || 0, _('Mbit/s')) : null,
		_('Country'),    is_assoc ? radioNet.getCountryCode() : null
	], [ ' | ', E('br'), E('br'), E('br'), E('br'), E('br'), ' | ', E('br'), ' | ' ]);

	if (!is_assoc)
		dom.append(node.lastElementChild, E('em', disabled ? _('Wireless is disabled') : _('Wireless is not associated')));

	return node;
}

function format_wifirate(rate) {
	let rateValue = rate?.rate;
	let mhzValue = rate?.mhz;
	let hasRate = typeof rateValue === 'number' && Number.isFinite(rateValue) && rateValue > 0;
	let hasMhz = typeof mhzValue === 'number' && Number.isFinite(mhzValue) && mhzValue > 0;
	let s = hasRate ? `${rateValue / 1000}\xa0${_('Mbit/s')}` : _('Rate unavailable');

	if (hasMhz)
		s += `, ${mhzValue}\xa0${_('MHz')}`;

	if (rate?.ht || rate?.vht) s += [
		rate?.vht && `, VHT-MCS\xa0${rate?.mcs}`,
		rate?.nss && `, VHT-NSS\xa0${rate?.nss}`,
		rate?.ht  && `, MCS\xa0${rate?.mcs}`,
		rate?.short_gi && ', ' + _('Short GI').replace(/ /g, '\xa0')
	].filter(Boolean).join('');

	if (rate?.he) s += [
		`, HE-MCS\xa0${rate?.mcs}`,
		rate?.nss && `, HE-NSS\xa0${rate?.nss}`,
		rate?.he_gi === 1 && `, HE-GI\xa01`,
		rate?.he_gi === 2 && `, HE-GI\xa02`,
		rate?.he_gi === 3 && `, HE-GI\xa0${_('Unknown')}`,
		rate?.he_dcm && `, HE-DCM\xa0${rate?.he_dcm}`
	].filter(Boolean).join('');

	if (rate?.eht) s += [
		`, EHT-MCS\xa0${rate?.mcs}`,
		rate?.nss && `, EHT-NSS\xa0${rate?.nss}`,
		rate?.eht_gi === 1 && `, EHT-GI\xa01`,
		rate?.eht_gi === 2 && `, EHT-GI\xa02`,
		rate?.eht_gi === 3 && `, EHT-GI\xa0${_('Unknown')}`,
		rate?.eht_dcm && `, EHT-DCM\xa0${rate?.eht_dcm}`
	].filter(Boolean).join('');

	return s;
}

function radio_restart(id, ev) {
	var row = document.querySelector('#cbi-wireless-wifi-device .cbi-section-table-row[data-sid="%s"]'.format(id)),
	    dsc = row ? row.querySelector('[data-name="_stat"]') : null,
	    btn = row ? row.querySelector('.cbi-section-actions button') : null;

	if (!row || !dsc || !btn)
		return;

	btn.blur();
	btn.classList.add('spinning');
	btn.disabled = true;

	dsc.setAttribute('restart', '');
	dom.content(dsc, E('em', _('Device is restarting…')));
}

function network_updown(id, map, ev) {
	var radio = uci.get('wireless', id, 'device'),
	    disabled = (uci.get('wireless', id, 'disabled') == '1') ||
	               (uci.get('wireless', radio, 'disabled') == '1');

	if (disabled) {
		let targetDevs = getEffectiveUciSections(uci, 'wireless', 'wifi-device').map(function(dev) {
			return (dev['.name'] === radio)
				? Object.assign({}, dev, { disabled: undefined })
				: dev;
		});
		let targetIfaces = getEffectiveUciSections(uci, 'wireless', 'wifi-iface').map(function(sec) {
			return (sec['.name'] === id)
				? Object.assign({}, sec, { disabled: undefined })
				: sec;
		});
		let err = getMtwifiApLimitError(targetDevs, targetIfaces);
		if (err) {
			notifyDismissible(null, E('p', err), 'error');
			return Promise.reject(new Error(err));
		}

		uci.unset('wireless', id, 'disabled');
		uci.unset('wireless', radio, 'disabled');
	}
	else {
		uci.set('wireless', id, 'disabled', '1');

		var all_networks_disabled = true,
		    wifi_ifaces = getEffectiveUciSections(uci, 'wireless', 'wifi-iface');

		for (var i = 0; i < wifi_ifaces.length; i++) {
			if (wifi_ifaces[i].device == radio && wifi_ifaces[i].disabled != '1') {
				all_networks_disabled = false;
				break;
			}
		}

		if (all_networks_disabled)
			uci.set('wireless', radio, 'disabled', '1');
	}

	return map.save()
		.then(function() { return ui.changes.init(); })
		.then(function() { ui.changes.apply(true); });
}

function next_free_sid(offset) {
	var sid = 'wifinet' + offset;

	while (uci.get('wireless', sid))
		sid = 'wifinet' + (++offset);

	return sid;
}

function add_dependency_permutations(o, deps) {
	var res = null;

	for (var key in deps) {
		if (!deps.hasOwnProperty(key) || !Array.isArray(deps[key]))
			continue;

		var list = deps[key],
		    tmp = [];

		for (var j = 0; j < list.length; j++) {
			for (var k = 0; k < (res ? res.length : 1); k++) {
				var item = (res ? Object.assign({}, res[k]) : {});
				item[key] = list[j];
				tmp.push(item);
			}
		}

		res = tmp;
	}

	for (var i = 0; i < (res ? res.length : 0); i++)
		o.depends(res[i]);
}

function add_dep_vht_feature(o) {
	o.depends({'_freq': 'VHT20', '!contains': true});
	o.depends({'_freq': 'VHT40', '!contains': true});
	o.depends({'_freq': 'VHT80', '!contains': true});
	o.depends({'_freq': 'VHT160', '!contains': true});
}

function add_dep_he_feature(o) {
	o.depends({'_freq': 'HE20', '!contains': true});
	o.depends({'_freq': 'HE40', '!contains': true});
	o.depends({'_freq': 'HE80', '!contains': true});
	o.depends({'_freq': 'HE160', '!contains': true});
}

function add_dep_be_feature(o) {
	o.depends({'_freq': 'EHT20', '!contains': true});
	o.depends({'_freq': 'EHT40', '!contains': true});
	o.depends({'_freq': 'EHT80', '!contains': true});
	o.depends({'_freq': 'EHT160', '!contains': true});
	o.depends({'_freq': 'EHT320', '!contains': true});
}

var CBIWifiFrequencyValue = form.Value.extend({
	callFrequencyList: rpc.declare({
		object: 'iwinfo',
		method: 'freqlist',
		params: [ 'device' ],
		expect: { results: [] }
	}),

	load: function(section_id) {
		return Promise.all([
			network.getWifiDevice(section_id),
			this.callFrequencyList(section_id)
		]).then(L.bind(function(data) {
			this.channels = {
				'2g': [ 'auto', 'auto', true ],
				'5g': [ 'auto', 'auto', true ],
				'6g': [ 'auto', 'auto', true ],
				'60g': []
			};

			for (var i = 0; i < data[1].length; i++) {
				var band;

				if (data[1][i].mhz >= 2412 && data[1][i].mhz <= 2484)
					band = '2g';
				else if (data[1][i].mhz >= 5160 && data[1][i].mhz <= 5885)
					band = '5g';
				else if (data[1][i].mhz >= 5925 && data[1][i].mhz <= 7125)
					band = '6g';
				else if (data[1][i].mhz >= 58320 && data[1][i].mhz <= 69120)
					band = '60g';
				else
					continue;

				this.channels[band].push(
					data[1][i].channel,
					'%d (%d Mhz)'.format(data[1][i].channel, data[1][i].mhz),
					!data[1][i].restricted
				);
			}

			var hwmodelist = L.toArray(data[0] ? data[0].getHWModes() : null)
				.reduce(function(o, v) { o[v] = true; return o }, {});

			this.modes = [
				'', 'Legacy', hwmodelist.a || hwmodelist.b || hwmodelist.g,
				'n', 'N', hwmodelist.n,
				'ac', 'AC', hwmodelist.ac,
				'ax', 'AX', hwmodelist.ax,
				'be', 'BE', hwmodelist.be
			];

			var htmodelist = L.toArray(data[0] ? data[0].getHTModes() : null)
				.reduce(function(o, v) { o[v] = true; return o }, {});

			this.htmodes = {
				'': [ '', '-', true ],
				'n': [
					'HT40', '40 MHz', htmodelist.HT40,
					'HT20', '20 MHz', htmodelist.HT20
				],
				'ac': [
					'VHT160', '160 MHz', htmodelist.VHT160,
					'VHT80', '80 MHz', htmodelist.VHT80,
					'VHT40', '40 MHz', htmodelist.VHT40,
					'VHT20', '20 MHz', htmodelist.VHT20
				],
				'ax': [
					'HE160', '160 MHz', htmodelist.HE160,
					'HE80', '80 MHz', htmodelist.HE80,
					'HE40', '40 MHz', htmodelist.HE40,
					'HE20', '20 MHz', htmodelist.HE20
				],
				'be': [
					'EHT320', '320 MHz', htmodelist.EHT320,
					'EHT160', '160 MHz', htmodelist.EHT160,
					'EHT80', '80 MHz',  htmodelist.EHT80, 
					'EHT40', '40 MHz',  htmodelist.EHT40, 
					'EHT20', '20 MHz',  htmodelist.EHT20 
				]
			};

			var isMtwifi = (uci.get('wireless', section_id, 'type') == 'mtwifi');
			var curBand = uci.get('wireless', section_id, 'band');

			this.bands = {
				'': [
					'2g', '2.4 GHz', this.channels['2g'].length > 3 || (isMtwifi && curBand == '2g'),
					'5g', '5 GHz', this.channels['5g'].length > 3 || (isMtwifi && curBand == '5g'),
					'60g', '60 GHz', this.channels['60g'].length > 0
				],
				'n': [
					'2g', '2.4 GHz', this.channels['2g'].length > 3 || (isMtwifi && curBand == '2g'),
					'5g', '5 GHz', this.channels['5g'].length > 3 || (isMtwifi && curBand == '5g')
				],
				'ac': [
					'5g', '5 GHz', true
				],
				'ax': [
					'2g', '2.4 GHz', this.channels['2g'].length > 3 || (isMtwifi && curBand == '2g'),
					'5g', '5 GHz', this.channels['5g'].length > 3 || (isMtwifi && curBand == '5g'),
					'6g', '6 GHz', this.channels['6g'].length > 3 || (isMtwifi && curBand == '6g')
				],
				'be': [
					'2g', '2.4 GHz', this.channels['2g'].length > 3 || (isMtwifi && curBand == '2g'),
					'5g', '5 GHz', this.channels['5g'].length > 3 || (isMtwifi && curBand == '5g'),
					'6g', '6 GHz', this.channels['6g'].length > 3 || (isMtwifi && curBand == '6g')
				]
			};
		}, this));
	},

	setValues: function(sel, vals) {
		if (sel.vals)
			sel.vals.selected = sel.selectedIndex;

		while (sel.options[0])
			sel.remove(0);

		for (var i = 0; vals && i < vals.length; i += 3)
			if (vals[i+2])
				sel.add(E('option', { value: vals[i+0] }, [ vals[i+1] ]));

		if (vals && !isNaN(vals.selected))
			sel.selectedIndex = vals.selected;

		sel.parentNode.style.display = (sel.options.length <= 1) ? 'none' : '';
		sel.vals = vals;
	},

	toggleWifiMode: function(elem) {
		this.toggleWifiHTMode(elem);
		this.toggleWifiBand(elem);
	},

	toggleWifiHTMode: function(elem) {
		var mode = elem.querySelector('.mode');
		var bwdt = elem.querySelector('.htmode');

		this.setValues(bwdt, this.htmodes[mode.value]);
	},

	toggleWifiBand: function(elem) {
		var mode = elem.querySelector('.mode');
		var band = elem.querySelector('.band');

		this.setValues(band, this.bands[mode.value]);
		this.toggleWifiChannel(elem);

		this.map.checkDepends();
	},

	toggleWifiChannel: function(elem) {
		var band = elem.querySelector('.band');
		var chan = elem.querySelector('.channel');

		this.setValues(chan, this.channels[band.value]);
	},

	setInitialValues: function(section_id, elem) {
		var mode = elem.querySelector('.mode'),
		    band = elem.querySelector('.band'),
		    chan = elem.querySelector('.channel'),
		    bwdt = elem.querySelector('.htmode'),
		    htval = uci.get('wireless', section_id, 'htmode'),
		    hwval = uci.get('wireless', section_id, 'hwmode'),
		    chval = uci.get('wireless', section_id, 'channel'),
		    bandval = uci.get('wireless', section_id, 'band');

		this.setValues(mode, this.modes);

		if (/EHT20|EHT40|EHT80|EHT160|EHT320/.test(htval))
			mode.value = 'be';
		else if (/HE20|HE40|HE80|HE160/.test(htval))
			mode.value = 'ax';
		else if (/VHT20|VHT40|VHT80|VHT160/.test(htval))
			mode.value = 'ac';
		else if (/HT20|HT40/.test(htval))
			mode.value = 'n';
		else
			mode.value = '';

		this.toggleWifiMode(elem);

		if (hwval != null) {
			this.useBandOption = false;

			band.value = /a/.test(hwval) ? '5g': '2g';
		}
		else {
			this.useBandOption = true;

			band.value = bandval;
		}

		this.toggleWifiBand(elem);

		bwdt.value = htval;
		chan.value = chval || (chan.options[0] ? chan.options[0].value : 'auto');

		return elem;
	},

	renderWidget: function(section_id, option_index, cfgvalue) {
		var elem = E('div');

		dom.content(elem, [
			E('label', { 'style': 'float:left; margin-right:3px' }, [
				_('Mode'), E('br'),
				E('select', {
					'class': 'mode',
					'style': 'width:auto',
					'change': L.bind(this.toggleWifiMode, this, elem),
					'disabled': (this.disabled != null) ? this.disabled : this.map.readonly
				})
			]),
			E('label', { 'style': 'float:left; margin-right:3px' }, [
				_('Band'), E('br'),
				E('select', {
					'class': 'band',
					'style': 'width:auto',
					'change': L.bind(this.toggleWifiBand, this, elem),
					'disabled': (this.disabled != null) ? this.disabled : this.map.readonly
				})
			]),
			E('label', { 'style': 'float:left; margin-right:3px' }, [
				_('Channel'), E('br'),
				E('select', {
					'class': 'channel',
					'style': 'width:auto',
					'change': L.bind(this.map.checkDepends, this.map),
					'disabled': (this.disabled != null) ? this.disabled : this.map.readonly
				})
			]),
			E('label', { 'style': 'float:left; margin-right:3px' }, [
				_('Width'), E('br'),
				E('select', {
					'class': 'htmode',
					'style': 'width:auto',
					'change': L.bind(this.map.checkDepends, this.map),
					'disabled': (this.disabled != null) ? this.disabled : this.map.readonly
				})
			]),
			E('br', { 'style': 'clear:left' })
		]);

		return this.setInitialValues(section_id, elem);
	},

	cfgvalue: function(section_id) {
		return [
		    uci.get('wireless', section_id, 'htmode'),
		    uci.get('wireless', section_id, 'hwmode') || uci.get('wireless', section_id, 'band'),
		    uci.get('wireless', section_id, 'channel')
		];
	},

	formvalue: function(section_id) {
		var node = this.map.findElement('data-field', this.cbid(section_id));

		return [
		    node.querySelector('.htmode').value,
		    node.querySelector('.band').value,
 			node.querySelector('.channel').value
		];
	},

	write: function(section_id, value) {
		if (is_mtwifi_device(section_id)) {
			if (value[0] && value[1] && value[2]) {
				uci.set('wireless', section_id, 'htmode', value[0]);
				uci.set('wireless', section_id, 'channel', value[2]);
			}
			return;
		}

		uci.set('wireless', section_id, 'htmode', value[0] || null);

		this.useBandOption ?
			uci.set('wireless', section_id, 'band', value[1]) :
			uci.set('wireless', section_id, 'hwmode', (value[1] == '2g') ? '11g' : '11a');

		uci.set('wireless', section_id, 'channel', value[2]);
	}
});

var CBIWifiTxPowerValue = form.ListValue.extend({
	callTxPowerList: rpc.declare({
		object: 'iwinfo',
		method: 'txpowerlist',
		params: [ 'device' ],
		expect: { results: [] }
	}),

	load: function(section_id) {
		return this.callTxPowerList(section_id).then(L.bind(function(pwrlist) {
			this.powerval = this.wifiNetwork ? this.wifiNetwork.getTXPower() : null;
			this.poweroff = this.wifiNetwork ? this.wifiNetwork.getTXPowerOffset() : null;

			this.value('', _('driver default'));

			for (var i = 0; i < pwrlist.length; i++)
				this.value(pwrlist[i].dbm, '%d dBm (%d mW)'.format(pwrlist[i].dbm, pwrlist[i].mw));

			return form.ListValue.prototype.load.apply(this, [section_id]);
		}, this));
	},

	renderWidget: function(section_id, option_index, cfgvalue) {
		var widget = form.ListValue.prototype.renderWidget.apply(this, [section_id, option_index, cfgvalue]);
		    widget.firstElementChild.style.width = 'auto';

		dom.append(widget, E('span', [
			' - ', _('Current power'), ': ',
			E('span', [ this.powerval != null ? '%d dBm'.format(this.powerval) : E('em', _('unknown')) ]),
			this.poweroff ? ' + %d dB offset = %s dBm'.format(this.poweroff, this.powerval != null ? this.powerval + this.poweroff : '?') : ''
		]));

		return widget;
	}
});

var CBIWifiCountryValue = form.Value.extend({
	callCountryList: rpc.declare({
		object: 'iwinfo',
		method: 'countrylist',
		params: [ 'device' ],
		expect: { results: [] }
	}),

	load: function(section_id) {
		return this.callCountryList(section_id).then(L.bind(function(countrylist) {
			if (Array.isArray(countrylist) && countrylist.length > 0) {
				this.value('', _('driver default'));

				for (var i = 0; i < countrylist.length; i++)
					this.value(countrylist[i].iso3166, '%s - %s'.format(countrylist[i].iso3166, countrylist[i].country));
			}

			return form.Value.prototype.load.apply(this, [section_id]);
		}, this));
	},

	validate: function(section_id, formvalue) {
		if (formvalue != null && formvalue != '' && !/^[A-Z0-9][A-Z0-9]$/.test(formvalue))
			return _('Use ISO/IEC 3166 alpha2 country codes.');

		return true;
	},

	renderWidget: function(section_id, option_index, cfgvalue) {
		var typeClass = (this.keylist && this.keylist.length) ? form.ListValue : form.Value;
		return typeClass.prototype.renderWidget.apply(this, [section_id, option_index, cfgvalue]);
	}
});

return view.extend({
	poll_status: function(map, data) {
		var neighborIndex = indexAssociatedIPv6Neighbors(data[5]),
		    logicalNetworksByName = indexAssociatedLogicalNetworks(data[6]);
		var rows = map.querySelectorAll('#cbi-wireless-wifi-device .cbi-section-table-row[data-sid]');

		for (var i = 0; i < rows.length; i++) {
			var section_id = rows[i].getAttribute('data-sid'),
			    radioDev = data[1].filter(function(d) { return d.getName() == section_id })[0],
			    radioNet = data[2].filter(function(n) { return n.getName() == section_id })[0],
			    badge = rows[i].querySelector('[data-name="_badge"] > div'),
			    stat = rows[i].querySelector('[data-name="_stat"]'),
			    btns = rows[i].querySelectorAll('.cbi-section-actions button'),
			    busy = btns[0].classList.contains('spinning') || btns[1].classList.contains('spinning') || btns[2].classList.contains('spinning');

			if (radioDev) {
				dom.content(badge, render_radio_badge(radioDev));
				dom.content(stat, render_radio_status(radioDev, data[2].filter(function(n) { return n.getWifiDeviceName() == radioDev.getName() })));
			}
			else {
				dom.content(badge, render_network_badge(radioNet));
				dom.content(stat, render_network_status(radioNet));
			}

			if (stat.hasAttribute('restart'))
				dom.content(stat, E('em', _('Device is restarting…')));

			btns[0].disabled = isReadonlyView || busy;
			btns[1].disabled = (isReadonlyView && radioDev) || busy;
			btns[2].disabled = isReadonlyView || busy;
		}

		var table = document.querySelector('#wifi_assoclist_table'),
		    hosts = data[0],
		    leasesData = data[4] || {},
		    neighborSnapshot = data[5],
		    logicalNetworks = data[6] || [],
		    hostMap = {},
		    trows = [];

		var mergeHostEntry = function(mac, name, ipv4, ipv6) {
			if (!mac)
				return;
			var key = String(mac).toUpperCase(),
			    cur = hostMap[key] || (hostMap[key] = { ipv6: [], ipv6Seen: Object.create(null) });
			if (!cur.name && name && name != '*')
				cur.name = name;
			if (!cur.ipv4 && ipv4)
				cur.ipv4 = ipv4;
			addAssociatedIPv6Candidates(cur, ipv6);
		};

		if (hosts && hosts.hosts) {
			Object.keys(hosts.hosts).forEach(function(mac) {
				var h = hosts.hosts[mac] || {};
				mergeHostEntry(
					mac,
					hosts.getHostnameByMACAddr(mac),
					hosts.getIPAddrByMACAddr(mac),
					[].concat(L.toArray(h.ip6addrs || h.ipv6), L.toArray(hosts.getIP6AddrByMACAddr(mac)))
				);
			});
		}

		(Array.isArray(leasesData.dhcp_leases) ? leasesData.dhcp_leases : []).forEach(function(lease) {
			if (lease)
				mergeHostEntry(lease.macaddr, lease.hostname, lease.ipaddr, null);
		});

		(Array.isArray(leasesData.dhcp6_leases) ? leasesData.dhcp6_leases : []).forEach(function(lease) {
			if (lease)
				mergeHostEntry(lease.macaddr, lease.hostname, null, lease.ip6addrs || lease.ip6addr);
		});

		for (var i = 0; i < data[3].length; i++) {
			var bss = data[3][i],
			    macKey = String(bss.mac || '').toUpperCase(),
			    entry = hostMap[macKey] || { ipv6: [] },
			    name = (hosts ? hosts.getHostnameByMACAddr(bss.mac) : null) || entry.name || null,
			    ipv4 = (hosts ? hosts.getIPAddrByMACAddr(bss.mac) : null) || entry.ipv4 || null,
			    ipv6 = associatedIPv6Display(neighborIndex, bss, logicalNetworksByName, entry.ipv6, Boolean(ipv4));

			if (name == '*')
				name = null;

			var hint = '-';
			if (bss.network.getMode() == 'ap')
				hint = renderAssociatedHost(name, ipv4, ipv6);

			var timestr = '-';
			if (bss.connected_time > 0)
				timestr = '%t'.format(bss.connected_time)

			var row = [
				E('span', {
					'class': 'ifacebadge',
					'data-ifname': bss.network.getIfname(),
					'data-ssid': bss.network.getSSID()
				}, [
					E('img', {
						'src': L.resource('icons/wifi%s.svg').format(bss.network.isUp() ? '' : '_disabled'),
						'title': bss.radio.getI18n()
					}),
					E('span', [
						' %s '.format(bss.network.getShortName()),
						E('small', '(%s)'.format(bss.network.getIfname()))
					])
				]),
				bss.mac,
				hint,
				render_signal_badge(Math.min((bss.signal + 110) / 70 * 100, 100), bss.signal, bss.noise),
				E('span', {}, [
					E('span', format_wifirate(bss.rx)),
					E('br'),
					E('span', format_wifirate(bss.tx))
				]),
				timestr
			];

			if (bss.network.isClientDisconnectSupported()) {
				if (table.firstElementChild.childNodes.length < 6)
					table.firstElementChild.appendChild(E('th', { 'class': 'th cbi-section-actions'}));

				row.push(E('button', {
					'class': 'cbi-button cbi-button-remove',
					'click': L.bind(function(net, mac, ev) {
						dom.parent(ev.currentTarget, '.tr').style.opacity = 0.5;
						ev.currentTarget.classList.add('spinning');
						ev.currentTarget.disabled = true;
						ev.currentTarget.blur();

						net.disconnectClient(mac, true, 5, 60000);
					}, this, bss.network, bss.mac),
					'disabled': isReadonlyView || null
				}, [ _('Disconnect') ]));
			}
			else {
				row.push('-');
			}

			trows.push(row);
		}

		cbi_update_table(table, trows, E('em', _('No information available')));

		var stat = document.querySelector('.cbi-modal [data-name="_wifistat_modal"] .ifacebadge.large');

		if (stat)
			render_modal_status(stat, data[2].filter(function(n) { return n.getName() == stat.getAttribute('data-network') })[0]);

		return network.flushCache();
	},

	load: function() {
		return Promise.all([
			uci.changes(),
			uci.load('wireless'),
			L.resolveDefault(callMloCapabilities(), null)
		]).then(L.bind(function(results) {
			this.mloCapabilities = results[2];
			return results.slice(0, 2);
		}, this));
	},

	checkAnonymousSections: function() {
		var wifiIfaces = uci.sections('wireless', 'wifi-iface');

		for (var i = 0; i < wifiIfaces.length; i++)
			if (wifiIfaces[i]['.anonymous'])
				return true;

		return false;
	},

	callUciRename: rpc.declare({
		object: 'uci',
		method: 'rename',
		params: [ 'config', 'section', 'name' ],
		reject: true
	}),

	render: function() {
		if (this.checkAnonymousSections())
			return this.renderMigration();
		else
			return this.renderOverview();
	},

	handleMigration: function(ev) {
		var wifiIfaces = uci.sections('wireless', 'wifi-iface'),
		    id_offset = 0,
		    tasks = [];

		for (var i = 0; i < wifiIfaces.length; i++) {
			if (!wifiIfaces[i]['.anonymous'])
				continue;

			var new_name = next_free_sid(id_offset);

			tasks.push(this.callUciRename('wireless', wifiIfaces[i]['.name'], new_name));
			id_offset = +new_name.substring(7) + 1;
		}

		return Promise.all(tasks)
			.then(function() { return ui.changes.init(); })
			.then(function() { ui.changes.apply(true); })
			.catch(function(err) {
				ui.showModal(_('Wireless configuration migration'), [
					E('p', err.message || String(err)),
					E('div', { 'class': 'right' },
						E('button', {
							'class': 'btn cbi-button-action important',
							'click': function() { window.location.reload(); }
						}, _('Reload page')))
				]);
			});
	},

	renderMigration: function() {
		ui.showModal(_('Wireless configuration migration'), [
			E('p', _('The existing wireless configuration needs to be changed for LuCI to function properly.')),
			E('p', _('Upon pressing "Continue", anonymous "wifi-iface" sections will be assigned with a name in the form <em>wifinet#</em> and the network will be restarted to apply the updated configuration.')),
			E('div', { 'class': 'right' },
				E('button', {
					'class': 'btn cbi-button-action important',
					'click': ui.createHandlerFn(this, 'handleMigration')
				}, _('Continue')))
		]);
	},

	renderOverview: function() {
		var m, s, mloSection, o, self = this;

		m = new form.Map('wireless');
		m.chain('network');
		m.chain('firewall');

		function getMloEffectiveMap(type) {
			var list = getEffectiveUciSections(uci, 'wireless', type),
			    byName = Object.create(null);
			list.forEach(function(item) { byName[item['.name']] = item; });
			return byName;
		}

		function getMloInventory() {
			var ifaceSections = getEffectiveUciSections(uci, 'wireless', 'wifi-iface'),
			    devices = getEffectiveUciSections(uci, 'wireless', 'wifi-device'),
			    radios = [], byName = Object.create(null),
			    advertisedRadios = self.mloCapabilities && Array.isArray(self.mloCapabilities.radios)
				? self.mloCapabilities.radios : null;

			for (var i = 0; i < devices.length; i++) {
				var dev = devices[i], identity = parseMloRadioIdentity(dev['.name']);
				if (dev.type != 'mtwifi' || !identity ||
					(advertisedRadios && advertisedRadios.indexOf(dev['.name']) < 0))
					continue;

				var band = dev.band || (identity.subidx == '1' ? '2g' : identity.subidx == '3' ? '6g' : '5g'),
				    radio = {
					name: dev['.name'], identity: identity, model: identity.index,
					chip: identity.chip, band: band, channel: dev.channel || '',
					phy: dev.phy || '', device: dev, aps: []
				    };

				byName[radio.name] = radio;
				radios.push(radio);
			}

			for (var j = 0; j < ifaceSections.length; j++) {
				var iface = ifaceSections[j];
				if (byName[iface.device] && iface.mode == 'ap')
					byName[iface.device].aps.push(iface);
			}

			radios.sort(function(a, b) {
				return L.naturalCompare(a.chip, b.chip) ||
					L.naturalCompare(a.band, b.band) || L.naturalCompare(a.name, b.name);
			});

			return { radios: radios, byName: byName };
		}

		function mloRadioTitle(radio) {
			if (!radio)
				return _('Unknown radio');

			var title = '%s — %s'.format(mloBandLabel(radio.band), radio.name);
			if (radio.channel)
				title += ' · %s %s'.format(_('channel'), radio.channel);
			if (radio.phy)
				title += ' · %s'.format(radio.phy);
			return title;
		}

		function mloIfaceTitle(iface, radio) {
			var title = '%s — %s'.format(iface['.name'], iface.ssid || _('unnamed network'));
			if (iface.encryption)
				title += ' (%s)'.format(iface.encryption);
			if (iface.mlo == '1' && !iface.mlo_group)
				title = _('Legacy MLO AP: %s').format(title);
			return title;
		}

		function getMloLegacyPeers(iface, inventory) {
			var radio = inventory.byName[iface.device];
			if (!radio)
				return [];

			return getEffectiveUciSections(uci, 'wireless', 'wifi-iface').filter(function(peer) {
				return peer['.name'] != iface['.name'] && peer.mode == 'ap' && peer.mlo == '1' &&
					!peer.mlo_group && inventory.byName[peer.device] &&
					inventory.byName[peer.device].chip == radio.chip &&
					peer.ssid == iface.ssid &&
					normalizeMloEncryption(peer.encryption) == normalizeMloEncryption(iface.encryption) &&
					peer.key == iface.key;
			}).map(function(peer) { return mloRadioTitle(inventory.byName[peer.device]); });
		}

		function getMloGroupRefs(groupName) {
			return getEffectiveUciSections(uci, 'wireless', 'wifi-iface').filter(function(iface) {
				return iface.mlo_group == groupName;
			});
		}

		function showMloMessage(title, message) {
			return ui.showModal(title, [
				E('p', message),
				E('div', { 'class': 'right' }, E('button', {
					'type': 'button',
					'class': 'btn',
					'click': ui.hideModal
				}, _('Close')))
			], 'cbi-modal');
		}

		function stageMloChange(change, silent) {
			// Parse the existing wireless form before editing group members.
			// Map.save() persists the draft to the UCI session. The normal
			// Save & Apply action remains responsible for reloading wireless.
			return origSave.call(m, function() {
				change();
				let error = validateStagedApCounts() || validateStagedMloGroups();
				if (error)
					throw new Error(error);
			}, silent).catch(function(err) {
				if (typeof(uci) != 'undefined' && typeof(uci.unload) == 'function' && typeof(uci.load) == 'function') {
					uci.unload('wireless');
					return Promise.resolve(uci.load('wireless')).then(
						function() { return Promise.reject(err); },
						function() { return Promise.reject(err); });
				}
				return Promise.reject(err);
			}).then(function() {
				ui.hideModal();
				return Promise.resolve(refreshMloPanel()).then(function() {
					return ui.changes.init();
				});
			});
		}

		function refreshMloPanel() {
			if (!mloSection || typeof(mloSection.render) != 'function' || typeof(document) == 'undefined')
				return Promise.resolve();

			var container = document.getElementById('cbi-wireless-mlo_group');
			if (!container || !container.parentNode)
				return Promise.resolve();

			return Promise.resolve(mloSection.render()).then(function(sectionNode) {
				if (container.parentNode && sectionNode)
					container.parentNode.replaceChild(sectionNode, container);
			});
		}

		function mloGroupCanUseChip(radios, capabilities) {
			if (radios.length < 2)
				return false;
			var model = radios[0].model,
			    bands = radios.map(function(radio) { return radio.band; }).filter(function(band, index, list) {
				return list.indexOf(band) == index;
			});
			if (model == 'MT7992')
				return bands.length >= 2 && bands.indexOf('2g') >= 0 && bands.indexOf('5g') >= 0;
			if (model == 'MT7990')
				return bands.length >= 2 && bands.every(function(band) {
					return band == '2g' || band == '5g' || band == '6g';
				});
			return false;
		}

		function dissolveMloGroup(groupName) {
			var members = getMloGroupRefs(groupName),
			    radioNames = Object.create(null);
			members.forEach(function(iface) { radioNames[iface.device] = true; });
			return ui.showModal(_('Dissolve MLO group'), [
				E('p', _('Dissolving this group keeps its AP interfaces and shared settings, and removes their group membership.')),
				E('div', { 'class': 'right' }, [
					E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
					' ',
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button-negative',
						'click': ui.createHandlerFn(self, function() {
							return stageMloChange(function() {
								members.forEach(function(iface) {
									uci.unset('wireless', iface['.name'], 'mlo_group');
									uci.unset('wireless', iface['.name'], 'mlo');
									uci.unset('wireless', iface['.name'], 'mlo_emlsr');
									uci.unset('wireless', iface['.name'], 'mlo_t2lm');
								});
								uci.remove('wireless', groupName);
								// Keep profile ownership for cleanup of the last group.
								Object.keys(radioNames).forEach(function(radioName) {
									uci.set('wireless', radioName, 'mlo_managed', '1');
								});
							});
						})
					}, _('Dissolve group'))
				])
			], 'cbi-modal');
		}

		function openMloGroupEditor(groupName, preset) {
			var capabilities = self.mloCapabilities;
			if (!mloCapabilitiesEnabled(capabilities))
				return showMloMessage(_('MLO groups unavailable'), _('The read-only backend capability check did not advertise explicit MLO groups.'));

			var inventory = getMloInventory(),
			    groups = getEffectiveUciSections(uci, 'wireless', 'mlo_group'),
			    allIfaces = getEffectiveUciSections(uci, 'wireless', 'wifi-iface'),
			    effectiveIfaceMap = getMloEffectiveMap('wifi-iface'),
			    group = groupName ? groups.filter(function(item) { return item['.name'] == groupName; })[0] : null;
			if (groupName && !group)
				return showMloMessage(_('MLO group unavailable'), _('The selected group no longer exists. Reload wireless settings and try again.'));
			if (!group && groups.length >= +capabilities.group_limit)
				return showMloMessage(_('MLO group limit reached'), _('The backend currently allows up to %d explicit MLO group(s).').format(+capabilities.group_limit));

			var existingMembers = group ? getMloGroupRefs(groupName) : [],
			    fixedChip = existingMembers.length && inventory.byName[existingMembers[0].device] ? inventory.byName[existingMembers[0].device].chip : null,
			    chipRadios = Object.create(null);
			inventory.radios.forEach(function(radio) {
				chipRadios[radio.chip] = chipRadios[radio.chip] || [];
				chipRadios[radio.chip].push(radio);
			});

			var availableChips = Object.keys(chipRadios).filter(function(chip) {
				return mloGroupCanUseChip(chipRadios[chip], capabilities);
			});
			if (fixedChip && availableChips.indexOf(fixedChip) < 0)
				availableChips.push(fixedChip);
			availableChips.sort(L.naturalCompare);
			if (!fixedChip && !availableChips.length)
				return showMloMessage(_('No supported MLO topology'), _('This device does not expose a currently verified MT7992 2.4+5 GHz or MT7990 same-chip topology.'));

			var source = group ? existingMembers[0] : (preset ? preset.source : null),
			    hiddenSourceList = group ? existingMembers : (preset && preset.membersByRadio
				? Object.keys(preset.membersByRadio).map(function(rName) {
					return effectiveIfaceMap[preset.membersByRadio[rName]];
				}).filter(Boolean)
				: (source ? [ source ] : [])),
			    initialHidden = hiddenSourceList.some(function(item) { return item && item.hidden == '1'; }),
			    initialChip = fixedChip || (preset && preset.chip) || availableChips[0] || '',
			    initialEnc = normalizeMloEncryption(source && source.encryption ? source.encryption : 'sae'),
			    chipsToRender = fixedChip ? [ fixedChip ] : availableChips,
			    multiChipSelect = !fixedChip && availableChips.length > 1;
			if (initialEnc != 'sae' && initialEnc != 'sae-mixed' && initialEnc != 'owe')
				initialEnc = 'sae';

			var editorData = {
				group: {
					chip: initialChip,
					label: group ? (group.label || '') : '',
					ssid: source ? (source.ssid || '') : '',
					hidden: initialHidden ? '1' : '0',
					encryption: initialEnc,
					wpa_group_rekey: source && source.wpa_group_rekey != null ? String(source.wpa_group_rekey) : '',
					key: (source && initialEnc != 'owe') ? (source.key || '') : '',
					network: source ? normalizeMloList(source.network) : [ 'lan' ],
					isolate: (source && source.isolate == '1') ? '1' : '0',
					mlo_emlsr: (source && source.mlo_emlsr == '1') ? '1' : '0',
					mlo_t2lm: (source && source.mlo_t2lm == '1') ? '1' : '0'
				}
			};

			chipsToRender.forEach(function(chip) {
				(chipRadios[chip] || []).forEach(function(radio) {
					var ownMember = existingMembers.filter(function(iface) { return iface.device == radio.name; })[0];
					if (ownMember)
						editorData.group['radio_' + radio.name] = ownMember['.name'];
					else if (preset && preset.membersByRadio && preset.membersByRadio[radio.name])
						editorData.group['radio_' + radio.name] = preset.membersByRadio[radio.name];
					else
						editorData.group['radio_' + radio.name] = '';
				});
			});

			var m2 = new form.JSONMap(editorData, null),
			    s2 = m2.section(form.NamedSection, 'group', 'group'),
			    radioOpts = Object.create(null),
			    errorBox = E('div', { 'class': 'cbi-section-error', 'style': 'display:none' });

			s2.anonymous = true;
			s2.addremove = false;
			s2.hidetitle = true;
			s2.tab('general', _('General Setup'));
			s2.tab('encryption', _('Wireless Security'));
			s2.tab('advanced', _('Advanced Settings'));

			function clearError() {
				dom.content(errorBox, '');
				errorBox.style.display = 'none';
			}

			function showError(message) {
				if (!message) {
					clearError();
					return;
				}
				dom.content(errorBox, E('ul', E('li', message)));
				errorBox.style.display = '';
			}

			function getSortedChipRadios(chip) {
				return (chip ? (chipRadios[chip] || []).slice() : []).sort(function(a, b) {
					return L.naturalCompare(a.band, b.band) || L.naturalCompare(a.name, b.name);
				});
			}

			function applySharedFromIface(ifaceName) {
				var picked = getMloEffectiveMap('wifi-iface')[ifaceName];
				if (!picked)
					return;

				Object.keys(radioOpts).forEach(function(radioName) {
					var rOpt = radioOpts[radioName];
					if (rOpt && rOpt.isActive('group'))
						editorData.group['radio_' + radioName] = rOpt.formvalue('group') || '';
				});
				if (multiChipSelect) {
					var chipOptCur = s2.getOption('chip');
					if (chipOptCur)
						editorData.group.chip = chipOptCur.formvalue('group') || editorData.group.chip;
				}
				var labelOptCur = s2.getOption('label');
				if (labelOptCur)
					editorData.group.label = labelOptCur.formvalue('group') || '';

				var enc = normalizeMloEncryption(picked.encryption || 'sae');
				if (enc != 'sae' && enc != 'sae-mixed' && enc != 'owe')
					enc = 'sae';

				editorData.group.ssid = picked.ssid || '';
				editorData.group.hidden = picked.hidden == '1' ? '1' : '0';
				editorData.group.encryption = enc;
				editorData.group.wpa_group_rekey = picked.wpa_group_rekey != null ? String(picked.wpa_group_rekey) : '';
				editorData.group.key = enc == 'owe' ? '' : (picked.key || '');
				editorData.group.network = normalizeMloList(picked.network);
				editorData.group.isolate = picked.isolate == '1' ? '1' : '0';
				editorData.group.mlo_emlsr = picked.mlo_emlsr == '1' ? '1' : '0';
				editorData.group.mlo_t2lm = picked.mlo_t2lm == '1' ? '1' : '0';

				return m2.reset().then(function() {
					clearError();
				});
			}

			if (multiChipSelect) {
				o = s2.taboption('general', form.ListValue, 'chip', _('Physical chip'),
					_('All member radios must belong to the same physical chip.'));
				o.rmempty = false;
				availableChips.forEach(function(chip) {
					o.value(chip, '%s (%s)'.format(chip, chipRadios[chip][0].model));
				});
			}
			else {
				o = s2.taboption('general', form.DummyValue, 'chip', _('Physical chip'),
					_('All member radios must belong to the same physical chip.'));
				o.cfgvalue = function() {
					var model = chipRadios[initialChip] && chipRadios[initialChip][0] ? chipRadios[initialChip][0].model : '';
					return model ? '%s (%s)'.format(initialChip, model) : initialChip;
				};
				o.write = function() {};
				o.remove = function() {};
			}

			chipsToRender.forEach(function(chip) {
				getSortedChipRadios(chip).forEach(function(radio) {
					var rOpt = s2.taboption('general', form.ListValue, 'radio_' + radio.name, mloRadioTitle(radio));
					rOpt.optional = true;
					rOpt.rmempty = true;
					rOpt.value('', _('Not part of this group'));
					rOpt.value('__new__', _('Create a new AP on this radio'));
					for (var j = 0; j < radio.aps.length; j++) {
						var iface = radio.aps[j];
						if (iface.mlo_group && iface.mlo_group != groupName)
							continue;
						var peers = iface.mlo == '1' && !iface.mlo_group ? getMloLegacyPeers(iface, inventory) : [],
						    choiceLabel = mloIfaceTitle(iface, radio);
						if (peers.length)
							choiceLabel += _(' · exact peers: %s').format(peers.join(', '));
						rOpt.value(iface['.name'], choiceLabel);
					}
					if (multiChipSelect)
						rOpt.depends('chip', chip);
					rOpt.onchange = function(ev, section_id, value) {
						if (!group && !preset && value && value != '__new__') {
							var ssidOpt = s2.getOption('ssid'),
							    currentSsid = ssidOpt ? ssidOpt.formvalue('group') : '';
							if (!currentSsid)
								return applySharedFromIface(value);
						}
					};
					radioOpts[radio.name] = rOpt;
				});
			});

			o = s2.taboption('general', form.Button, '_copy_shared', _('Shared settings'),
				_('Select one AP per radio, or create a new AP on that radio.'));
			o.inputtitle = _('Copy shared settings from selected AP');
			o.inputstyle = 'neutral';
			o.write = function() {};
			o.remove = function() {};
			o.onclick = function() {
				var chipOptCur = multiChipSelect ? s2.getOption('chip') : null,
				    activeChip = chipOptCur ? (chipOptCur.formvalue('group') || initialChip) : initialChip,
				    radios = getSortedChipRadios(activeChip),
				    pickedSection = null;
				for (var i = 0; i < radios.length; i++) {
					var rOpt = radioOpts[radios[i].name],
					    val = rOpt ? rOpt.formvalue('group') : '';
					if (val && val != '__new__') {
						pickedSection = val;
						break;
					}
				}
				if (!pickedSection) {
					showError(_('Select an existing AP member first to copy its shared settings.'));
					return;
				}
				return applySharedFromIface(pickedSection);
			};

			o = s2.taboption('general', form.Value, 'label', _('Group label (optional)'));
			o.optional = true;
			o.rmempty = true;

			o = s2.taboption('general', form.Value, 'ssid', _('Shared SSID'));
			o.rmempty = false;
			o.datatype = 'maxlength(32)';
			o.validate = function(section_id, value) {
				if (!value || value.length < 1 || unescape(encodeURIComponent(value)).length > 32)
					return _('Enter an SSID between 1 and 32 bytes.');
				return true;
			};

			o = s2.taboption('general', form.Flag, 'hidden', _('Hide <abbr title="Extended Service Set Identifier">ESSID</abbr>'),
				_('Where the ESSID is hidden, clients may fail to roam and airtime efficiency may be significantly reduced. Applied uniformly to all member APs in this MLO group.'));
			o.default = o.disabled;
			o.rmempty = false;

			o = s2.taboption('general', widgets.NetworkSelect, 'network', _('Shared network(s)'),
				_('Select one or more logical networks.'));
			o.multiple = true;
			o.novirtual = true;
			o.nocreate = true;
			o.noaliases = true;
			o.rmempty = false;
			o.optional = false;
			o.default = 'lan';

			o = s2.taboption('encryption', form.ListValue, 'encryption', _('Shared encryption'));
			o.rmempty = false;
			o.value('sae', _('WPA3-SAE'));
			o.value('sae-mixed', _('WPA2-PSK/WPA3-SAE Mixed Mode'));
			o.value('owe', _('OWE'));

			o = s2.taboption('encryption', form.Value, 'key', _('Shared key'),
				_('Required for WPA3-SAE and WPA2/WPA3 mixed mode; not used by OWE.'));
			o.password = true;
			o.rmempty = false;
			o.datatype = 'wpakey';
			o.depends('encryption', 'sae');
			o.depends('encryption', 'sae-mixed');
			o.validate = function(section_id, value) {
				if (!(/^(?:[ -~]{8,63}|[0-9a-fA-F]{64})$/.test(value || '')))
					return _('Use an 8–63 character passphrase or a 64 digit hexadecimal key.');
				return true;
			};

			o = s2.taboption('encryption', form.ListValue, 'wpa_group_rekey', _('Shared GTK rekey interval'),
				_('All member APs use the same interval. Auto lets the driver disable GTK rekeying for MLO.'));
			o.optional = true;
			o.rmempty = true;
			o.value('', _('Auto (disabled for MLO)'));
			o.value('0', _('Disable'));
			o.value('1800', '1800');
			o.value('3600', '3600');
			o.value('86400', '86400');
			if (editorData.group.wpa_group_rekey &&
				[ '0', '1800', '3600', '86400' ].indexOf(editorData.group.wpa_group_rekey) < 0)
				o.value(editorData.group.wpa_group_rekey, editorData.group.wpa_group_rekey);

			o = s2.taboption('advanced', form.Flag, 'isolate', _('Isolate Clients'),
				_('Prevents client-to-client communication. Applied uniformly to all member APs in this MLO group.'));
			o.default = o.disabled;
			o.rmempty = false;

			o = s2.taboption('advanced', form.Flag, 'mlo_emlsr', _('MLO EMLSR'),
				_('Enable Enhanced Multi-Link Single-Radio mode (with EML OMN). Disabled by default for best STR MLO compatibility with iPhone and mobile clients.'));
			o.default = o.disabled;
			o.rmempty = false;

			o = s2.taboption('advanced', form.Flag, 'mlo_t2lm', _('MLO TID-to-Link Mapping (T2LM)'),
				_('Allow clients to negotiate dynamic TID-to-Link Mapping. Disabled by default to prevent clients from locking traffic onto 2.4 GHz.'));
			o.default = o.disabled;
			o.rmempty = false;

			function saveMloGroup(ev) {
				if (ev && ev.currentTarget)
					ev.currentTarget.blur();
				clearError();

				return m2.parse().then(function() {
					var values = m2.data.get('json', 'group') || editorData.group,
					    chip = fixedChip || (availableChips.length == 1 ? availableChips[0] : (values.chip || '')),
					    activeRadios = getSortedChipRadios(chip),
					    selected = [];

					activeRadios.forEach(function(radio) {
						var val = values['radio_' + radio.name];
						if (val)
							selected.push({ radio: radio, section: val });
					});

					var selectedRadios = selected.map(function(item) { return item.radio; }),
					    selectedSections = selected.filter(function(item) { return item.section != '__new__'; }).map(function(item) { return item.section; }),
					    model = chipRadios[chip] && chipRadios[chip][0] ? chipRadios[chip][0].model : '',
					    selectedMap = Object.create(null),
					    activeLegacyOnChip = allIfaces.filter(function(iface) {
							return iface.mode == 'ap' && iface.mlo == '1' && !iface.mlo_group && iface.disabled != '1' &&
								inventory.byName[iface.device] && inventory.byName[iface.device].chip == chip;
						}),
					    activeCountAdds = Object.create(null),
					    networkValues = normalizeMloList(values.network),
					    encryption = normalizeMloEncryption(values.encryption || 'sae'),
					    ssid = values.ssid || '',
					    key = values.key || '',
					    rekey = values.wpa_group_rekey != null ? String(values.wpa_group_rekey) : '',
					    label = values.label != null ? String(values.label).trim() : '',
					    hiddenVal = values.hidden == '1' ? '1' : '0',
					    isolateVal = values.isolate == '1' ? '1' : '0',
					    emlsrVal = values.mlo_emlsr == '1' ? '1' : '0',
					    t2lmVal = values.mlo_t2lm == '1' ? '1' : '0',
					    problem = null;

					for (var i = 0; i < selected.length; i++) {
						selectedMap[selected[i].section] = true;
						if (selected[i].section == '__new__')
							activeCountAdds[selected[i].radio.name] = (activeCountAdds[selected[i].radio.name] || 0) + 1;
					}

					if (!chip)
						problem = _('Select a physical chip.');
					else if (selected.length < 2)
						problem = _('Select at least two radios for one MLO group.');
					else if (selectedRadios.some(function(radio) { return !radio || radio.chip != chip; }))
						problem = _('All member radios must belong to the same physical chip.');
					else if (selectedRadios.some(function(radio) {
						return radio.device.disabled == '1' || !/^EHT/.test(radio.device.htmode || '');
					}))
						problem = _('Enable EHT on all selected MLO radios.');
					else if (!isMloGroupTopologySupported(model, selectedRadios, +capabilities.max_links))
						problem = _('This same-chip radio combination is not advertised for this hardware. Same-band links require explicit backend SKU support.');
					else if (activeLegacyOnChip.some(function(iface) { return !selectedMap[iface['.name']]; }))
						problem = _('Import the active legacy MLO APs on this chip before creating or editing another group. Select each active legacy AP on its radio.');
					else if (ssid.length < 1 || unescape(encodeURIComponent(ssid)).length > 32)
						problem = _('Enter an SSID between 1 and 32 bytes.');
					else if (networkValues.length < 1)
						problem = _('Select at least one network.');
					else if (encryption != 'sae' && encryption != 'sae-mixed' && encryption != 'owe')
						problem = _('MLO groups support WPA3-SAE, WPA2/WPA3 mixed mode, or OWE.');
					else if (selectedRadios.some(function(radio) { return radio.band == '6g'; }) && encryption != 'sae' && encryption != 'owe')
						problem = _('6 GHz MLO links support WPA3-SAE or OWE.');
					else if ((encryption == 'sae' || encryption == 'sae-mixed') && !(/^(?:[ -~]{8,63}|[0-9a-fA-F]{64})$/.test(key)))
						problem = _('Use an 8–63 character passphrase or a 64 digit hexadecimal key.');

					if (!problem) {
						for (var j = 0; j < selected.length; j++) {
							var item = selected[j], iface = item.section == '__new__' ? null : effectiveIfaceMap[item.section];
							if (iface && (iface.mode != 'ap' || iface.disabled == '1')) {
								problem = _('Only enabled AP interfaces can join an MLO group.');
								break;
							}
							if (iface && iface.mlo_group && iface.mlo_group != groupName) {
								problem = _('An AP interface can belong to only one MLO group.');
								break;
							}
						}
					}

					if (!problem) {
						for (var j = 0; j < selectedRadios.length; j++) {
							var radio = selectedRadios[j], active = radio.aps.filter(function(iface) { return iface.disabled != '1'; }).length;
							if (active + (activeCountAdds[radio.name] || 0) > max_runtime_ap) {
								problem = _('Too many enabled AP interfaces on %s (%d > %d).').format(radio.name, active + (activeCountAdds[radio.name] || 0), max_runtime_ap);
								break;
							}
						}
					}

					var importing = selectedSections.filter(function(section) {
						var eff = effectiveIfaceMap[section];
						return eff && eff.mlo == '1' && !eff.mlo_group;
					});
					var groupId = group ? String(group.mlo_group_id || '') : allocateMloGroupId(groups, allIfaces, importing);
					if (!problem && (!groupId || !/^(?:[1-9]|1[0-6])$/.test(groupId)))
						problem = _('No global MLO group ID remains (valid IDs are 1–16).');
					if (!problem && Number(groupId) > +capabilities.group_limit)
						problem = _('MLO group ID %s exceeds the backend-advertised maximum ID %d. Import legacy group ID 1 first or use another supported group ID.').format(groupId, +capabilities.group_limit);

					if (problem)
						return Promise.reject(new Error(problem));

					return stageMloChange(function() {
						var targetGroupName = groupName;
						if (!targetGroupName) {
							targetGroupName = 'mlo_group_' + groupId;
							var suffix = 1;
							while (uci.get('wireless', targetGroupName))
								targetGroupName = 'mlo_group_' + groupId + '_' + (++suffix);
							uci.add('wireless', 'mlo_group', targetGroupName);
						}

						var oldMembers = getMloGroupRefs(targetGroupName), managedRadios = Object.create(null);
						oldMembers.forEach(function(iface) { managedRadios[iface.device] = true; });
						uci.set('wireless', targetGroupName, 'mlo_group_id', groupId);
						if (label)
							uci.set('wireless', targetGroupName, 'label', label);
						else
							uci.unset('wireless', targetGroupName, 'label');

						oldMembers.forEach(function(iface) {
							if (!selectedMap[iface['.name']]) {
								uci.unset('wireless', iface['.name'], 'mlo_group');
								uci.unset('wireless', iface['.name'], 'mlo');
								uci.unset('wireless', iface['.name'], 'mlo_emlsr');
								uci.unset('wireless', iface['.name'], 'mlo_t2lm');
							}
						});

						selected.forEach(function(item) {
							var ifaceName = item.section;
							if (ifaceName == '__new__') {
								ifaceName = next_free_sid(uci.sections('wireless', 'wifi-iface').length);
								uci.add('wireless', 'wifi-iface', ifaceName);
								uci.set('wireless', ifaceName, 'device', item.radio.name);
								uci.set('wireless', ifaceName, 'mode', 'ap');
							}
							managedRadios[item.radio.name] = true;
							uci.set('wireless', ifaceName, 'mode', 'ap');
							uci.set('wireless', ifaceName, 'mlo_group', targetGroupName);
							uci.unset('wireless', ifaceName, 'mlo');
							uci.set('wireless', ifaceName, 'mlo_emlsr', emlsrVal);
							uci.set('wireless', ifaceName, 'mlo_t2lm', t2lmVal);
							uci.set('wireless', ifaceName, 'ssid', ssid);
							uci.set('wireless', ifaceName, 'encryption', encryption);
							if (rekey)
								uci.set('wireless', ifaceName, 'wpa_group_rekey', rekey);
							else
								uci.unset('wireless', ifaceName, 'wpa_group_rekey');
							if (encryption == 'owe')
								uci.unset('wireless', ifaceName, 'key');
							else
								uci.set('wireless', ifaceName, 'key', key);
							uci.set('wireless', ifaceName, 'network', networkValues);
							uci.set('wireless', ifaceName, 'hidden', hiddenVal);
							uci.set('wireless', ifaceName, 'isolate', isolateVal);
						});

						Object.keys(managedRadios).forEach(function(radioName) {
							uci.set('wireless', radioName, 'mlo_managed', '1');
						});
					}, true);
				}).catch(function(err) {
					showError(err && err.message ? err.message : String(err));
					return false;
				});
			}

			return m2.render().then(function(formNode) {
				var buttonBar = E('div', { 'class': 'right' }, [
					E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
					' ',
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button-action important',
						'click': ui.createHandlerFn(self, saveMloGroup)
					}, _('Save group'))
				]);
				return ui.showModal(group ? _('Edit MLO group') : _('Create MLO group'), [
					errorBox,
					formNode,
					buttonBar
				], 'cbi-modal');
			});
		}

		s = m.section(form.GridSection, 'wifi-device', _('Wireless Overview'));
		s.anonymous = true;
		s.addremove = false;

		s.load = function() {
			return network.getWifiDevices().then(L.bind(function(radios) {
				this.radios = radios.sort(function(a, b) {
					return L.naturalCompare(a.getName(), b.getName());
				});

				var tasks = [];

				for (var i = 0; i < this.radios.length; i++)
					tasks.push(this.radios[i].getWifiNetworks());

				return Promise.all(tasks);
			}, this)).then(L.bind(function(data) {
				this.wifis = [];

				for (var i = 0; i < data.length; i++)
					this.wifis.push.apply(this.wifis, data[i]);
			}, this));
		};

		s.cfgsections = function() {
			var rv = [];

			for (var i = 0; i < this.radios.length; i++) {
				rv.push(this.radios[i].getName());

				for (var j = 0; j < this.wifis.length; j++)
					if (this.wifis[j].getWifiDeviceName() == this.radios[i].getName())
						rv.push(this.wifis[j].getName());
			}

			return rv;
		};

		s.modaltitle = function(section_id) {
			var radioNet = this.wifis.filter(function(w) { return w.getName() == section_id})[0];
			return radioNet ? radioNet.getI18n() : _('Edit wireless network');
		};

		s.lookupRadioOrNetwork = function(section_id) {
			var radioDev = this.radios.filter(function(r) { return r.getName() == section_id })[0];
			if (radioDev)
				return radioDev;

			var radioNet = this.wifis.filter(function(w) { return w.getName() == section_id })[0];
			if (radioNet)
				return radioNet;

			return null;
		};

		s.renderRowActions = function(section_id) {
			var inst = this.lookupRadioOrNetwork(section_id), btns;

			if (inst.getWifiNetworks) {
				btns = [
					E('button', {
						'class': 'cbi-button cbi-button-neutral',
						'title': _('Restart radio interface'),
						'click': ui.createHandlerFn(this, radio_restart, section_id)
					}, _('Restart')),
					E('button', {
						'class': 'cbi-button cbi-button-action important',
						'title': _('Find and join network'),
						'click': ui.createHandlerFn(this, 'handleScan', inst)
					}, _('Scan')),
					E('button', {
						'class': 'cbi-button cbi-button-add',
						'title': _('Provide new network'),
						'click': ui.createHandlerFn(this, 'handleAdd', inst)
					}, _('Add'))
				];
			}
			else {
				var isDisabled = (inst.get('disabled') == '1' ||
					uci.get('wireless', inst.getWifiDeviceName(), 'disabled') == '1');

				btns = [
					E('button', {
						'class': 'cbi-button cbi-button-neutral enable-disable',
						'title': isDisabled ? _('Enable this network') : _('Disable this network'),
						'click': ui.createHandlerFn(this, network_updown, section_id, this.map)
					}, isDisabled ? _('Enable') : _('Disable')),
					E('button', {
						'class': 'cbi-button cbi-button-action important',
						'title': _('Edit this network'),
						'click': ui.createHandlerFn(this, 'renderMoreOptionsModal', section_id)
					}, _('Edit')),
					E('button', {
						'class': 'cbi-button cbi-button-negative remove',
						'title': _('Delete this network'),
						'click': ui.createHandlerFn(this, 'handleRemove', section_id, inst)
					}, _('Remove'))
				];
			}

			return E('td', { 'class': 'td middle cbi-section-actions' }, E('div', btns));
		};

		s.addModalOptions = function(s) {
			return network.getWifiNetwork(s.section).then(function(radioNet) {
				var hwtype = uci.get('wireless', radioNet.getWifiDeviceName(), 'type');
				var band = uci.get('wireless', radioNet.getWifiDeviceName(), 'band');
				var ifmode = radioNet.getMode();
				var o, ss;

				o = s.option(form.SectionValue, '_device', form.NamedSection, radioNet.getWifiDeviceName(), 'wifi-device', _('Device Configuration'));
				o.modalonly = true;

				ss = o.subsection;
				ss.tab('general', _('General Setup'));
				ss.tab('advanced', _('Advanced Settings'));

				var isDisabled = (radioNet.get('disabled') == '1' ||
					uci.get('wireless', radioNet.getWifiDeviceName(), 'disabled') == 1);

				o = ss.taboption('general', form.DummyValue, '_wifistat_modal', _('Status'));
				o.cfgvalue = L.bind(function(radioNet) {
					return render_modal_status(null, radioNet);
				}, this, radioNet);
				o.write = function() {};

				o = ss.taboption('general', form.Button, '_toggle', isDisabled ? _('Wireless network is disabled') : _('Wireless network is enabled'));
				o.inputstyle = isDisabled ? 'apply' : 'reset';
				o.inputtitle = isDisabled ? _('Enable') : _('Disable');
				o.onclick = ui.createHandlerFn(s, network_updown, s.section, s.map);

				if (!isDisabled) {
					o = ss.taboption('general', CBIWifiFrequencyValue, '_freq', '<br />' + _('Operating frequency'));
					o.ucisection = s.section;
					if (hwtype == 'mtwifi')
						o.description = _('Select Wi-Fi protocol mode, band, channel, and channel width. In 5 GHz 160 MHz mode, primary channel spans 36–64 or 100–128 (DFS channels 52–64 / 100–144 require a 60s CAC scan unless DFS is disabled).');
				}

				if (hwtype == 'mac80211') {
					o = ss.taboption('general', form.Flag, 'legacy_rates', _('Allow legacy 802.11b rates'), _('Legacy or badly behaving devices may require legacy 802.11b rates to interoperate. Airtime efficiency may be significantly reduced where these are used. It is recommended to not allow 802.11b rates where possible.'));
					o.depends({'_freq': '2g', '!contains': true});

					o = ss.taboption('general', CBIWifiTxPowerValue, 'txpower', _('Maximum transmit power'), _('Specifies the maximum transmit power the wireless radio may use. Depending on regulatory requirements and wireless usage, the actual transmit power may be reduced by the driver.'));
					o.wifiNetwork = radioNet;

					o = ss.taboption('advanced', CBIWifiCountryValue, 'country', _('Country Code'));
					o.wifiNetwork = radioNet;

					o = ss.taboption('advanced', form.ListValue, 'cell_density', _('Coverage cell density'), _('Configures data rates based on the coverage cell density. Normal configures basic rates to 6, 12, 24 Mbps if legacy 802.11b rates are not used else to 5.5, 11 Mbps. High configures basic rates to 12, 24 Mbps if legacy 802.11b rates are not used else to the 11 Mbps rate. Very High configures 24 Mbps as the basic rate. Supported rates lower than the minimum basic rate are not offered.'));
					o.value('0', _('Disabled'));
					o.value('1', _('Normal'));
					o.value('2', _('High'));
					o.value('3', _('Very High'));

					o = ss.taboption('advanced', form.Flag, 'mu_beamformer', _('MU-MIMO'));
					o.default = o.disabled;

					o = ss.taboption('advanced', form.Value, 'distance', _('Distance Optimization'), _('Distance to farthest network member in meters.'));
					o.datatype = 'or(range(0,114750),"auto")';
					o.placeholder = 'auto';

					o = ss.taboption('advanced', form.Value, 'frag', _('Fragmentation Threshold'));
					o.datatype = 'min(256)';
					o.placeholder = _('off');

					o = ss.taboption('advanced', form.Value, 'rts', _('RTS/CTS Threshold'));
					o.datatype = 'uinteger';
					o.placeholder = _('off');

					o = ss.taboption('advanced', form.Flag, 'noscan', _('Force 40MHz mode'), _('Always use 40MHz channels even if the secondary channel overlaps. Using this option does not comply with IEEE 802.11n-2009!'));
					o.rmempty = true;

					o = ss.taboption('advanced', form.Flag, 'vendor_vht', _('Enable 256-QAM'), _('802.11n 2.4Ghz Only'));
					o.default = o.disabled;

					o = ss.taboption('advanced', form.Value, 'beacon_int', _('Beacon Interval'));
					o.datatype = 'range(15,65535)';
					o.placeholder = 100;
					o.rmempty = true;
				}
				else if (hwtype == 'mtwifi') {
					o = ss.taboption('advanced', CBIWifiCountryValue, 'country', _('Country Code'),
						_('Regulatory domain controlling allowed channels, DFS rules, and maximum TX power (e.g. CN uses 5 GHz 36–64 and 149–165, avoiding 100–144 for domestic clients; US includes 100–144). Changing reloads the radio.'));
					o.wifiNetwork = radioNet;

					if (!isDisabled) {
						if (band == '2g') {
							o = ss.taboption('advanced', form.Flag, 'noscan', _('Force 40MHz mode'), _('Always use 40MHz channels even if the secondary channel overlaps. Using this option does not comply with IEEE 802.11n-2009!'));
							o.depends({'_freq': 'HT40', '!contains': true});
							o.depends({'_freq': 'HE40', '!contains': true});
							o.depends({'_freq': 'EHT40', '!contains': true});
							o.default = o.disabled;
							o.rmempty = false;
						}

						o = ss.taboption('advanced', form.Flag, 'dfs', _('Force Disable DFS (Dynamic Frequency Selection)'),
							_('DFS (Dynamic Frequency Selection) detects weather/aviation radar on 5 GHz channels 52–64 and 100–144, performs a 60s CAC quiet scan before transmitting, and switches channels if radar appears. Firmware enables DFS by default; force-disabling skips radar checks and CAC (for debugging only, may violate local radio regulations and carry legal risks).'));
						o.depends({'_freq': '5g', '!contains': true});
						o.enabled = '0';
						o.disabled = '1';
						o.default = o.disabled;
						o.rmempty = false;

						o = ss.taboption('advanced', form.Flag, 'mu_beamformer', _('Beamforming & MU-MIMO'),
							_('Radio master switch for TxBF (Beamforming) and VHT/HE/EHT MU-MIMO. Must be enabled before using per-SSID MU-MIMO DL/UL.'));
						add_dep_he_feature(o);
						add_dep_vht_feature(o);
						add_dep_be_feature(o);
						o.default = o.enabled;
						o.rmempty = false;

						o = ss.taboption('advanced', form.ListValue, 'twt', _('Target Wake Time'),
							_('ITWT (default) enables standard unicast power saving while preserving MLO stability; BTWT may reduce MLO compatibility on some clients.'));
						add_dep_he_feature(o);
						add_dep_be_feature(o);
						o.value('0', _('Disable'));
						o.value('1', _('ITWT'));
						o.value('2', _('BTWT'));
						o.value('3', _('ITWT + BTWT'));
						o.default = '1';
						o.rmempty = false;
					}

					var is_dbdc_main = uci.get('wireless', radioNet.getWifiDeviceName(), 'dbdc_main') == '1';

					if (is_dbdc_main)
					{
						o = ss.taboption('advanced', form.Flag, 'whnat', _('Wireless HWNAT'),
							_('MediaTek hardware Wi-Fi NAT (WED/PPE) offload. Enabled by default to minimize CPU usage at high throughput.'));
						o.default = o.enabled;

						o = ss.taboption('advanced', form.Value, 'beacon_int', _('Beacon Interval'),
							_('Interval between Beacon management frames in TUs (1 TU = 1.024 ms, range 20–999, default 100). Lower values speed up roaming discovery with higher airtime overhead.'));
						o.optional = true;
						o.datatype = 'range(20,999)';
						o.placeholder = 100;
					}

					o = ss.taboption('advanced', form.Value, 'txpower', _('Maximum transmit power'),
						_('Transmit power percentage (1–100%, default 100%). Hardware uses 6 discrete attenuation steps: 91–100% = 0 dB (full), 61–90% = -1 dB, 31–60% = -3 dB, 16–30% = -6 dB, 10–15% = -9 dB, 1–9% = -12 dB.'));
					o.datatype = 'range(1,100)';
					o.placeholder = 100;
				}

				o = s.option(form.SectionValue, '_device', form.NamedSection, radioNet.getName(), 'wifi-iface', _('Interface Configuration'));
				o.modalonly = true;

				var mloGroupName = (hwtype == 'mtwifi') ? uci.get('wireless', radioNet.getName(), 'mlo_group') : null;

				ss = o.subsection;
				ss.tab('general', _('General Setup'));
				ss.tab('encryption', _('Wireless Security'));
				ss.tab('macfilter', _('MAC-Filter'));
				ss.tab('advanced', _('Advanced Settings'));

				o = ss.taboption('general', form.ListValue, 'mode', _('Mode'));
				if (hwtype == 'mtwifi') {
					if (ifmode == 'ap')
						o.value('ap', _('Access Point'));
					else if (ifmode == 'sta')
						o.value('sta', _('Client'));
					o.description = _('Operating role of this wireless interface (Access Point broadcasts a Wi-Fi network; Client connects to an upstream AP).');
				} else {
					o.value('ap', _('Access Point'));
					o.value('sta', _('Client'));
					o.value('adhoc', _('Ad-Hoc'));
				}
				if (hwtype == 'mtwifi')
					addMloManagedFieldGuard(o, 'mode', mloGroupName);

				o = ss.taboption('general', form.Value, 'mesh_id', _('Mesh Id'));
				o.depends('mode', 'mesh');

				o = ss.taboption('advanced', form.Flag, 'mesh_fwding', _('Forward mesh peer traffic'));
				o.rmempty = false;
				o.default = '1';
				o.depends('mode', 'mesh');

				o = ss.taboption('advanced', form.Value, 'mesh_rssi_threshold', _('RSSI threshold for joining'), _('0 = not using RSSI threshold, 1 = do not change driver default'));
				o.rmempty = false;
				o.default = '0';
				o.datatype = 'range(-255,1)';
				o.depends('mode', 'mesh');

				o = ss.taboption('general', form.Value, 'ssid', _('<abbr title="Extended Service Set Identifier">ESSID</abbr>'));
				if (hwtype == 'mtwifi')
					o.description = _('Wireless network name (ESSID, up to 32 bytes). All bands participating in MLO must share the exact same ESSID.');
				o.datatype = 'maxlength(32)';
				o.depends('mode', 'ap');
				o.depends('mode', 'sta');
				o.depends('mode', 'adhoc');
				o.depends('mode', 'ahdemo');
				o.depends('mode', 'monitor');
				o.depends('mode', 'ap-wds');
				o.depends('mode', 'sta-wds');
				o.depends('mode', 'wds');
				if (hwtype == 'mtwifi')
					addMloManagedFieldGuard(o, 'ssid', mloGroupName);

				o = ss.taboption('general', form.Value, 'bssid', _('<abbr title="Basic Service Set Identifier">BSSID</abbr>'));
				if (hwtype == 'mtwifi')
					o.description = _('Target AP BSSID (MAC address) to bind in Client mode; leave empty for automatic selection.');
				o.datatype = 'macaddr';

				o = ss.taboption('general', widgets.NetworkSelect, 'network', _('Network'), _('Choose the network(s) you want to attach to this wireless interface or fill out the <em>custom</em> field to define a new network.'));
				o.rmempty = true;
				o.multiple = true;
				o.novirtual = true;
				o.write = function(section_id, value) {
					return network.getDevice(section_id).then(L.bind(function(dev) {
						var old_networks = dev.getNetworks().reduce(function(o, v) { o[v.getName()] = v; return o }, {}),
						    new_networks = {},
						    values = L.toArray(value),
						    tasks = [];

						for (var i = 0; i < values.length; i++) {
							new_networks[values[i]] = true;

							if (old_networks[values[i]])
								continue;

							tasks.push(network.getNetwork(values[i]).then(L.bind(function(name, net) {
								return net || network.addNetwork(name, { proto: 'none' });
							}, this, values[i])).then(L.bind(function(dev, net) {
								if (net) {
									if (!net.isEmpty()) {
										var target_dev = net.getDevice();

										/* Resolve parent interface of vlan */
										while (target_dev && target_dev.getType() == 'vlan')
											target_dev = target_dev.getParent();

										if (!target_dev || target_dev.getType() != 'bridge')
											net.set('type', 'bridge');
									}

									net.addDevice(dev);
								}
							}, this, dev)));
						}

						for (var name in old_networks)
							if (!new_networks[name])
								tasks.push(network.getNetwork(name).then(L.bind(function(dev, net) {
									if (net)
										net.deleteDevice(dev);
								}, this, dev)));

						return Promise.all(tasks);
					}, this));
				};
				if (hwtype == 'mtwifi') {
					if (mloGroupName)
						o.nocreate = true;
					addMloManagedFieldGuard(o, 'network', mloGroupName);
				}

				if (hwtype == 'mac80211') {
					var mode = ss.children[0],
					    bssid = ss.children[5],
					    encr;

					mode.value('mesh', '802.11s');
					mode.value('ahdemo', _('Pseudo Ad-Hoc (ahdemo)'));
					mode.value('monitor', _('Monitor'));

					bssid.depends('mode', 'adhoc');
					bssid.depends('mode', 'sta');
					bssid.depends('mode', 'sta-wds');

					o = ss.taboption('macfilter', form.ListValue, 'macfilter', _('MAC Address Filter'));
					o.depends('mode', 'ap');
					o.depends('mode', 'ap-wds');
					o.value('', _('disable'));
					o.value('allow', _('Allow listed only'));
					o.value('deny', _('Allow all except listed'));

					o = ss.taboption('macfilter', form.DynamicList, 'maclist', _('MAC-List'));
					o.datatype = 'macaddr';
					o.retain = true;
					o.depends('macfilter', 'allow');
					o.depends('macfilter', 'deny');
					o.load = function(section_id) {
						return network.getHostHints().then(L.bind(function(hints) {
							hints.getMACHints().map(L.bind(function(hint) {
								this.value(hint[0], hint[1] ? '%s (%s)'.format(hint[0], hint[1]) : hint[0]);
							}, this));

							return form.DynamicList.prototype.load.apply(this, [section_id]);
						}, this));
					};

					mode.value('ap-wds', '%s (%s)'.format(_('Access Point'), _('WDS')));
					mode.value('sta-wds', '%s (%s)'.format(_('Client'), _('WDS')));

					mode.write = function(section_id, value) {
						switch (value) {
						case 'ap-wds':
							uci.set('wireless', section_id, 'mode', 'ap');
							uci.set('wireless', section_id, 'wds', '1');
							break;

						case 'sta-wds':
							uci.set('wireless', section_id, 'mode', 'sta');
							uci.set('wireless', section_id, 'wds', '1');
							break;

						default:
							uci.set('wireless', section_id, 'mode', value);
							uci.unset('wireless', section_id, 'wds');
							break;
						}
					};

					mode.cfgvalue = function(section_id) {
						var mode = uci.get('wireless', section_id, 'mode'),
						    wds = uci.get('wireless', section_id, 'wds');

						if (mode == 'ap' && wds)
							return 'ap-wds';
						else if (mode == 'sta' && wds)
							return 'sta-wds';

						return mode;
					};

					if (mloGroupName) {
						o = ss.taboption('general', form.DummyValue, '_hidden_mlo', _('Hide <abbr title="Extended Service Set Identifier">ESSID</abbr>'),
							_('Where the ESSID is hidden, clients may fail to roam and airtime efficiency may be significantly reduced.'));
						o.depends('mode', 'ap');
						o.cfgvalue = function(section_id) {
							var grpName = uci.get('wireless', section_id, 'mlo_group') || mloGroupName,
							    grpSec = uci.get('wireless', grpName) || {},
							    grpLabel = grpSec.label ? '%s (%s)'.format(grpSec.label, grpName) : grpName,
							    hiddenText = uci.get('wireless', section_id, 'hidden') == '1' ? _('Enabled') : _('Disabled');
							return _('%s — Managed by MLO group "%s" (edit in the Explicit MLO groups section).').format(hiddenText, grpLabel);
						};
						o.write = function() {};
						o.remove = function() {};
					} else {
						o = ss.taboption('general', form.Flag, 'hidden', _('Hide <abbr title="Extended Service Set Identifier">ESSID</abbr>'), _('Where the ESSID is hidden, clients may fail to roam and airtime efficiency may be significantly reduced.'));
						o.depends('mode', 'ap');
					}
					o.depends('mode', 'ap-wds');

					o = ss.taboption('general', form.Flag, 'wmm', _('WMM Mode'), _('Where Wi-Fi Multimedia (WMM) Mode QoS is disabled, clients may be limited to 802.11a/802.11g rates.'));
					o.depends('mode', 'ap');
					o.depends('mode', 'ap-wds');
					o.default = o.enabled;

					/* https://w1.fi/cgit/hostap/commit/?id=34f7c699a6bcb5c45f82ceb6743354ad79296078  */
					/* multicast_to_unicast https://github.com/openwrt/openwrt/commit/7babb978ad9d7fc29acb1ff86afb1eb343af303a */
					o = ss.taboption('advanced', form.Flag, 'multicast_to_unicast', _('Multi To Unicast'), _('ARP, IPv4 and IPv6 (even 802.1Q) with multicast destination MACs are unicast to the STA MAC address. Note: This is not Directed Multicast Service (DMS) in 802.11v. Note: might break receiver STA multicast expectations.'));
					o.rmempty = true;

					o = ss.taboption('advanced', form.Flag, 'isolate', _('Isolate Clients'), _('Prevents client-to-client communication'));
					o.depends('mode', 'ap');
					o.depends('mode', 'ap-wds');

					o = ss.taboption('advanced', form.Value, 'ifname', _('Interface name'), _('Override default interface name'));
					o.optional = true;
					o.placeholder = radioNet.getIfname();
					if (/^radio\d+\.network/.test(o.placeholder))
						o.placeholder = '';

					o = ss.taboption('advanced', form.Flag, 'short_preamble', _('Short Preamble'));
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Value, 'dtim_period', _('DTIM Interval'), _('Delivery Traffic Indication Message Interval'));
					o.optional = true;
					o.placeholder = 2;
					o.datatype = 'range(1,255)';

					o = ss.taboption('advanced', form.Value, 'wpa_group_rekey', _('Time interval for rekeying GTK'), _('sec'));
					o.optional    = true;
					o.placeholder = 600;
					o.datatype    = 'uinteger';

					o = ss.taboption('advanced', form.Flag , 'skip_inactivity_poll', _('Disable Inactivity Polling'));
					o.optional    = true;
					o.datatype    = 'uinteger';

					o = ss.taboption('advanced', form.Value, 'max_inactivity', _('Station inactivity limit'), _('sec'));
					o.optional    = true;
					o.placeholder = 300;
					o.datatype    = 'uinteger';

					o = ss.taboption('advanced', form.Value, 'max_listen_interval', _('Maximum allowed Listen Interval'));
					o.optional    = true;
					o.placeholder = 65535;
					o.datatype    = 'uinteger';

					o = ss.taboption('advanced', form.Flag, 'disassoc_low_ack', _('Disassociate On Low Acknowledgement'), _('Allow AP mode to disconnect STAs based on low ACK condition'));
					o.default = o.enabled;
				}
				else if (hwtype == 'mtwifi') {
					var bssid = ss.children[5];
					bssid.depends('mode', 'sta');

					o = ss.taboption('macfilter', form.ListValue, 'macfilter', _('MAC Address Filter'),
						_('Filter wireless clients by hardware MAC address whitelist or blacklist on this AP interface.'));
					o.depends('mode', 'ap');
					o.value('', _('disable'));
					o.value('allow', _('Allow listed only'));
					o.value('deny', _('Allow all except listed'));

					o = ss.taboption('macfilter', form.DynamicList, 'maclist', _('MAC-List'),
						_('List of client MAC addresses allowed or denied by the MAC Address Filter above.'));
					o.datatype = 'macaddr';
					o.retain = true;
					o.depends('macfilter', 'allow');
					o.depends('macfilter', 'deny');
					o.load = function(section_id) {
						return network.getHostHints().then(L.bind(function(hints) {
							hints.getMACHints().map(L.bind(function(hint) {
								this.value(hint[0], hint[1] ? '%s (%s)'.format(hint[0], hint[1]) : hint[0]);
							}, this));

							return form.DynamicList.prototype.load.apply(this, [section_id]);
						}, this));
					};

					if (mloGroupName) {
						o = ss.taboption('general', form.DummyValue, '_hidden_mlo', _('Hide <abbr title="Extended Service Set Identifier">ESSID</abbr>'),
							_('Where the ESSID is hidden, clients may fail to roam and airtime efficiency may be significantly reduced.'));
						o.depends('mode', 'ap');
						o.cfgvalue = function(section_id) {
							var grpName = uci.get('wireless', section_id, 'mlo_group') || mloGroupName,
							    grpSec = uci.get('wireless', grpName) || {},
							    grpLabel = grpSec.label ? '%s (%s)'.format(grpSec.label, grpName) : grpName,
							    hiddenText = uci.get('wireless', section_id, 'hidden') == '1' ? _('Enabled') : _('Disabled');
							return _('%s — Managed by MLO group "%s" (edit in the Explicit MLO groups section).').format(hiddenText, grpLabel);
						};
						o.write = function() {};
						o.remove = function() {};
					} else {
						o = ss.taboption('general', form.Flag, 'hidden', _('Hide <abbr title="Extended Service Set Identifier">ESSID</abbr>'), _('Where the ESSID is hidden, clients may fail to roam and airtime efficiency may be significantly reduced.'));
						o.depends('mode', 'ap');
					}

					if (hwtype == 'mtwifi' && (mloCapabilitiesEnabled(self.mloCapabilities) || mloGroupName || uci.get('wireless', radioNet.getName(), 'mlo') == '1')) {
						o = ss.taboption('general', form.DummyValue, '_mlo_status', _('MLO Status'));
						o.depends('mode', 'ap');
						o.cfgvalue = function(section_id) {
							var grpName = uci.get('wireless', section_id, 'mlo_group');
							if (grpName) {
								var grpSec = uci.get('wireless', grpName) || {},
								    grpLabel = grpSec.label ? '%s (%s)'.format(grpSec.label, grpName) : grpName,
								    grpId = grpSec.mlo_group_id ? ' #' + grpSec.mlo_group_id : '',
								    emlsrText = uci.get('wireless', section_id, 'mlo_emlsr') == '1' ? _('Enabled') : _('Disabled'),
								    t2lmText = uci.get('wireless', section_id, 'mlo_t2lm') == '1' ? _('Enabled') : _('Disabled');
								return _('%s%s · EMLSR: %s · T2LM: %s — Edit shared settings in the Explicit MLO groups section.').format(grpLabel, grpId, emlsrText, t2lmText);
							}
							if (uci.get('wireless', section_id, 'mlo') == '1')
								return _('Legacy MLO enabled (import or manage in the Explicit MLO groups section below).');
							return _('Not in an MLO group (configure MLO in the Explicit MLO groups section below).');
						};
					}

					o = ss.taboption('general', form.Flag, 'wmm', _('WMM Mode'),
						_('Wi-Fi Multimedia QoS prioritization. Enabled by default and required for 802.11n/ax/be high-throughput and MLO operation.'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					if (mloGroupName) {
						o = ss.taboption('advanced', form.DummyValue, '_isolate_mlo', _('Isolate Clients'),
							_('Prevents client-to-client communication'));
						o.depends('mode', 'ap');
						o.cfgvalue = function(section_id) {
							var grpName = uci.get('wireless', section_id, 'mlo_group') || mloGroupName,
							    grpSec = uci.get('wireless', grpName) || {},
							    grpLabel = grpSec.label ? '%s (%s)'.format(grpSec.label, grpName) : grpName,
							    isoText = uci.get('wireless', section_id, 'isolate') == '1' ? _('Enabled') : _('Disabled');
							return _('%s — Managed by MLO group "%s" (edit in the Explicit MLO groups section).').format(isoText, grpLabel);
						};
						o.write = function() {};
						o.remove = function() {};
					} else {
						o = ss.taboption('advanced', form.Flag, 'isolate', _('Isolate Clients'), _('Prevents client-to-client communication'));
						o.depends('mode', 'ap');
					}

					var macaddr = uci.get('wireless', radioNet.getName(), 'macaddr');
					o = ss.taboption('advanced', form.Value, 'macaddr', _('MAC address'), _('Override default MAC address - the range of usable addresses might be limited by the driver'));
					o.value('', _('driver default (%s)').format(!macaddr ? radioNet.getActiveBSSID() : _('no override')));
					o.datatype = "or(macaddr)";
					o.depends('mode', 'ap');
					o.depends('mode', 'sta');

					o = ss.taboption('advanced', form.Flag, 'ieee80211k', _('802.11k'), _('Enables The 802.11k standard provides information to discover the best available access point'));
					o.default = o.enabled;
					o.depends('mode', 'ap');

					o = ss.taboption('advanced', form.Flag, 'bss_transition', _('BSS Transition'), _('802.11v: Basic Service Set (BSS) transition management.'));
					o.default = o.enabled;
					o.depends('mode', 'ap');

					o = ss.taboption('advanced', form.Value, 'kicklow', _('Kick low RSSI station threshold'),
						_('dBm. Disconnect already-connected stations whose signal drops below this threshold (e.g. -75; 0 or empty disables).'));
					o.optional    = true;
					o.placeholder = 0;
					o.datatype = 'range(-100,0)';
					o.depends('mode', 'ap');

					o = ss.taboption('advanced', form.Value, 'assocthres', _('Station associate threshold'),
						_('dBm. Reject new association requests from stations weaker than this threshold (e.g. -80; 0 or empty disables).'));
					o.optional    = true;
					o.placeholder = 0;
					o.datatype    = 'range(-100,0)';
					o.depends('mode', 'ap');

					o = ss.taboption('advanced', form.Value, 'frag', _('Fragmentation Threshold'),
						_('Maximum frame size in bytes before 802.11 fragmentation occurs (256–2346, default 2346). Rarely needs changing unless interference is severe.'));
					o.datatype = 'range(256, 2346)';
					o.depends('mode', 'ap');
					o.placeholder = 2346;

					o = ss.taboption('advanced', form.Value, 'rts', _('RTS/CTS Threshold'),
						_('Frame size threshold in bytes above which RTS/CTS handshake is used to avoid hidden-node collisions (1–2347, default 2347 disables RTS/CTS for normal frames).'));
					o.datatype = 'range(1, 2347)';
					o.depends('mode', 'ap');
					o.placeholder = 2347;

					o = ss.taboption('advanced', form.Value, 'dtim_period', _('DTIM Interval'),
						_('Delivery Traffic Indication Message interval in beacon periods (1–255, default 3). Controls how often buffered multicast/broadcast traffic is delivered to sleeping clients.'));
					o.optional = true;
					o.placeholder = 3;
					o.datatype = 'range(1,255)';
					o.depends('mode', 'ap');

					var devName = radioNet.getWifiDeviceName();
					var muMasterDep = 'wireless.' + devName + '.mu_beamformer';
					var freqDep = 'wireless.' + devName + '._freq';
					var heBeModes = ['HE20', 'HE40', 'HE80', 'HE160', 'EHT20', 'EHT40', 'EHT80', 'EHT160', 'EHT320'];

					o = ss.taboption('advanced', form.Flag, 'mumimo_dl', _('MU-MIMO DL'),
						_('Per-SSID Wi-Fi 6/7 (HE/EHT) downlink MU-MIMO. Requires radio Beamforming & MU-MIMO enabled.'));
					if (!isDisabled) {
						for (var mi = 0; mi < heBeModes.length; mi++) {
							var dlCond = { 'mode': 'ap', '!contains': true };
							dlCond[muMasterDep] = '1';
							dlCond[freqDep] = heBeModes[mi];
							o.depends(dlCond);
						}
					} else {
						o.depends('mode', 'ap');
						o.retain = true;
					}
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Flag, 'mumimo_ul', _('MU-MIMO UL'),
						_('Per-SSID Wi-Fi 6/7 (HE/EHT) uplink MU-MIMO. Enabled by default on 5/6 GHz and disabled on 2.4 GHz; requires radio Beamforming & MU-MIMO enabled.'));
					if (!isDisabled) {
						for (var mi = 0; mi < heBeModes.length; mi++) {
							var ulCond = { 'mode': 'ap', '!contains': true };
							ulCond[muMasterDep] = '1';
							ulCond[freqDep] = heBeModes[mi];
							o.depends(ulCond);
						}
					} else {
						o.depends('mode', 'ap');
						o.retain = true;
					}
					o.default = (band == '2g') ? o.disabled : o.enabled;

					o = ss.taboption('advanced', form.Flag, 'ofdma_dl', _('OFDMA DL'),
						_('Per-SSID Wi-Fi 6/7 (HE/EHT) downlink OFDMA sub-channel scheduling for multi-user concurrent transmission; enabled by default on all bands (requires WMM Mode).'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Flag, 'ofdma_ul', _('OFDMA UL'),
						_('Per-SSID Wi-Fi 6/7 (HE/EHT) uplink OFDMA trigger-based multi-user scheduling; enabled by default on all bands (requires WMM Mode).'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Flag, 'amsdu', _('A-MSDU'),
						_('Per-SSID MSDU frame aggregation (A-MSDU); enabled by default to pack multiple small packets into one 802.11 frame for higher throughput and airtime efficiency.'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Flag, 'autoba', _('Auto Block ACK'),
						_('Per-SSID automatic Block Acknowledgment negotiation; enabled by default (required for A-MPDU aggregation; disabling severely degrades HT/VHT/HE/EHT speeds).'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Flag, 'uapsd', _('U-APSD'),
						_('Per-SSID Unscheduled Automatic Power Save Delivery (WMM-PS); enabled by default to save client battery (requires WMM Mode; disable only if legacy IoT devices drop packets).'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					o = ss.taboption('advanced', form.Flag, 'igmp_snooping', _('IGMP/MLD Snooping'), _('Enable WA hardware multicast-to-unicast conversion for subscribed clients (mDNS, SSDP, and IPv6 ND remain flooded).'));
					o.depends('mode', 'ap');
					o.default = o.enabled;

					o = ss.taboption('advanced', form.ListValue, 'mcast_rate', _('Multicast Rate'), _('Minimum OFDM rate for non-snooped wireless multicast frames.'));
					o.value('', _('Driver default'));
					o.value('6', '6 Mbps');
					o.value('9', '9 Mbps');
					o.value('12', '12 Mbps');
					o.value('18', '18 Mbps');
					o.value('24', '24 Mbps');
					o.value('36', '36 Mbps');
					o.value('48', '48 Mbps');
					o.value('54', '54 Mbps');
					o.depends('mode', 'ap');
					o.default = '';
					o.optional = true;
				}

				encr = o = ss.taboption('encryption', form.ListValue, 'encryption', _('Encryption'));
				o.depends('mode', 'ap');
				o.depends('mode', 'sta');
				o.depends('mode', 'adhoc');
				o.depends('mode', 'ahdemo');
				o.depends('mode', 'ap-wds');
				o.depends('mode', 'sta-wds');
				o.depends('mode', 'mesh');

				o.cfgvalue = function(section_id) {
					var v = String(uci.get('wireless', section_id, 'encryption'));
					if (v == 'wep')
						return 'wep-open';
					else if (v.match(/\+/))
						return v.replace(/\+.+$/, '');
					return v;
				};

				o.write = function(section_id, value) {
					var e = this.section.children.filter(function(o) { return o.option == 'encryption' })[0].formvalue(section_id),
					    co = this.section.children.filter(function(o) { return o.option == 'cipher' })[0], c = co.formvalue(section_id);

					if (value == 'wpa' || value == 'wpa2' || value == 'wpa3' || value == 'wpa3-mixed')
						uci.unset('wireless', section_id, 'key');

					if (co.isActive(section_id) && e && (c == 'tkip' || c == 'ccmp' || c == 'gcmp256' || c == 'tkip+ccmp'))
						e += '+' + c;

					uci.set('wireless', section_id, 'encryption', e);
				};

				o = ss.taboption('encryption', form.ListValue, 'cipher', _('Cipher'));
				if (hwtype == 'mtwifi')
					o.description = _('Pairwise encryption cipher (Auto recommended; WPA3-SAE and OWE require CCMP or GCMP-256 and do not support TKIP).');
				o.depends('encryption', 'wpa');
				o.depends('encryption', 'wpa2');
				o.depends('encryption', 'wpa3');
				o.depends('encryption', 'wpa3-mixed');
				o.depends('encryption', 'sae');
				o.depends('encryption', 'sae-mixed');
				o.depends('encryption', 'psk2');
				o.depends('encryption', 'wpa-mixed');
				o.depends('encryption', 'psk-mixed');
				o.depends('encryption', 'psk');
				o.depends('encryption', 'owe');
				o.value('auto', _('auto'));
				o.value('ccmp', _('Force CCMP (AES)'));
				o.value('gcmp256', _('Force GCMP-256 (AES)'));
				o.value('tkip', _('Force TKIP'));
				o.value('tkip+ccmp', _('Force TKIP and CCMP (AES)'));
				o.write = ss.children.filter(function(o) { return o.option == 'encryption' })[0].write;

				o.validate = function(section_id, value) {
					var eo = this.section.children.filter(function(o) { return o.option == 'encryption' })[0],
					    e = eo ? eo.formvalue(section_id) : null;
					if ((e == 'sae' || e == 'sae-mixed' || e == 'wpa3' || e == 'wpa3-mixed' || e == 'owe') &&
					    (value == 'tkip' || value == 'tkip+ccmp'))
						return _('WPA3/OWE does not support TKIP cipher.');
					if ((e == 'psk' || e == 'psk-mixed') && value == 'gcmp256')
						return _('WPA1 does not support GCMP-256 cipher.');
					return true;
				};

				o.cfgvalue = function(section_id) {
					var v = String(uci.get('wireless', section_id, 'encryption'));
					if (!v.match(/\+/))
						return 'auto';
					v = v.replace(/^[^+]+\+/, '');
					if (v == 'aes')
						v = 'ccmp';
					else if (v == 'tkip+aes' || v == 'aes+tkip' || v == 'ccmp+tkip')
						v = 'tkip+ccmp';
					return v;
				};
				if (hwtype == 'mtwifi')
					addMloManagedFieldGuard(o, 'cipher', mloGroupName);


				var crypto_modes = [];

				if (hwtype == 'mac80211') {
					var has_supplicant = L.hasSystemFeature('wpasupplicant'),
					    has_hostapd = L.hasSystemFeature('hostapd');

					// Probe EAP support
					var has_ap_eap = L.hasSystemFeature('hostapd', 'eap'),
					    has_sta_eap = L.hasSystemFeature('wpasupplicant', 'eap');

					// Probe SAE support
					var has_ap_sae = L.hasSystemFeature('hostapd', 'sae'),
					    has_sta_sae = L.hasSystemFeature('wpasupplicant', 'sae');

					// Probe OWE support
					var has_ap_owe = L.hasSystemFeature('hostapd', 'owe'),
					    has_sta_owe = L.hasSystemFeature('wpasupplicant', 'owe');

					// Probe Suite-B support
					var has_ap_eap192 = L.hasSystemFeature('hostapd', 'suiteb192'),
					    has_sta_eap192 = L.hasSystemFeature('wpasupplicant', 'suiteb192');

					// Probe WEP support
					var has_ap_wep = L.hasSystemFeature('hostapd', 'wep'),
					    has_sta_wep = L.hasSystemFeature('wpasupplicant', 'wep');

					if (has_hostapd || has_supplicant) {
						crypto_modes.push(['psk2',      'WPA2-PSK',                    35]);
						crypto_modes.push(['psk-mixed', 'WPA-PSK/WPA2-PSK Mixed Mode', 22]);
						crypto_modes.push(['psk',       'WPA-PSK',                     12]);
					}
					else {
						encr.description = _('WPA-Encryption requires wpa_supplicant (for client mode) or hostapd (for AP and ad-hoc mode) to be installed.');
					}

					if (has_ap_sae || has_sta_sae) {
						crypto_modes.push(['sae',       'WPA3-SAE',                     31]);
						crypto_modes.push(['sae-mixed', 'WPA2-PSK/WPA3-SAE Mixed Mode', 30]);
					}

					if (has_ap_wep || has_sta_wep) {
						crypto_modes.push(['wep-open',   _('WEP Open System'), 11]);
						crypto_modes.push(['wep-shared', _('WEP Shared Key'),  10]);
					}

					if (has_ap_eap || has_sta_eap) {
						if (has_ap_eap192 || has_sta_eap192) {
							crypto_modes.push(['wpa3', 'WPA3-EAP', 33]);
							crypto_modes.push(['wpa3-mixed', 'WPA2-EAP/WPA3-EAP Mixed Mode', 32]);
						}

						crypto_modes.push(['wpa2', 'WPA2-EAP', 34]);
						crypto_modes.push(['wpa',  'WPA-EAP',  20]);
					}

					if (has_ap_owe || has_sta_owe) {
						crypto_modes.push(['owe', 'OWE', 1]);
					}

					encr.crypto_support = {
						'ap': {
							'wep-open': has_ap_wep || _('Requires hostapd with WEP support'),
							'wep-shared': has_ap_wep || _('Requires hostapd with WEP support'),
							'psk': has_hostapd || _('Requires hostapd'),
							'psk2': has_hostapd || _('Requires hostapd'),
							'psk-mixed': has_hostapd || _('Requires hostapd'),
							'sae': has_ap_sae || _('Requires hostapd with SAE support'),
							'sae-mixed': has_ap_sae || _('Requires hostapd with SAE support'),
							'wpa': has_ap_eap || _('Requires hostapd with EAP support'),
							'wpa2': has_ap_eap || _('Requires hostapd with EAP support'),
							'wpa3': has_ap_eap192 || _('Requires hostapd with EAP Suite-B support'),
							'wpa3-mixed': has_ap_eap192 || _('Requires hostapd with EAP Suite-B support'),
							'owe': has_ap_owe || _('Requires hostapd with OWE support')
						},
						'sta': {
							'wep-open': has_sta_wep || _('Requires wpa-supplicant with WEP support'),
							'wep-shared': has_sta_wep || _('Requires wpa-supplicant with WEP support'),
							'psk': has_supplicant || _('Requires wpa-supplicant'),
							'psk2': has_supplicant || _('Requires wpa-supplicant'),
							'psk-mixed': has_supplicant || _('Requires wpa-supplicant'),
							'sae': has_sta_sae || _('Requires wpa-supplicant with SAE support'),
							'sae-mixed': has_sta_sae || _('Requires wpa-supplicant with SAE support'),
							'wpa': has_sta_eap || _('Requires wpa-supplicant with EAP support'),
							'wpa2': has_sta_eap || _('Requires wpa-supplicant with EAP support'),
							'wpa3': has_sta_eap192 || _('Requires wpa-supplicant with EAP Suite-B support'),
							'wpa3-mixed': has_sta_eap192 || _('Requires wpa-supplicant with EAP Suite-B support'),
							'owe': has_sta_owe || _('Requires wpa-supplicant with OWE support')
						},
						'adhoc': {
							'wep-open': true,
							'wep-shared': true,
							'psk': has_supplicant || _('Requires wpa-supplicant'),
							'psk2': has_supplicant || _('Requires wpa-supplicant'),
							'psk-mixed': has_supplicant || _('Requires wpa-supplicant'),
						},
						'mesh': {
							'sae': has_sta_sae || _('Requires wpa-supplicant with SAE support')
						},
						'ahdemo': {
							'wep-open': true,
							'wep-shared': true
						},
						'wds': {
							'wep-open': true,
							'wep-shared': true
						}
					};

					encr.crypto_support['ap-wds'] = encr.crypto_support['ap'];
					encr.crypto_support['sta-wds'] = encr.crypto_support['sta'];

					encr.validate = function(section_id, value) {
						var modeopt = this.section.children.filter(function(o) { return o.option == 'mode' })[0],
						    modeval = modeopt.formvalue(section_id),
						    modetitle = modeopt.vallist[modeopt.keylist.indexOf(modeval)],
						    enctitle = this.vallist[this.keylist.indexOf(value)];

						if (value == 'none')
							return true;

						if (!L.isObject(this.crypto_support[modeval]) || !this.crypto_support[modeval].hasOwnProperty(value))
							return _('The selected %s mode is incompatible with %s encryption').format(modetitle, enctitle);

						return this.crypto_support[modeval][value];
					};
				}
				else if (hwtype == 'broadcom') {
					crypto_modes.push(['psk2',     'WPA2-PSK',                    33]);
					crypto_modes.push(['psk+psk2', 'WPA-PSK/WPA2-PSK Mixed Mode', 22]);
					crypto_modes.push(['psk',      'WPA-PSK',                     12]);
					crypto_modes.push(['wep-open',   _('WEP Open System'),        11]);
					crypto_modes.push(['wep-shared', _('WEP Shared Key'),         10]);
				}
				else if (hwtype == 'mtwifi') {
					encr.description = _('Wireless authentication and encryption mode. WPA2-PSK/WPA3-SAE Mixed or WPA3-SAE is recommended and required for Wi-Fi 7 MLO.');
					crypto_modes.push(['sae', 'WPA3-SAE', 31]);
					crypto_modes.push(['owe', 'OWE', 1]);
					if (band != '6g') {
						crypto_modes.push(['psk2', 'WPA2-PSK', 35]);
						crypto_modes.push(['psk', 'WPA-PSK', 12]);
						if (ifmode == 'ap') {
							crypto_modes.push(['sae-mixed', 'WPA2-PSK/WPA3-SAE Mixed Mode', 30]);
							crypto_modes.push(['psk-mixed', 'WPA-PSK/WPA2-PSK Mixed Mode', 22]);
						}
					}

					encr.validate = function(section_id, value) {
						if (band == '6g' && value != 'sae' && value != 'owe')
							return _('6 GHz band only supports WPA3-SAE or OWE.');
						return true;
					};
				}
				addMloManagedFieldGuard(encr, 'encryption', mloGroupName);

				if (!(hwtype == 'mtwifi' && band == '6g'))
					crypto_modes.push(['none',       _('No Encryption'),   0]);

				crypto_modes.sort(function(a, b) { return b[2] - a[2] });

				for (var i = 0; i < crypto_modes.length; i++) {
					var security_level = (crypto_modes[i][2] >= 30) ? _('strong security')
						: (crypto_modes[i][2] >= 20) ? _('medium security')
							: (crypto_modes[i][2] >= 10) ? _('weak security') : _('open network');

					encr.value(crypto_modes[i][0], '%s (%s)'.format(crypto_modes[i][1], security_level));
				}


				o = ss.taboption('encryption', form.Value, 'auth_server', _('Radius-Authentication-Server'));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.datatype = 'host(0)';

				o = ss.taboption('encryption', form.Value, 'auth_port', _('Radius-Authentication-Port'), _('Default %d').format(1812));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.datatype = 'port';

				o = ss.taboption('encryption', form.Value, 'auth_secret', _('Radius-Authentication-Secret'));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.password = true;

				o = ss.taboption('encryption', form.Value, 'acct_server', _('Radius-Accounting-Server'));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.datatype = 'host(0)';

				o = ss.taboption('encryption', form.Value, 'acct_port', _('Radius-Accounting-Port'), _('Default %d').format(1813));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.datatype = 'port';

				o = ss.taboption('encryption', form.Value, 'acct_secret', _('Radius-Accounting-Secret'));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.password = true;

				o = ss.taboption('encryption', form.Value, 'dae_client', _('DAE-Client'));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.datatype = 'host(0)';

				o = ss.taboption('encryption', form.Value, 'dae_port', _('DAE-Port'), _('Default %d').format(3799));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.datatype = 'port';

				o = ss.taboption('encryption', form.Value, 'dae_secret', _('DAE-Secret'));
				add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
				o.rmempty = true;
				o.password = true;


				o = ss.taboption('encryption', form.Value, '_wpa_key', _('Key'));
				if (hwtype == 'mtwifi')
					o.description = _('Wireless passphrase (8–63 ASCII characters or 64 hex characters). Must match identically across all bands when MLO is enabled.');
				o.depends('encryption', 'psk');
				o.depends('encryption', 'psk2');
				o.depends('encryption', 'psk+psk2');
				o.depends('encryption', 'psk-mixed');
				o.depends('encryption', 'sae');
				o.depends('encryption', 'sae-mixed');
				o.datatype = 'wpakey';
				o.rmempty = (hwtype == 'mtwifi') ? false : true;
				o.password = true;

				o.cfgvalue = function(section_id) {
					var key = uci.get('wireless', section_id, 'key');
					return /^[1234]$/.test(key) ? null : key;
				};

				o.write = function(section_id, value) {
					uci.set('wireless', section_id, 'key', value);
					uci.unset('wireless', section_id, 'key1');
					uci.unset('wireless', section_id, 'key2');
					uci.unset('wireless', section_id, 'key3');
					uci.unset('wireless', section_id, 'key4');
				};
				addMloManagedFieldGuard(o, 'key', mloGroupName);

				if (hwtype == 'mtwifi') {
					o = ss.taboption('encryption', form.Value, 'wpa_group_rekey', _('Group Key Rekey Interval'), _('Seconds (10-86400; 0 to disable; default 3600, disabled automatically for MLO)'));
					o.optional    = true;
					o.placeholder = 3600;
					o.value('', _('Auto (3600s / Disabled for MLO)'));
					o.value('0', _('Disable'));
					o.value('1800', '1800');
					o.value('3600', '3600');
					o.value('86400', '86400');
					o.datatype    = 'or(0, range(10, 86400))';
					add_dependency_permutations(o, { mode: ['ap'], encryption: ['psk', 'psk2', 'psk-mixed', 'sae', 'sae-mixed'] });
					addMloManagedFieldGuard(o, 'wpa_group_rekey', mloGroupName);
				}


				o = ss.taboption('encryption', form.ListValue, '_wep_key', _('Used Key Slot'));
				o.depends('encryption', 'wep-open');
				o.depends('encryption', 'wep-shared');
				o.value('1', _('Key #%d').format(1));
				o.value('2', _('Key #%d').format(2));
				o.value('3', _('Key #%d').format(3));
				o.value('4', _('Key #%d').format(4));

				o.cfgvalue = function(section_id) {
					var slot = +uci.get('wireless', section_id, 'key');
					return (slot >= 1 && slot <= 4) ? String(slot) : '';
				};

				o.write = function(section_id, value) {
					uci.set('wireless', section_id, 'key', value);
				};

				for (var slot = 1; slot <= 4; slot++) {
					o = ss.taboption('encryption', form.Value, 'key%d'.format(slot), _('Key #%d').format(slot));
					o.depends('encryption', 'wep-open');
					o.depends('encryption', 'wep-shared');
					o.datatype = 'wepkey';
					o.rmempty = true;
					o.password = true;

					o.write = function(section_id, value) {
						if (value != null && (value.length == 5 || value.length == 13))
							value = 's:%s'.format(value);
						uci.set('wireless', section_id, this.option, value);
					};
				}


				if (hwtype == 'mac80211') {

					// Probe 802.11k support
					o = ss.taboption('encryption', form.Flag, 'ieee80211k', _('802.11k'), _('Enables The 802.11k standard provides information to discover the best available access point'));
					o.depends({ mode: 'ap', encryption: 'wpa' });
					o.depends({ mode: 'ap', encryption: 'wpa2' });
					o.depends({ mode: 'ap-wds', encryption: 'wpa' });
					o.depends({ mode: 'ap-wds', encryption: 'wpa2' });
					o.depends({ mode: 'ap', encryption: 'psk' });
					o.depends({ mode: 'ap', encryption: 'psk2' });
					o.depends({ mode: 'ap', encryption: 'psk-mixed' });
					o.depends({ mode: 'ap-wds', encryption: 'psk' });
					o.depends({ mode: 'ap-wds', encryption: 'psk2' });
					o.depends({ mode: 'ap-wds', encryption: 'psk-mixed' });
					o.depends({ mode: 'ap', encryption: 'sae' });
					o.depends({ mode: 'ap', encryption: 'sae-mixed' });
					o.depends({ mode: 'ap-wds', encryption: 'sae' });
					o.depends({ mode: 'ap-wds', encryption: 'sae-mixed' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.Flag, 'rrm_neighbor_report', _('Enable neighbor report via radio measurements'));
					o.default = o.enabled;
					o.depends({ ieee80211k: '1' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.Flag, 'rrm_beacon_report', _('Enable beacon report via radio measurements'));
					o.default = o.enabled;
					o.depends({ ieee80211k: '1' });
					o.rmempty = true;
					// End of 802.11k options

					// Probe 802.11v support
					o = ss.taboption('encryption', form.Flag, 'ieee80211v', _('802.11v'), _('Enables 802.11v allows client devices to exchange information about the network topology,tating overall improvement of the wireless network.'));
					o.depends({ mode: 'ap', encryption: 'wpa' });
					o.depends({ mode: 'ap', encryption: 'wpa2' });
					o.depends({ mode: 'ap-wds', encryption: 'wpa' });
					o.depends({ mode: 'ap-wds', encryption: 'wpa2' });
					o.depends({ mode: 'ap', encryption: 'psk' });
					o.depends({ mode: 'ap', encryption: 'psk2' });
					o.depends({ mode: 'ap', encryption: 'psk-mixed' });
					o.depends({ mode: 'ap-wds', encryption: 'psk' });
					o.depends({ mode: 'ap-wds', encryption: 'psk2' });
					o.depends({ mode: 'ap-wds', encryption: 'psk-mixed' });
					o.depends({ mode: 'ap', encryption: 'sae' });
					o.depends({ mode: 'ap', encryption: 'sae-mixed' });
					o.depends({ mode: 'ap-wds', encryption: 'sae' });
					o.depends({ mode: 'ap-wds', encryption: 'sae-mixed' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.Flag, 'wnm_sleep_mode', _('extended sleep mode for stations'));
					o.default = o.enabled;
					o.depends({ ieee80211v: '1' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.Flag, 'bss_transition', _('BSS Transition Management'));
					o.default = o.enabled;
					o.depends({ ieee80211v: '1' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.ListValue, 'time_advertisement', _('Time advertisement'));
					o.depends({ ieee80211v: '1' });
					o.value('0', _('disabled'));
					o.value('2', _('UTC time at which the TSF timer is 0'));
					o.rmempty = true;

					o = ss.taboption('encryption', form.Value, 'time_zone', _('Local time zone as specified in 8.3 of IEEE Std 1003.1-2004'));
					o.depends({ time_advertisement: '2' });
					o.placeholder = 'UTC8';
					o.rmempty = true;
					// End of 802.11v options

					// Probe 802.11r support (and EAP support as a proxy for Openwrt)
					var has_80211r = L.hasSystemFeature('hostapd', '11r') || L.hasSystemFeature('hostapd', 'eap');

					o = ss.taboption('encryption', form.Flag, 'ieee80211r', _('802.11r Fast Transition'), _('Enables fast roaming among access points that belong to the same Mobility Domain'));
					add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
					if (has_80211r)
						add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['psk', 'psk2', 'psk-mixed', 'sae', 'sae-mixed'] });
					o.rmempty = true;

					o = ss.taboption('encryption', form.Value, 'nasid', _('NAS ID'), _('Used for two different purposes: RADIUS NAS ID and 802.11r R0KH-ID. Not needed with normal WPA(2)-PSK.'));
					add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
					o.depends({ ieee80211r: '1' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.Value, 'mobility_domain', _('Mobility Domain'), _('4-character hexadecimal ID'));
					o.depends({ ieee80211r: '1' });
					o.placeholder = '4f57';
					o.datatype = 'and(hexstring,length(4))';
					o.rmempty = true;

					o = ss.taboption('encryption', form.Value, 'reassociation_deadline', _('Reassociation Deadline'), _('time units (TUs / 1.024 ms) [1000-65535]'));
					o.depends({ ieee80211r: '1' });
					o.placeholder = '1000';
					o.datatype = 'range(1000,65535)';
					o.rmempty = true;

					o = ss.taboption('encryption', form.ListValue, 'ft_over_ds', _('FT protocol'));
					o.depends({ ieee80211r: '1' });
					o.value('0', _('FT over the Air'));
					o.value('1', _('FT over DS'));
					o.rmempty = true;

					o = ss.taboption('encryption', form.Flag, 'ft_psk_generate_local', _('Generate PMK locally'), _('When using a PSK, the PMK can be automatically generated. When enabled, the R0/R1 key options below are not applied. Disable this to use the R0 and R1 key options.'));
					o.depends({ ieee80211r: '1' });
					o.default = o.enabled;
					o.rmempty = false;

					o = ss.taboption('encryption', form.Value, 'r0_key_lifetime', _('R0 Key Lifetime'), _('minutes'));
					o.depends({ ieee80211r: '1' });
					o.placeholder = '10000';
					o.datatype = 'uinteger';
					o.rmempty = true;

					o = ss.taboption('encryption', form.Value, 'r1_key_holder', _('R1 Key Holder'), _('6-octet identifier as a hex string - no colons'));
					o.depends({ ieee80211r: '1' });
					o.placeholder = '00004f577274';
					o.datatype = 'and(hexstring,length(12))';
					o.rmempty = true;

					o = ss.taboption('encryption', form.Flag, 'pmk_r1_push', _('PMK R1 Push'));
					o.depends({ ieee80211r: '1' });
					o.placeholder = '0';
					o.rmempty = true;

					o = ss.taboption('encryption', form.DynamicList, 'r0kh', _('External R0 Key Holder List'), _('List of R0KHs in the same Mobility Domain. <br />Format: MAC-address,NAS-Identifier,128-bit key as hex string. <br />This list is used to map R0KH-ID (NAS Identifier) to a destination MAC address when requesting PMK-R1 key from the R0KH that the STA used during the Initial Mobility Domain Association.'));
					o.depends({ ieee80211r: '1' });
					o.rmempty = true;

					o = ss.taboption('encryption', form.DynamicList, 'r1kh', _('External R1 Key Holder List'), _ ('List of R1KHs in the same Mobility Domain. <br />Format: MAC-address,R1KH-ID as 6 octets with colons,128-bit key as hex string. <br />This list is used to map R1KH-ID to a destination MAC address when sending PMK-R1 key from the R0KH. This is also the list of authorized R1KHs in the MD that can request PMK-R1 keys.'));
					o.depends({ ieee80211r: '1' });
					o.rmempty = true;
					// End of 802.11r options

					o = ss.taboption('encryption', form.ListValue, 'eap_type', _('EAP-Method'));
					o.value('tls',  'TLS');
					o.value('ttls', 'TTLS');
					o.value('peap', 'PEAP');
					o.value('fast', 'FAST');
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });

					o = ss.taboption('encryption', form.Flag, 'ca_cert_usesystem', _('Use system certificates'), _("Validate server certificate using built-in system CA bundle,<br />requires the \"ca-bundle\" package"));
					o.enabled = '1';
					o.disabled = '0';
					o.default = o.disabled;
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });
					o.validate = function(section_id, value) {
						if (value == '1' && !L.hasSystemFeature('cabundle')) {
							return _("This option cannot be used because the ca-bundle package is not installed.");
						}
						return true;
					};

					o = ss.taboption('encryption', form.FileUpload, 'ca_cert', _('Path to CA-Certificate'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], ca_cert_usesystem: ['0'] });

					o = ss.taboption('encryption', form.Value, 'subject_match', _('Certificate constraint (Subject)'), _("Certificate constraint substring - e.g. /CN=wifi.mycompany.com<br />See `logread -f` during handshake for actual values"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });

					o = ss.taboption('encryption', form.DynamicList, 'altsubject_match', _('Certificate constraint (SAN)'), _("Certificate constraint(s) via Subject Alternate Name values<br />(supported attributes: EMAIL, DNS, URI) - e.g. DNS:wifi.mycompany.com"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });

					o = ss.taboption('encryption', form.DynamicList, 'domain_match', _('Certificate constraint (Domain)'), _("Certificate constraint(s) against DNS SAN values (if available)<br />or Subject CN (exact match)"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });

					o = ss.taboption('encryption', form.DynamicList, 'domain_suffix_match', _('Certificate constraint (Wildcard)'), _("Certificate constraint(s) against DNS SAN values (if available)<br />or Subject CN (suffix match)"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'] });

					o = ss.taboption('encryption', form.FileUpload, 'client_cert', _('Path to Client-Certificate'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['tls'] });

					o = ss.taboption('encryption', form.FileUpload, 'priv_key', _('Path to Private Key'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['tls'] });

					o = ss.taboption('encryption', form.Value, 'priv_key_pwd', _('Password of Private Key'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['tls'] });
					o.password = true;

					o = ss.taboption('encryption', form.ListValue, 'auth', _('Authentication'));
					o.value('PAP', 'PAP');
					o.value('CHAP', 'CHAP');
					o.value('MSCHAP', 'MSCHAP');
					o.value('MSCHAPV2', 'MSCHAPv2');
					o.value('EAP-GTC', 'EAP-GTC');
					o.value('EAP-MD5', 'EAP-MD5');
					o.value('EAP-MSCHAPV2', 'EAP-MSCHAPv2');
					o.value('EAP-TLS', 'EAP-TLS');
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['fast', 'peap', 'ttls'] });

					o.validate = function(section_id, value) {
						var eo = this.section.children.filter(function(o) { return o.option == 'eap_type' })[0],
						    ev = eo.formvalue(section_id);

						if (ev != 'ttls' && (value == 'PAP' || value == 'CHAP' || value == 'MSCHAP' || value == 'MSCHAPV2'))
							return _('This authentication type is not applicable to the selected EAP method.');

						return true;
					};

					o = ss.taboption('encryption', form.Flag, 'ca_cert2_usesystem', _('Use system certificates for inner-tunnel'), _("Validate server certificate using built-in system CA bundle,<br />requires the \"ca-bundle\" package"));
					o.enabled = '1';
					o.disabled = '0';
					o.default = o.disabled;
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });
					o.validate = function(section_id, value) {
						if (value == '1' && !L.hasSystemFeature('cabundle')) {
							return _("This option cannot be used because the ca-bundle package is not installed.");
						}
						return true;
					};

					o = ss.taboption('encryption', form.FileUpload, 'ca_cert2', _('Path to inner CA-Certificate'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'], ca_cert2_usesystem: ['0'] });

					o = ss.taboption('encryption', form.Value, 'subject_match2', _('Inner certificate constraint (Subject)'), _("Certificate constraint substring - e.g. /CN=wifi.mycompany.com<br />See `logread -f` during handshake for actual values"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });

					o = ss.taboption('encryption', form.DynamicList, 'altsubject_match2', _('Inner certificate constraint (SAN)'), _("Certificate constraint(s) via Subject Alternate Name values<br />(supported attributes: EMAIL, DNS, URI) - e.g. DNS:wifi.mycompany.com"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });

					o = ss.taboption('encryption', form.DynamicList, 'domain_match2', _('Inner certificate constraint (Domain)'), _("Certificate constraint(s) against DNS SAN values (if available)<br />or Subject CN (exact match)"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });

					o = ss.taboption('encryption', form.DynamicList, 'domain_suffix_match2', _('Inner certificate constraint (Wildcard)'), _("Certificate constraint(s) against DNS SAN values (if available)<br />or Subject CN (suffix match)"));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });

					o = ss.taboption('encryption', form.FileUpload, 'client_cert2', _('Path to inner Client-Certificate'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });

					o = ss.taboption('encryption', form.FileUpload, 'priv_key2', _('Path to inner Private Key'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });

					o = ss.taboption('encryption', form.Value, 'priv_key2_pwd', _('Password of inner Private Key'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], auth: ['EAP-TLS'] });
					o.password = true;

					o = ss.taboption('encryption', form.Value, 'identity', _('Identity'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['fast', 'peap', 'tls', 'ttls'] });

					o = ss.taboption('encryption', form.Value, 'anonymous_identity', _('Anonymous Identity'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['fast', 'peap', 'tls', 'ttls'] });

					o = ss.taboption('encryption', form.Value, 'password', _('Password'));
					add_dependency_permutations(o, { mode: ['sta', 'sta-wds'], encryption: ['wpa', 'wpa2', 'wpa3', 'wpa3-mixed'], eap_type: ['fast', 'peap', 'ttls'] });
					o.password = true;


					if (hwtype == 'mac80211') {
						// ieee802.11w options
						o = ss.taboption('encryption', form.ListValue, 'ieee80211w', _('802.11w Management Frame Protection'), _("Note: Some wireless drivers do not fully support 802.11w. E.g. mwlwifi may have problems"));
						o.value('0', _('Disabled'));
						o.value('1', _('Optional'));
						o.value('2', _('Required'));
						add_dependency_permutations(o, { mode: ['ap', 'ap-wds', 'sta', 'sta-wds'], encryption: ['owe', 'psk2', 'psk-mixed', 'sae', 'sae-mixed', 'wpa2', 'wpa3', 'wpa3-mixed'] });

						o.defaults = {
							'2': [{ encryption: 'sae' }, { encryption: 'owe' }, { encryption: 'wpa3' }, { encryption: 'wpa3-mixed' }],
							'1': [{ encryption: 'sae-mixed'}],
							'0': []
						};

						o.write = function(section_id, value) {
							if (value != this.default)
								return form.ListValue.prototype.write.call(this, section_id, value);
							else
								return form.ListValue.prototype.remove.call(this, section_id);
						};

						o = ss.taboption('encryption', form.Value, 'ieee80211w_max_timeout', _('802.11w maximum timeout'), _('802.11w Association SA Query maximum timeout'));
						o.depends('ieee80211w', '1');
						o.depends('ieee80211w', '2');
						o.datatype = 'uinteger';
						o.placeholder = '1000';
						o.rmempty = true;

						o = ss.taboption('encryption', form.Value, 'ieee80211w_retry_timeout', _('802.11w retry timeout'), _('802.11w Association SA Query retry timeout'));
						o.depends('ieee80211w', '1');
						o.depends('ieee80211w', '2');
						o.datatype = 'uinteger';
						o.placeholder = '201';
						o.rmempty = true;

						o = ss.taboption('encryption', form.Flag, 'wpa_disable_eapol_key_retries', _('Enable key reinstallation (KRACK) countermeasures'), _('Complicates key reinstallation attacks on the client side by disabling retransmission of EAPOL-Key frames that are used to install keys. This workaround might cause interoperability issues and reduced robustness of key negotiation especially in environments with heavy traffic load.'));
						add_dependency_permutations(o, { mode: ['ap', 'ap-wds'], encryption: ['psk2', 'psk-mixed', 'sae', 'sae-mixed', 'wpa2', 'wpa3', 'wpa3-mixed'] });

						if (L.hasSystemFeature('hostapd', 'wps') && L.hasSystemFeature('wpasupplicant')) {
							o = ss.taboption('encryption', form.Flag, 'wps_pushbutton', _('Enable WPS pushbutton, requires WPA(2)-PSK/WPA3-SAE'))
							o.enabled = '1';
							o.disabled = '0';
							o.default = o.disabled;
							o.depends('encryption', 'psk');
							o.depends('encryption', 'psk2');
							o.depends('encryption', 'psk-mixed');
							o.depends('encryption', 'sae');
							o.depends('encryption', 'sae-mixed');
						}
					}
				}
			});
		};

		s.handleRemove = function(section_id, radioNet, ev) {
			var radioName = radioNet.getWifiDeviceName();
			var ifmode = radioNet.getMode();
			var hwtype = uci.get('wireless', radioName, 'type');

			var mloGroup = uci.get('wireless', section_id, 'mlo_group');
			if (mloGroup)
				return showMloMessage(_('AP is managed by an MLO group'), _('Edit or dissolve MLO group "%s" before removing this AP. Group removal keeps its member APs.').format(mloGroup));

			if (hwtype == 'mtwifi' && ifmode == 'ap')
			{
				var wifi_sections = uci.sections('wireless', 'wifi-iface');
				var mbssid_num = 0;

				for (var i = 0; i < wifi_sections.length; i++) {
					if (wifi_sections[i].device == radioName && wifi_sections[i].mode == "ap")
						mbssid_num++;
				}

				if (mbssid_num <= 1)
					return ui.showModal(_('Wireless configuration error'), [
						E('p', _('At least one MBSSID needs to be reserved')),
						E('div', { 'class': 'right' },
						E('button', {
							'class': 'btn',
							'click': ui.hideModal
						}, _('Close')))
					]);
			}

			var apRow = document.querySelector('#cbi-wireless-wifi-device .cbi-section-table-row[data-sid="%s"]'.format(section_id));
			if (apRow)
				apRow.style.opacity = 0.5;
			return form.TypedSection.prototype.handleRemove.apply(this, [section_id, ev]);
		};

		s.handleScan = function(radioDev, ev) {
			var table = E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th col-2 middle center' }, _('Signal')),
					E('th', { 'class': 'th col-4 middle left' }, _('SSID')),
					E('th', { 'class': 'th col-2 middle center hide-xs' }, _('Channel')),
					E('th', { 'class': 'th col-2 middle left hide-xs' }, _('Mode')),
					E('th', { 'class': 'th col-3 middle left hide-xs' }, _('BSSID')),
					E('th', { 'class': 'th col-3 middle left' }, _('Encryption')),
					E('th', { 'class': 'th cbi-section-actions right' }, ' '),
				])
			]);

			var stop = E('button', {
				'class': 'btn',
				'click': L.bind(this.handleScanStartStop, this),
				'style': 'display:none',
				'data-state': 'stop'
			}, _('Stop refresh'));

			cbi_update_table(table, [], E('em', { class: 'spinning' }, _('Starting wireless scan...')));

			var md = ui.showModal(_('Join Network: Wireless Scan'), [
				table,
				E('div', { 'class': 'right' }, [
					stop,
					' ',
					E('button', {
						'class': 'btn',
						'click': L.bind(this.handleScanAbort, this)
					}, _('Dismiss'))
				])
			]);

			md.style.maxWidth = '90%';
			md.style.maxHeight = 'none';

			this.pollFn = L.bind(this.handleScanRefresh, this, radioDev, {}, table, stop);

			poll.add(this.pollFn, 15);
			poll.start();
		};

		s.handleScanRefresh = function(radioDev, scanCache, table, stop) {
			return radioDev.getScanList().then(L.bind(function(results) {
				var rows = [];

				for (var i = 0; i < results.length; i++)
					scanCache[results[i].bssid] = results[i];

				for (var k in scanCache)
					if (scanCache[k].stale)
						results.push(scanCache[k]);

				results.sort(function(a, b) {
					var diff = (b.quality - a.quality) || (a.channel - b.channel);

					if (diff)
						return diff;

					if (a.ssid < b.ssid)
						return -1;
					else if (a.ssid > b.ssid)
						return 1;

					if (a.bssid < b.bssid)
						return -1;
					else if (a.bssid > b.bssid)
						return 1;
				});

				for (var i = 0; i < results.length; i++) {
					var res = results[i],
					    qv = res.quality || 0,
					    qm = res.quality_max || 0,
					    q = (qv > 0 && qm > 0) ? Math.floor((100 / qm) * qv) : 0,
					    s = res.stale ? 'opacity:0.5' : '';

					rows.push([
						E('span', { 'style': s }, render_signal_badge(q, res.signal, res.noise)),
						E('span', { 'style': s }, (res.ssid != null) ? '%h'.format(res.ssid) : E('em', _('hidden'))),
						E('span', { 'style': s }, '%d'.format(res.channel)),
						E('span', { 'style': s }, '%h'.format(res.mode)),
						E('span', { 'style': s }, '%h'.format(res.bssid)),
						E('span', { 'style': s }, '%h'.format(network.formatWifiEncryption(res.encryption))),
						E('div', { 'class': 'right' }, E('button', {
							'class': 'cbi-button cbi-button-action important',
							'click': ui.createHandlerFn(this, 'handleJoin', radioDev, res)
						}, _('Join Network')))
					]);

					res.stale = true;
				}

				cbi_update_table(table, rows);

				stop.disabled = false;
				stop.style.display = '';
				stop.classList.remove('spinning');
			}, this));
		};

		s.handleScanStartStop = function(ev) {
			var btn = ev.currentTarget;

			if (btn.getAttribute('data-state') == 'stop') {
				poll.remove(this.pollFn);
				btn.firstChild.data = _('Start refresh');
				btn.setAttribute('data-state', 'start');
			}
			else {
				poll.add(this.pollFn);
				btn.firstChild.data = _('Stop refresh');
				btn.setAttribute('data-state', 'stop');
				btn.classList.add('spinning');
				btn.disabled = true;
			}
		};

		s.handleScanAbort = function(ev) {
			var md = dom.parent(ev.target, 'div[aria-modal="true"]');
			if (md) {
				md.style.maxWidth = '';
				md.style.maxHeight = '';
			}

			ui.hideModal();
			poll.remove(this.pollFn);

			this.pollFn = null;
		};

		s.handleJoinConfirm = function(radioDev, bss, form, ev) {
			var nameopt = L.toArray(form.lookupOption('name', '_new_'))[0],
			    passopt = L.toArray(form.lookupOption('password', '_new_'))[0],
			    ssidopt = L.toArray(form.lookupOption('ssid', '_new_'))[0],
			    bssidopt = L.toArray(form.lookupOption('bssid', '_new_'))[0],
			    zoneopt = L.toArray(form.lookupOption('zone', '_new_'))[0],
			    replopt = L.toArray(form.lookupOption('replace', '_new_'))[0],
			    nameval = (nameopt && nameopt.isValid('_new_')) ? nameopt.formvalue('_new_') : null,
			    passval = (passopt && passopt.isValid('_new_')) ? passopt.formvalue('_new_') : null,
			    ssidval = (ssidopt && ssidopt.isValid('_new_')) ? ssidopt.formvalue('_new_') : null,
			    bssidval = (bssidopt && bssidopt.isValid('_new_')) ? bssidopt.formvalue('_new_') : null,
			    zoneval = zoneopt ? zoneopt.formvalue('_new_') : null,
			    enc = L.isObject(bss.encryption) ? bss.encryption : null,
			    is_wep = (enc && Array.isArray(enc.wep)),
			    is_psk = (enc && Array.isArray(enc.wpa) && L.toArray(enc.authentication).filter(function(a) { return a == 'psk' }).length > 0),
			    is_sae = (enc && Array.isArray(enc.wpa) && L.toArray(enc.authentication).filter(function(a) { return a == 'sae' }).length > 0),
			    is_owe = (enc && L.toArray(enc.authentication).filter(function(a) { return a == 'owe' }).length > 0);

			if (nameval == null || (passopt && passval == null))
				return;

			var section_id = null;

			return this.map.save(function() {
				var wifi_sections = uci.sections('wireless', 'wifi-iface');
				var hwtype = radioDev.get('type');
				var replaced = (replopt.formvalue('_new_') == '1');

				if (replaced) {
					for (var i = 0; i < wifi_sections.length; i++)
						if (wifi_sections[i].device == radioDev.getName())
							uci.remove('wireless', wifi_sections[i]['.name']);
					wifi_sections = uci.sections('wireless', 'wifi-iface');
				}

				if (uci.get('wireless', radioDev.getName(), 'disabled') == '1') {
					for (var i = 0; i < wifi_sections.length; i++)
						if (wifi_sections[i].device == radioDev.getName())
							uci.set('wireless', wifi_sections[i]['.name'], 'disabled', '1');

					uci.unset('wireless', radioDev.getName(), 'disabled');
				}

				if (hwtype == 'mtwifi' && !replaced)
				{
					for (var i = 0; i < wifi_sections.length; i++) {
						if (wifi_sections[i].device == radioDev.getName() && wifi_sections[i].mode == "sta") {
							section_id = wifi_sections[i][".name"];
							uci.unset('wireless', section_id, 'disabled');
						}
					}
				}

				if (!section_id) {
					section_id = next_free_sid(wifi_sections.length);
					uci.add('wireless', 'wifi-iface', section_id);
					uci.set('wireless', section_id, 'device', radioDev.getName());
					uci.set('wireless', section_id, 'mode', (hwtype != 'mtwifi' && bss.mode == 'Ad-Hoc') ? 'adhoc' : 'sta');
				}
				uci.set('wireless', section_id, 'network', nameval);

				if (bss.ssid != null) {
					uci.set('wireless', section_id, 'ssid', bss.ssid);

					if (bssidval == '1')
						uci.set('wireless', section_id, 'bssid', bss.bssid);
				}
				else if (bss.bssid != null) {
					uci.set('wireless', section_id, 'bssid', bss.bssid);
				}

				if (ssidval != null)
					uci.set('wireless', section_id, 'ssid', ssidval);

				if (is_sae) {
					uci.set('wireless', section_id, 'encryption', 'sae');
					uci.set('wireless', section_id, 'key', passval);
				}
				else if (is_psk) {
					for (var i = enc.wpa.length - 1; i >= 0; i--) {
						if (enc.wpa[i] == 2) {
							uci.set('wireless', section_id, 'encryption', 'psk2');
							break;
						}
						else if (enc.wpa[i] == 1) {
							uci.set('wireless', section_id, 'encryption', 'psk');
							break;
						}
					}

					uci.set('wireless', section_id, 'key', passval);
				}
				else if (is_owe) {
					uci.set('wireless', section_id, 'encryption', 'owe');
				}
				else if (is_wep && hwtype != 'mtwifi') {
					uci.set('wireless', section_id, 'encryption', 'wep-open');
					uci.set('wireless', section_id, 'key', '1');
					uci.set('wireless', section_id, 'key1', passval);
				}
				else {
					uci.set('wireless', section_id, 'encryption', (hwtype == 'mtwifi' && radioDev.get('band') == '6g') ? 'owe' : 'none');
				}

				return network.addNetwork(nameval, { proto: 'dhcp' }).then(function(net) {
					firewall.deleteNetwork(net.getName());

					var zonePromise = zoneval
						? firewall.getZone(zoneval).then(function(zone) { return zone || firewall.addZone(zoneval) })
						: Promise.resolve();

					return zonePromise.then(function(zone) {
						if (zone)
							zone.addNetwork(net.getName());
					});
				});
			}).then(L.bind(function() {
				ui.showModal(null, E('p', { 'class': 'spinning' }, [ _('Loading data…') ]));

				return this.renderMoreOptionsModal(section_id);
			}, this));
		};

		s.handleJoin = function(radioDev, bss, ev) {
			poll.remove(this.pollFn);

			var m2 = new form.Map('wireless'),
			    s2 = m2.section(form.NamedSection, '_new_'),
			    enc = L.isObject(bss.encryption) ? bss.encryption : null,
			    hwtype = radioDev.get('type'),
			    is_wep = (hwtype != 'mtwifi' && enc && Array.isArray(enc.wep)),
			    is_psk = (enc && Array.isArray(enc.wpa) && L.toArray(enc.authentication).filter(function(a) { return a == 'psk' || a == 'sae' }).length > 0),
			    replace, passphrase, name, bssid, zone;

			var nameUsed = function(name) {
				var s = uci.get('network', name);
				if (s != null && s['.type'] != 'interface')
					return true;

				var net = (s != null) ? network.instantiateNetwork(name) : null;
				return (net != null && !net.isEmpty());
			};

			s2.render = function() {
				return Promise.all([
					{},
					this.renderUCISection('_new_')
				]).then(this.renderContents.bind(this));
			};

			if (bss.ssid == null) {
				name = s2.option(form.Value, 'ssid', _('Network SSID'), _('The correct SSID must be manually specified when joining a hidden wireless network'));
				name.rmempty = false;
			};

			replace = s2.option(form.Flag, 'replace', _('Replace wireless configuration'), _('Check this option to delete the existing networks from this radio.'));

			name = s2.option(form.Value, 'name', _('Name of the new network'), _('The allowed characters are: <code>A-Z</code>, <code>a-z</code>, <code>0-9</code> and <code>_</code>'));
			name.datatype = 'uciname';
			name.default = 'wwan';
			name.rmempty = false;
			name.validate = function(section_id, value) {
				if (nameUsed(value))
					return _('The network name is already used');

				return true;
			};

			for (var i = 2; nameUsed(name.default); i++)
				name.default = 'wwan%d'.format(i);

			if (is_wep || is_psk) {
				passphrase = s2.option(form.Value, 'password', is_wep ? _('WEP passphrase') : _('WPA passphrase'), _('Specify the secret encryption key here.'));
				passphrase.datatype = is_wep ? 'wepkey' : 'wpakey';
				passphrase.password = true;
				passphrase.rmempty = false;
			}

			if (bss.ssid != null) {
				bssid = s2.option(form.Flag, 'bssid', _('Lock to BSSID'), _('Instead of joining any network with a matching SSID, only connect to the BSSID <code>%h</code>.').format(bss.bssid));
				bssid.default = '0';
			}

			zone = s2.option(widgets.ZoneSelect, 'zone', _('Create / Assign firewall-zone'), _('Choose the firewall zone you want to assign to this interface. Select <em>unspecified</em> to remove the interface from the associated zone or fill out the <em>custom</em> field to define a new zone and attach the interface to it.'));
			zone.default = 'wan';

			return m2.render().then(L.bind(function(nodes) {
				ui.showModal(_('Joining Network: %q').replace(/%q/, '"%h"'.format(bss.ssid)), [
					nodes,
					E('div', { 'class': 'right' }, [
						E('button', {
							'class': 'btn',
							'click': ui.hideModal
						}, _('Cancel')), ' ',
						E('button', {
							'class': 'cbi-button cbi-button-positive important',
							'click': ui.createHandlerFn(this, 'handleJoinConfirm', radioDev, bss, m2)
						}, _('Submit'))
					])
				], 'cbi-modal').querySelector('[id="%s"] input[class][type]'.format((passphrase || name).cbid('_new_'))).focus();
			}, this));
		};

		s.handleAdd = function(radioDev, ev) {
			var hwtype = radioDev.get('type');

			if (hwtype == 'mtwifi')
			{
				var wifi_sections = uci.sections('wireless', 'wifi-iface');
				var totalApCount = 0;
				var activeApCount = 0;
				const max_mbssid_num = 16;
				const max_runtime_ap = 4;

				for (var i = 0; i < wifi_sections.length; i++) {
					var sec = wifi_sections[i];
					if (sec.device == radioDev.getName() && sec.mode == "ap") {
						totalApCount++;
						if (sec.disabled != '1')
							activeApCount++;
					}
				}

				if (totalApCount >= max_mbssid_num)
					return ui.showModal(_('Wireless configuration error'), [
						E('p', _('Maximum number of multiple SSIDs is %d.').format(max_mbssid_num)),
						E('p', _('Please delete the existing MBSSID and try again.')),
						E('div', { 'class': 'right' },
						E('button', {
							'class': 'btn',
							'click': ui.hideModal
						}, _('Close')))
					]);

				if (activeApCount >= max_runtime_ap)
					return ui.showModal(_('Unable to add more active AP Networks'), [
						E('p', _('Maximum number of enabled AP interfaces per radio is %d.').format(max_runtime_ap)),
						E('p', _('Please disable or remove an existing AP network before adding another active network.')),
						E('div', { 'class': 'right' },
						E('button', {
							'class': 'btn',
							'click': ui.hideModal
						}, _('Close')))
					]);
			}

			var section_id = next_free_sid(uci.sections('wireless', 'wifi-iface').length);

			uci.unset('wireless', radioDev.getName(), 'disabled');

			uci.add('wireless', 'wifi-iface', section_id);
			uci.set('wireless', section_id, 'device', radioDev.getName());
			uci.set('wireless', section_id, 'mode', 'ap');
			uci.set('wireless', section_id, 'ssid', 'ImmortalWrt');
			uci.set('wireless', section_id, 'encryption', (hwtype == 'mtwifi' && radioDev.get('band') == '6g') ? 'owe' : 'none');

			this.addedSection = section_id;
			return this.renderMoreOptionsModal(section_id);
		};

		o = s.option(form.DummyValue, '_badge');
		o.modalonly = false;
		o.textvalue = function(section_id) {
			var inst = this.section.lookupRadioOrNetwork(section_id),
			    node = E('div', { 'class': 'center' });

			if (inst.getWifiNetworks)
				node.appendChild(render_radio_badge(inst));
			else
				node.appendChild(render_network_badge(inst));

			return node;
		};

		o = s.option(form.DummyValue, '_stat');
		o.modalonly = false;
		o.textvalue = function(section_id) {
			var inst = this.section.lookupRadioOrNetwork(section_id);

			if (inst.getWifiNetworks)
				return render_radio_status(inst, this.section.wifis.filter(function(e) {
					return (e.getWifiDeviceName() == inst.getName());
				}));
			else
				return render_network_status(inst);
		};

		mloSection = m.section(form.TableSection, 'mlo_group', _('Explicit MLO groups'));
		mloSection.anonymous = true;
		mloSection.addremove = true;
		mloSection.nodescriptions = true;
		mloSection.actionstitle = _('Actions');

		function buildMloSectionDescription() {
			var capabilities = self.mloCapabilities,
			    supported = mloCapabilitiesEnabled(capabilities),
			    groups = getEffectiveUciSections(uci, 'wireless', 'mlo_group'),
			    ifaces = getEffectiveUciSections(uci, 'wireless', 'wifi-iface'),
			    inventory = getMloInventory(),
			    summary;

			if (!supported)
				summary = _('Explicit MLO group support is not advertised by the running driver. Group editing is unavailable; existing wireless settings are left untouched.');
			else if (groups.length >= +capabilities.group_limit)
				summary = _('Group up to %d same-chip EHT links per MLD. The backend limit of %d group(s) has been reached.').format(+capabilities.max_links, +capabilities.group_limit);
			else
				summary = _('Group up to %d same-chip EHT links per MLD (maximum %d group(s)).').format(+capabilities.max_links, +capabilities.group_limit);

			var legacy = ifaces.filter(function(iface) {
				return iface.mode == 'ap' && iface.mlo == '1' && !iface.mlo_group;
			});
			if (!legacy.length)
				return summary;

			return E([], [
				E('p', summary),
				E('div', [
					E('strong', _('Legacy MLO APs')),
					E('ul', { 'style': 'margin: 0.25rem 0 0 1.25rem;' }, legacy.map(function(iface) {
						var radio = inventory.byName[iface.device], peers = getMloLegacyPeers(iface, inventory);
						return E('li', '%s · %s%s'.format(
							mloRadioTitle(radio), iface.ssid || _('unnamed network'),
							peers.length ? _('; exact legacy peers: %s').format(peers.join(', ')) : _('; no exact legacy peer match')));
					}))
				])
			]);
		}

		var baseRenderMloContents = mloSection.renderContents;
		mloSection.renderContents = function(cfgsections, nodes) {
			this.description = buildMloSectionDescription();
			return baseRenderMloContents.apply(this, arguments);
		};

		o = mloSection.option(form.DummyValue, '_group', _('Group'));
		o.cfgvalue = function(section_id) {
			return uci.get('wireless', section_id, 'label') || section_id;
		};
		o.write = function() {};
		o.remove = function() {};

		o = mloSection.option(form.DummyValue, 'mlo_group_id', _('MLD ID'));
		o.cfgvalue = function(section_id) {
			return uci.get('wireless', section_id, 'mlo_group_id') || _('Invalid group ID');
		};
		o.write = function() {};
		o.remove = function() {};

		o = mloSection.option(form.DummyValue, '_summary', _('SSID / Encryption'));
		o.cfgvalue = function(section_id) {
			var members = getMloGroupRefs(section_id),
			    first = members[0];
			if (!first)
				return '-';
			var parts = [ first.ssid || _('unnamed network') ],
			    enc = first.encryption ? mloEncryptionLabel(first.encryption) : '';
			if (enc)
				parts.push(enc);
			if (members.some(function(iface) { return iface.hidden == '1'; }))
				parts.push(_('hidden'));
			return parts.join(' · ');
		};
		o.write = function() {};
		o.remove = function() {};

		o = mloSection.option(form.DummyValue, '_members', _('Member AP radios'));
		o.cfgvalue = function(section_id) {
			var inventory = getMloInventory(),
			    members = getMloGroupRefs(section_id),
			    titles = members.map(function(iface) {
					return '%s · %s'.format(mloRadioTitle(inventory.byName[iface.device]), iface['.name']);
				});
			return titles.length ? titles.join(', ') : _('No AP members');
		};
		o.write = function() {};
		o.remove = function() {};

		mloSection.renderSectionPlaceholder = function() {
			return E('em', _('No explicit MLO groups configured.'));
		};

		mloSection.renderRowActions = function(section_id) {
			var tdEl = E('td', {
				'class': 'td cbi-section-table-cell nowrap cbi-section-actions'
			}, E('div'));

			if (!mloCapabilitiesEnabled(self.mloCapabilities)) {
				dom.append(tdEl.lastElementChild, E('em', _('Read only')));
				return tdEl;
			}

			dom.append(tdEl.lastElementChild, [
				E('button', {
					'type': 'button',
					'title': _('Edit'),
					'class': 'btn cbi-button cbi-button-edit',
					'click': ui.createHandlerFn(self, function() {
						return openMloGroupEditor(section_id);
					}),
					'disabled': isReadonlyView || null
				}, [ _('Edit') ]),
				E('button', {
					'type': 'button',
					'title': _('Dissolve'),
					'class': 'btn cbi-button cbi-button-negative',
					'click': ui.createHandlerFn(self, function() {
						return dissolveMloGroup(section_id);
					}),
					'disabled': isReadonlyView || null
				}, [ _('Dissolve') ])
			]);

			return tdEl;
		};

		mloSection.renderSectionAdd = function(extra_class) {
			var capabilities = self.mloCapabilities,
			    supported = mloCapabilitiesEnabled(capabilities),
			    groups = getEffectiveUciSections(uci, 'wireless', 'mlo_group'),
			    canCreate = supported && groups.length < +capabilities.group_limit && groups.length < 16;

			if (!canCreate)
				return E([]);

			var createEl = E('div', { 'class': 'cbi-section-create' }),
			    inventory = getMloInventory(),
			    ifaces = getEffectiveUciSections(uci, 'wireless', 'wifi-iface'),
			    importPresets = getImportableLegacyMloGroups(inventory.radios, ifaces, capabilities);

			if (extra_class != null)
				createEl.classList.add(extra_class);

			createEl.appendChild(E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-add',
				'click': ui.createHandlerFn(self, function() {
					return openMloGroupEditor(null);
				}),
				'disabled': isReadonlyView || null
			}, [ _('Add MLO group') ]));

			importPresets.forEach(function(preset) {
				var btnLabel = importPresets.length > 1
					? _('Import legacy MLO APs (%s)').format(preset.ssid || preset.chip)
					: _('Import legacy MLO APs');
				dom.append(createEl, [ ' ', E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action',
					'click': ui.createHandlerFn(self, function(p) {
						return openMloGroupEditor(null, p);
					}, preset),
					'disabled': isReadonlyView || null
				}, [ btnLabel ]) ]);
			});

			return createEl;
		};

		let origSave = m.save;
		function validateStagedApCounts() {
			return getMtwifiApLimitError(
				getEffectiveUciSections(uci, 'wireless', 'wifi-device'),
				getEffectiveUciSections(uci, 'wireless', 'wifi-iface'));
		}
		function validateStagedMloGroups() {
			var groups = getEffectiveUciSections(uci, 'wireless', 'mlo_group'),
			    ifaces = getEffectiveUciSections(uci, 'wireless', 'wifi-iface'),
			    devices = getEffectiveUciSections(uci, 'wireless', 'wifi-device'),
			    groupNames = Object.create(null), idNames = Object.create(null), maxLinks = 3;

			if (mloCapabilitiesEnabled(self.mloCapabilities)) {
				maxLinks = +self.mloCapabilities.max_links;
				if (groups.length > +self.mloCapabilities.group_limit)
					return _('The backend currently allows up to %d explicit MLO group(s).').format(+self.mloCapabilities.group_limit);
			}

			for (var i = 0; i < groups.length; i++) {
				var group = groups[i], id = String(group.mlo_group_id || ''),
				    numericId = parseInt(id, 10);
				if (!/^(?:[1-9]|1[0-6])$/.test(id))
					return _('MLO group "%s" needs a group ID from 1 to 16.').format(group['.name']);
				if (mloCapabilitiesEnabled(self.mloCapabilities) && numericId > +self.mloCapabilities.group_limit)
					return _('MLO group ID %s is unavailable with the running driver.').format(id);
				if (idNames[id])
					return _('MLO group ID %s is used by both "%s" and "%s".').format(id, idNames[id], group['.name']);
				idNames[id] = group['.name'];
				groupNames[group['.name']] = true;
			}

			for (var j = 0; j < ifaces.length; j++) {
				var ref = ifaces[j].mlo_group;
				if (ref && !groupNames[ref])
					return _('AP "%s" references a missing MLO group "%s".').format(ifaces[j]['.name'], ref);
			}

			for (var i = 0; i < groups.length; i++) {
				var group = groups[i], members = ifaces.filter(function(iface) { return iface.mlo_group == group['.name']; });
				if (members.length < 2)
					return _('MLO group "%s" must have at least two AP members.').format(group['.name']);

				var seenDevices = Object.create(null), firstIdentity = null,
				    memberRadios = [], shared = members[0],
				    memberFields = [ 'ssid', 'encryption', 'key', 'wpa_group_rekey' ];
				for (var j = 0; j < members.length; j++) {
					var iface = members[j], identity = parseMloRadioIdentity(iface.device),
					    dev = devices.filter(function(item) { return item['.name'] == iface.device; })[0],
					    band = dev ? dev.band : (identity && (identity.subidx == '1' ? '2g' : identity.subidx == '3' ? '6g' : '5g'));
					if (iface.mode != 'ap' || iface.mlo == '1')
						return _('MLO group "%s" members must be AP interfaces without the legacy MLO flag.').format(group['.name']);
					if (!identity || !dev || dev.type != 'mtwifi')
						return _('MLO group "%s" has a member with an invalid MediaTek radio.').format(group['.name']);
					if (iface.disabled == '1' || dev.disabled == '1' || !/^EHT/.test(dev.htmode || ''))
						return _('MLO group "%s" needs enabled APs on enabled EHT radios.').format(group['.name']);
					if (seenDevices[iface.device])
						return _('MLO group "%s" has more than one AP on radio %s.').format(group['.name'], iface.device);
					seenDevices[iface.device] = true;
					if (firstIdentity && identity.chip != firstIdentity.chip)
						return _('MLO group "%s" members must belong to the same physical chip.').format(group['.name']);
					firstIdentity = firstIdentity || identity;
					memberRadios.push({ name: iface.device, band: band });
					for (var k = 0; k < memberFields.length; k++) {
						var field = memberFields[k];
						if (!mloManagedValueMatches(field, iface[field], shared[field]))
							return _('MLO group "%s" has different %s values. Edit shared settings in the Explicit MLO groups section.').format(group['.name'], field);
					}
					if (!sameMloList(iface.network, shared.network))
						return _('MLO group "%s" has different network assignments. Edit shared settings in the Explicit MLO groups section.').format(group['.name']);
					if (!mloManagedValueMatches('isolate', iface.isolate, shared.isolate) ||
						!mloManagedValueMatches('mlo_emlsr', iface.mlo_emlsr, shared.mlo_emlsr) ||
						!mloManagedValueMatches('mlo_t2lm', iface.mlo_t2lm, shared.mlo_t2lm))
						return _('MLO group "%s" has inconsistent client isolation or EMLSR/T2LM settings. Edit them in the Explicit MLO groups section.').format(group['.name']);
				}
				if (!isMloGroupTopologySupported(firstIdentity.index, memberRadios, maxLinks))
					return _('MLO group "%s" uses a radio combination not advertised for this hardware.').format(group['.name']);
			}

			return null;
		}
		m.save = function(cb, silent) {
			return origSave.call(this, function() {
				let err = validateStagedApCounts() || validateStagedMloGroups();
				if (err) {
					notifyDismissible(null, E('p', err), 'error');
					return Promise.reject(new Error(err));
				}

				return Promise.resolve(typeof(cb) === 'function' ? cb.apply(null, arguments) : null).then(function(res) {
					let postErr = validateStagedApCounts() || validateStagedMloGroups();
					if (postErr) {
						notifyDismissible(null, E('p', postErr), 'error');
						return Promise.reject(new Error(postErr));
					}
					return res;
				});
			}, silent);
		};

		return m.render().then(L.bind(function(m, nodes) {
			poll.add(L.bind(function() {
				var section_ids = m.children[0].cfgsections(),
				    leaseTask = L.resolveDefault(callLuciDHCPLeases(), {}),
				    neighborTask = L.resolveDefault(callClientNeighbors(), null),
				    networksTask = L.resolveDefault(network.getNetworks(), []),
				    tasks = [ network.getHostHints(), network.getWifiDevices() ];

				for (var i = 0; i < section_ids.length; i++) {
					var row = nodes.querySelector('#cbi-wireless-wifi-device .cbi-section-table-row[data-sid="%s"]'.format(section_ids[i])),
					    dsc = row ? row.querySelector('[data-name="_stat"]') : null,
					    btns = row ? row.querySelectorAll('.cbi-section-actions button') : null;

					if (!row || !dsc || !btns || !btns.length)
						continue;

					if (dsc.getAttribute('restart') == '') {
						dsc.setAttribute('restart', '1');
						tasks.push(
							callWirelessDown(section_ids[i])
								.then(function() { return callWirelessUp(section_ids[i]); })
								.catch(function(e) {
									notifyDismissible(null, E('p', e.message));
								})
						);
					}
					else if (dsc.getAttribute('restart') == '1') {
						dsc.removeAttribute('restart');
						btns[0].classList.remove('spinning');
						btns[0].disabled = false;
					}
				}

				return Promise.all(tasks)
					.then(L.bind(function(hosts_radios) {
						var tasks = [];

						for (var i = 0; i < hosts_radios[1].length; i++)
							tasks.push(hosts_radios[1][i].getWifiNetworks());

						return Promise.all(tasks).then(function(data) {
							hosts_radios[2] = [];

							for (var i = 0; i < data.length; i++)
								hosts_radios[2].push.apply(hosts_radios[2], data[i]);

							return hosts_radios;
						});
					}, network))
					.then(L.bind(function(hosts_radios_wifis) {
						var tasks = [];

						for (var i = 0; i < hosts_radios_wifis[2].length; i++)
							tasks.push(hosts_radios_wifis[2][i].getAssocList());

						return Promise.all([ Promise.all(tasks), leaseTask, neighborTask, networksTask ]).then(function(results) {
							var data = results[0];
							hosts_radios_wifis[3] = [];
							hosts_radios_wifis[4] = results[1] || {};
							hosts_radios_wifis[5] = results[2];
							hosts_radios_wifis[6] = results[3] || [];

							for (var i = 0; i < data.length; i++) {
								var wifiNetwork = hosts_radios_wifis[2][i],
								    radioDev = hosts_radios_wifis[1].filter(function(d) { return d.getName() == wifiNetwork.getWifiDeviceName() })[0];

								for (var j = 0; j < data[i].length; j++)
									hosts_radios_wifis[3].push(Object.assign({ radio: radioDev, network: wifiNetwork }, data[i][j]));
							}

							return hosts_radios_wifis;
						});
					}, network))
					.then(L.bind(this.poll_status, this, nodes));
			}, this), 5);

			var table = E('table', { 'class': 'table assoclist', 'id': 'wifi_assoclist_table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th nowrap' }, _('Network')),
					E('th', { 'class': 'th hide-xs' }, _('MAC address')),
					E('th', { 'class': 'th' }, _('Host')),
					E('th', { 'class': 'th' }, _('Signal / Noise')),
					E('th', { 'class': 'th' }, _('RX Rate / TX Rate')),
					E('th', { 'class': 'th' }, _('Uptime'))
				])
			]);

			cbi_update_table(table, [], E('em', { 'class': 'spinning' }, _('Collecting data...')))

			// Form re-rendering replaces the map's children after every save.
			return E([
				nodes,
				E('div', { 'class': 'cbi-section' }, [
					E('h3', _('Associated Stations')),
					table
				])
			]);
		}, this, m));
	},

	handleReset: null
});
