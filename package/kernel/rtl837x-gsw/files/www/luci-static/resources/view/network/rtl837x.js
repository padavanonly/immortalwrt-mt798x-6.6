'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callRtl837xStatus = rpc.declare({
	object: 'rtl837x',
	method: 'get_status',
	expect: { '': {} }
});

var callRtl837xSfp = rpc.declare({
	object: 'rtl837x',
	method: 'get_sfp_info',
	expect: { '': {} }
});

var callRtl837xMibs = rpc.declare({
	object: 'rtl837x',
	method: 'get_mibs',
	expect: { '': {} }
});

var callRtl837xResetMibs = rpc.declare({
	object: 'rtl837x',
	method: 'reset_mibs',
	params: [ 'port' ],
	expect: { '': {} }
});

var callRtl837xCableDiag = rpc.declare({
	object: 'rtl837x',
	method: 'cable_diag',
	params: [ 'port', 'force' ],
	expect: { '': {} }
});

var callRtl837xL2Table = rpc.declare({
	object: 'rtl837x',
	method: 'get_l2_table',
	expect: { '': {} }
});

var callRtl837xFlushL2 = rpc.declare({
	object: 'rtl837x',
	method: 'flush_l2',
	expect: { '': {} }
});

var callRtl837xClearRldp = rpc.declare({
	object: 'rtl837x',
	method: 'clear_rldp',
	expect: { '': {} }
});

function formatBytes(valStr) {
	var n = Number(valStr || 0);
	if (!isFinite(n) || n < 0)
		return '0 B';
	if (n < 1024)
		return n.toFixed(0) + ' B';
	var units = [ 'KiB', 'MiB', 'GiB', 'TiB', 'PiB' ];
	var u = -1;
	while (n >= 1024 && u < units.length - 1) {
		n /= 1024;
		u++;
	}
	return n.toFixed(2) + ' ' + units[u];
}

function formatNum(valStr) {
	var n = Number(valStr || 0);
	if (!isFinite(n))
		return String(valStr || '0');
	return n.toLocaleString ? n.toLocaleString() : String(n);
}

function formatRateCompact(kbps) {
	var n = Number(kbps || 0);
	if (!isFinite(n) || n <= 0)
		return null;
	if (n >= 1000000 && (n % 1000000) === 0)
		return (n / 1000000) + 'G';
	if (n >= 1000 && (n % 1000) === 0)
		return (n / 1000) + 'M';
	return n + 'k';
}

function formatSpeed(speed, duplex) {
	if (!speed || speed === '')
		return '-';

	var s = String(speed).replace(/baseT.*/i, '');
	if (s === '10000')
		s = '10 Gbps';
	else if (s === '5000')
		s = '5 Gbps';
	else if (s === '2500')
		s = '2.5 Gbps';
	else if (s === '1000')
		s = '1 Gbps';
	else if (s === '100')
		s = '100 Mbps';
	else if (s === '10')
		s = '10 Mbps';
	else
		s = String(speed);

	if (duplex === 'full')
		s += ' ' + _('Full');
	else if (duplex === 'half')
		s += ' ' + _('Half');

	return s;
}

function isSfpPortNum(pNum, numPorts) {
	return (numPorts === 6 && pNum === 5) || (numPorts === 9 && pNum === 8);
}

function isCopperPortNum(pNum, cpuPort, numPorts) {
	return pNum !== cpuPort && !isSfpPortNum(pNum, numPorts) && pNum >= 0 && pNum < numPorts;
}

function parsePortList(str) {
	if (!str || !String(str).trim())
		return [];
	return String(str).trim().split(/[\s,]+/).filter(function(tok) {
		return tok !== '';
	});
}

function validatePortList(numPorts, section_id, value) {
	if (!value || !String(value).trim())
		return true;

	var seen = {};
	var tokens = parsePortList(value);
	for (var i = 0; i < tokens.length; i++) {
		if (!/^\d+$/.test(tokens[i]))
			return _('Ports must be space-separated port numbers (e.g. "1 2")');
		var p = parseInt(tokens[i], 10);
		if (p < 0 || p >= numPorts)
			return _('Port index %d is out of valid range (0-%d)').format(p, numPorts - 1);
		if (seen[p])
			return _('Duplicate port index %d').format(p);
		seen[p] = true;
	}

	return true;
}

function validateDynRouterPorts(numPorts, section_id, value) {
	if (!value || !String(value).trim())
		return true;

	var clean = String(value).trim().toLowerCase();
	if (clean === 'all' || clean === 'none')
		return true;

	return validatePortList(numPorts, section_id, value);
}

function validateTrunkPorts(numPorts, otherOptionName, section_id, value) {
	var valid = validatePortList(numPorts, section_id, value);
	if (valid !== true)
		return valid;

	if (!value || !String(value).trim())
		return true;

	var seen = {};
	parsePortList(value).forEach(function(tok) {
		seen[parseInt(tok, 10)] = true;
	});

	var otherOpt = this.section.getOption(otherOptionName);
	if (otherOpt) {
		var otherVal = otherOpt.formvalue(section_id);
		var otherTokens = parsePortList(otherVal);
		for (var j = 0; j < otherTokens.length; j++) {
			var op = parseInt(otherTokens[j], 10);
			if (seen[op])
				return _('Port %d cannot be assigned to both Trunk Group 0 and Trunk Group 1').format(op);
		}
	}

	return true;
}

function validateStormRate(section_id, value) {
	if (value == null || String(value).trim() === '')
		return true;

	var s = String(value).trim().toLowerCase();
	if (s === 'off' || s === '0')
		return true;

	var m = /^(\d+)(?:\s*(kbps|pps))?$/.exec(s);
	if (!m)
		return _('Enter "off" or "<rate> [kbps|pps]" (e.g. "10000 kbps" or "1000 pps")');

	var rate = Number(m[1]);
	var unit = m[2] || 'kbps';
	if (unit === 'pps') {
		if (rate < 1 || rate > 14880000)
			return _('PPS rate must be between 1 and 14880000');
	} else {
		if (rate < 16 || rate > 10000000)
			return _('Kbps rate must be between 16 and 10000000');
	}

	return true;
}

function setupBitmaskMultiValue(opt, bits) {
	var optionName = opt.option;
	bits.forEach(function(entry) {
		opt.value(String(entry[0]), entry[1]);
	});

	opt.optional = true;
	opt.rmempty = true;
	opt.placeholder = _('Default / Disabled');

	opt.cfgvalue = function(section_id) {
		var raw = uci.get('rtl837x', section_id, optionName);
		var mask = parseInt(raw, 10);
		if (!isFinite(mask) || mask < 0)
			mask = 0;
		var out = [];
		for (var i = 0; i < bits.length; i++) {
			var b = bits[i][0];
			if ((mask & b) === b)
				out.push(String(b));
		}
		return out;
	};

	opt.write = function(section_id, formvalue) {
		var arr = Array.isArray(formvalue) ? formvalue : parsePortList(formvalue);
		var mask = 0;
		for (var i = 0; i < arr.length; i++) {
			var v = parseInt(arr[i], 10);
			if (isFinite(v) && v > 0)
				mask |= v;
		}
		uci.set('rtl837x', section_id, optionName, String(mask));
	};

	opt.remove = function(section_id) {
		uci.set('rtl837x', section_id, optionName, '0');
	};
}

function updateMibTable(tableEl, mibData, statusMap, onResetPort) {
	if (!mibData || mibData.error || !Array.isArray(mibData.ports)) {
		cbi_update_table(tableEl, [], E('em', {},
			(mibData && mibData.error) ? mibData.error : _('Unable to read MIB counters')));
		return;
	}

	var rows = mibData.ports.map(function(p) {
		var c = p.counters || {};
		var rxBytesRaw = c.ifInOctets || '0';
		var txBytesRaw = c.ifOutOctets || '0';
		var rxPkts = formatNum(c.ifInUcastPkts || '0') + ' / ' +
		             formatNum(c.ifInMulticastPkts || '0') + ' / ' +
		             formatNum(c.ifInBroadcastPkts || '0');
		var txPkts = formatNum(c.ifOutUcastPkts || '0') + ' / ' +
		             formatNum(c.ifOutMulticastPkts || '0') + ' / ' +
		             formatNum(c.ifOutBroadcastPkts || '0');
		var pauseStr = formatNum(c.InPauseFrames || '0') + ' / ' + formatNum(c.OutPauseFrames || '0');
		var errs = Number(c.ifOutDiscards || 0) +
		           Number(c.RxUndersizedropPkts || 0) +
		           Number(c.RxFragments || 0) +
		           Number(c.RxJabbers || 0) +
		           Number(c.TxCollisions || 0);

		var linkUp = statusMap[p.port] && statusMap[p.port].link === 'up';
		var portCell = E('span', { 'style': 'white-space: nowrap;' }, [
			E('img', {
				'src': L.resource('icons/port_%s.svg').format(linkUp ? 'up' : 'down'),
				'alt': linkUp ? 'up' : 'down',
				'style': 'vertical-align: middle; width: 14px; height: 14px; margin-right: 4px;'
			}),
			E('strong', {}, 'P' + p.port),
			' · ' + (p.name || (_('Port') + ' ' + p.port))
		]);

		var resetBtn = E('button', {
			'type': 'button',
			'class': 'cbi-button cbi-button-reset',
			'click': function() { onResetPort(p.port, resetBtn); }
		}, _('Reset'));

		return [
			portCell,
			E('span', { 'title': formatNum(rxBytesRaw) + ' B' }, formatBytes(rxBytesRaw)),
			E('span', { 'title': formatNum(txBytesRaw) + ' B' }, formatBytes(txBytesRaw)),
			rxPkts,
			txPkts,
			pauseStr,
			String(errs),
			resetBtn
		];
	});

	cbi_update_table(tableEl, rows, E('em', {}, _('Unable to read MIB counters')));
}

function formatSdsModeShort(mode) {
	switch (mode) {
	case '10gbase-r':
	case '10g-kr':
		return '10GBASE-R';
	case '2500base-x':
		return '2500BASE-X';
	case 'hsgmii':
		return 'HiSGMII';
	case '1000base-x':
		return '1000BASE-X';
	case 'sgmii':
		return 'SGMII';
	case '100base-fx':
		return '100BASE-FX';
	case 'off':
		return 'OFF';
	case '10g-usxg':
		return '10G-USXGMII';
	case '10g-qxg':
		return '10G-QXGMII';
	case '8221b':
		return '8221B';
	case 'on':
		return 'ON';
	default:
		return mode ? String(mode) : '-';
	}
}

function updateSfpTables(sfpIdTableEl, sfpDdmTableEl, sfpNoteEl, sfp) {
	if (!sfp || !sfp.present) {
		sfpIdTableEl.style.display = 'none';
		sfpDdmTableEl.style.display = 'none';
		sfpNoteEl.textContent = '';
		sfpNoteEl.appendChild(E('em', {}, _('SFP+ module not present')));
		return;
	}

	if (sfp.readable === false) {
		sfpIdTableEl.style.display = 'none';
		sfpDdmTableEl.style.display = 'none';
		sfpNoteEl.textContent = '';
		sfpNoteEl.appendChild(E('span', { 'style': 'color: #d9534f;' },
			sfp.error || _('SFP+ module present, but EEPROM is unreadable')));
		return;
	}

	sfpNoteEl.textContent = '';
	sfpIdTableEl.style.display = '';

	var vendorText = sfp.vendor || '-';
	if (sfp.oui)
		vendorText += ' (' + sfp.oui + ')';

	var revDate = (sfp.rev && sfp.rev !== '-') ? sfp.rev : '';
	if (sfp.date && sfp.date !== '-')
		revDate = revDate ? (revDate + ' / ' + sfp.date) : sfp.date;
	if (!revDate)
		revDate = '-';

	var connText = sfp.connector || '-';
	if (sfp.media)
		connText += ' · ' + sfp.media;

	var brWl = sfp.bitrate || '-';
	if (sfp.wavelength && sfp.wavelength !== '0 nm')
		brWl += ' / ' + sfp.wavelength;

	cbi_update_table(sfpIdTableEl, [[
		vendorText,
		sfp.part || '-',
		revDate,
		sfp.serial || '-',
		connText,
		sfp.transceiver || '-',
		brWl,
		sfp.reach || '-'
	]]);

	if (sfp.ddm_supported) {
		sfpDdmTableEl.style.display = '';
		cbi_update_table(sfpDdmTableEl, [[
			sfp.calibration || '-',
			sfp.temperature || '-',
			sfp.voltage || '-',
			sfp.tx_bias || '-',
			sfp.tx_power || '-',
			sfp.rx_power || '-',
			sfp.status || 'OK',
			sfp.alarms || 'None'
		]]);
	} else {
		sfpDdmTableEl.style.display = 'none';
	}
}

function updateCableDiagTable(diagTableEl, diagData, statusMap) {
	if (!diagData) {
		diagTableEl.style.display = 'none';
		return;
	}

	diagTableEl.style.display = '';

	if (diagData.error) {
		cbi_update_table(diagTableEl, [], E('em', {}, diagData.error));
		return;
	}

	function fmtPair(st, len) {
		if (!st)
			return '-';
		return (len && len !== 'unknown') ? (st + ' (' + len + ')') : st;
	}

	var rows = (Array.isArray(diagData.ports) ? diagData.ports : [ diagData ]).map(function(r) {
		var pName = (statusMap[r.port] && statusMap[r.port].name) ? statusMap[r.port].name : (_('Port') + ' ' + r.port);
		return [
			'P' + r.port + ' · ' + pName,
			r.status || '-',
			fmtPair(r.pair_a, r.length_a),
			fmtPair(r.pair_b, r.length_b),
			fmtPair(r.pair_c, r.length_c),
			fmtPair(r.pair_d, r.length_d),
			r.message || '-'
		];
	});

	cbi_update_table(diagTableEl, rows);
}

function formatPortCsv(csv, statusMap) {
	if (!csv || csv === 'none' || String(csv).trim() === '')
		return _('None');
	return String(csv).split(',').map(function(tok) {
		var p = tok.trim();
		if (p === '')
			return null;
		var st = statusMap && statusMap[p];
		return (st && st.name) ? ('P' + p + ' · ' + st.name) : ('P' + p);
	}).filter(Boolean).join(', ') || _('None');
}

function formatDynAllowCsv(val, statusMap) {
	if (!val || String(val).trim() === '' || val === 'all')
		return _('All Ports');
	if (val === 'none')
		return _('None');
	return formatPortCsv(val, statusMap);
}

function updateL2Tables(fdbTblEl, igmpTblEl, l2CountEl, dynRouterEl, dynAllowEl, l2Data, statusMap, portFilter, queryText) {
	if (!l2Data || l2Data.error) {
		cbi_update_table(fdbTblEl, [], E('em', {}, (l2Data && l2Data.error) ? l2Data.error : _('Unable to read L2 MAC table')));
		cbi_update_table(igmpTblEl, [], E('em', {}, _('No active multicast groups')));
		l2CountEl.textContent = '-';
		dynRouterEl.textContent = '-';
		if (dynAllowEl)
			dynAllowEl.textContent = '-';
		return;
	}

	var entries = Array.isArray(l2Data.entries) ? l2Data.entries : [];
	var agingSec = l2Data.l2_aging || 300;
	var q = (queryText || '').trim().toLowerCase();
	var filtered = entries.filter(function(e) {
		if (portFilter !== '' && String(e.port) !== portFilter)
			return false;
		if (q) {
			var hay = [ e.mac, e.ip, e.hostname, e.port_name, String(e.vid) ].join(' ').toLowerCase();
			if (hay.indexOf(q) === -1)
				return false;
		}
		return true;
	});

	l2CountEl.textContent = _('Showing %d of %d MAC entries (Aging: %ds)').format(
		filtered.length, entries.length, agingSec);

	var fdbRows = filtered.map(function(e) {
		var ageCell = e.is_static ? '-' : E('span', {
			'title': '~' + Math.round((Number(e.age || 0) * agingSec) / 7) + 's'
		}, String(e.age != null ? e.age : 0) + ' / 7');
		return [
			E('code', {}, e.mac || '-'),
			e.ip || '-',
			e.hostname || '-',
			'P' + e.port + ' · ' + (e.port_name || (_('Port') + ' ' + e.port)),
			String(e.vid != null ? e.vid : 0),
			e.is_static ? E('strong', {}, _('Static')) : _('Dynamic'),
			ageCell
		];
	});

	cbi_update_table(fdbTblEl, fdbRows, E('em', {}, _('No matching MAC entries')));

	var dynText = formatPortCsv(l2Data.dyn_routers, statusMap);
	if (l2Data.dyn_routers && l2Data.dyn_routers !== 'none' && l2Data.dyn_timers && l2Data.dyn_timers !== 'none')
		dynText += ' (' + _('Timers') + ': ' + l2Data.dyn_timers + ')';
	dynRouterEl.textContent = dynText;
	if (dynAllowEl)
		dynAllowEl.textContent = formatDynAllowCsv(l2Data.dyn_allow, statusMap);
	var groups = Array.isArray(l2Data.igmp_groups) ? l2Data.igmp_groups : [];
	var igmpRows = groups.map(function(g) {
		return [
			g.group || '-',
			g.source || '*',
			(g.ports && g.ports !== 'none') ? formatPortCsv(g.ports, statusMap) : '-',
			g.asic ? _('Hardware ASIC') : _('Software')
		];
	});
	cbi_update_table(igmpTblEl, igmpRows, E('em', {}, _('No active multicast groups')));
}

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(callRtl837xStatus(), {}),
			L.resolveDefault(callRtl837xSfp(), {}),
			L.resolveDefault(callRtl837xMibs(), {}),
			L.resolveDefault(callRtl837xL2Table(), {}),
			L.resolveDefault(rpc.list('luci.sfp-info'), {})
		]);
	},

	render: function(data) {
		var statusData = data[0] || {};
		var sfpData = data[1] || {};
		var mibData = data[2] || {};
		var l2Data = data[3] || {};
		var hasSfpInfoApp = Boolean(data[4] && data[4]['luci.sfp-info']);
		var numPorts = (statusData && statusData.num_ports) ? Number(statusData.num_ports) : 6;
		var cpuPort = (statusData && statusData.cpu_port != null) ? Number(statusData.cpu_port) : 0;
		var maxIsoMask = (1 << numPorts) - 1;
		var chip = statusData.chip || 'RTL837x';
		var swName = statusData.switch || 'switch0';

		var statusMap = {};
		if (Array.isArray(statusData.ports)) {
			statusData.ports.forEach(function(p) {
				statusMap[p.port] = p;
			});
		}

		var speedModeLabels = {
			'auto': _('Auto (up to 2.5G)'),
			'2500': _('2.5G Full (AN)'),
			'1000': _('1G Full (AN)'),
			'100': _('100M Full'),
			'100h': _('100M Half'),
			'10': _('10M Full'),
			'10h': _('10M Half')
		};

		var sfpModeLabels = {
			'auto': _('Auto (By Module EEPROM)'),
			'10gbase-r': _('Forced 10GBASE-R (10G)'),
			'2500base-x': _('Forced 2500BASE-X (2.5G Fiber / Stick)'),
			'hsgmii': _('Forced HiSGMII (2.5G Copper / GPON)'),
			'1000base-x': _('Forced 1000BASE-X (1G Fiber / DAC)'),
			'sgmii': _('Forced SGMII (1G/100M/10M Copper SFP)'),
			'100base-fx': _('Forced 100BASE-FX (100M Fiber)'),
			'off': _('Disabled (SerDes Off & Laser Off)')
		};

		var sfpNwayLabels = {
			'default': _('Default (SDK Standard)'),
			'on': _('Enabled (Clause 37 AN)'),
			'off': _('Disabled (No In-Band AN)')
		};

		var m = new form.Map('rtl837x', _('RTL837x Switch'),
			_('Configure Realtek RTL8372/RTL8373 hardware switch features, manage L2 MAC bindings, inspect port MIB counters, SFP+ DDM diagnostics, and run copper RTCT cable diagnostics.'));
		m.tabbed = true;

		/* Tab 1: Port Configuration (GridSection + Tabbed Edit Modal) */
		var psec = m.section(form.GridSection, 'port', _('Port Configuration'));
		psec.anonymous = true;
		psec.addremove = false;
		psec.nodescriptions = true;

		psec.tab('general', _('General'));
		psec.tab('qos_storm', _('Bandwidth & Storm'));
		psec.tab('stp_iso', _('STP & Isolation'));

		psec.cfgsections = function() {
			return uci.sections('rtl837x', 'port').slice().sort(function(a, b) {
				return Number(a.port || 0) - Number(b.port || 0);
			}).map(function(sec) {
				return sec['.name'];
			});
		};

		psec.modaltitle = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var pName = uci.get('rtl837x', section_id, 'name') || (_('Port') + ' ' + pNum);
			return _('Port') + ' ' + pNum + ' (' + pName + ')';
		};

		var baseDummyRender = form.DummyValue.prototype.render;
		var baseFlagRender = form.Flag.prototype.render;
		var baseFlagRenderWidget = form.Flag.prototype.renderWidget;
		var baseFlagParse = form.Flag.prototype.parse;
		var baseListRender = form.ListValue.prototype.render;
		var baseListRenderWidget = form.ListValue.prototype.renderWidget;
		var baseListParse = form.ListValue.prototype.parse;
		var baseValueRenderWidget = form.Value.prototype.renderWidget;
		var baseValueParse = form.Value.prototype.parse;

		var o;
		o = psec.taboption('general', form.DummyValue, '_port', _('Port'));
		o.modalonly = false;
		o.cfgvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var pName = uci.get('rtl837x', section_id, 'name') || (_('Port') + ' ' + pNum);
			return 'P' + pNum + ' · ' + pName;
		};
		o.textvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var pName = uci.get('rtl837x', section_id, 'name') || (_('Port') + ' ' + pNum);
			return E('span', { 'style': 'white-space: nowrap;' }, [
				E('strong', {}, 'P' + pNum),
				' · ' + pName
			]);
		};

		o = psec.taboption('general', form.DummyValue, '_link', _('Live Status'));
		o.modalonly = false;
		o.cfgvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var st = statusMap[pNum];
			if (!st)
				return '-';
			if (st.admin_enable === 0)
				return _('Admin Down');
			return (st.link === 'up') ? (_('Link Up') + ' (' + formatSpeed(st.speed, st.duplex) + ')') : _('Link Down');
		};
		o.textvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var st = statusMap[pNum];
			if (!st)
				return '-';

			var tipParts = [];
			if (st.adv)
				tipParts.push(_('Local Adv') + ': ' + st.adv);
			if (st.lp_adv)
				tipParts.push(_('Partner Adv') + ': ' + st.lp_adv);
			if (st.eee_adv)
				tipParts.push(_('EEE Adv') + ': ' + st.eee_adv);
			if (st.eee_lp)
				tipParts.push(_('EEE LP') + ': ' + st.eee_lp);
			if (isCopperPortNum(pNum, cpuPort, numPorts))
				tipParts.push(_('EEE Active') + ': ' + (st.eee_active ? _('Yes') : _('No')));
			if (st.mac_limit > 0)
				tipParts.push(_('MAC Learning Limit') + ': ' + st.mac_limit);
			if (st.learned_macs != null)
				tipParts.push(_('Learned MACs') + ': ' + Number(st.learned_macs || 0));
			if (st.max_frame_size && Number(st.max_frame_size) < 16383)
				tipParts.push(_('Max Frame Size (MTU)') + ': ' + st.max_frame_size + ' B');
			if (st.rldp_loop === 1)
				tipParts.push(_('RLDP Loop') + ': ' + _('Yes'));
			if (st.unkn_v4mc_action && st.unkn_v4mc_action !== 'flood')
				tipParts.push(_('Unknown IPv4 Multicast') + ': ' + st.unkn_v4mc_action);

			if (st.admin_enable === 0) {
				return E('span', { 'style': 'white-space: nowrap;', 'title': tipParts.join('\n') || null }, [
					E('img', {
						'src': L.resource('icons/port_down.svg'),
						'alt': 'disabled',
						'style': 'vertical-align: middle; width: 16px; height: 16px; margin-right: 4px; opacity: 0.5;'
					}),
					E('em', {}, _('Admin Down'))
				]);
			}

			var up = (st.link === 'up');
			var text = up ? formatSpeed(st.speed, st.duplex) : _('Link Down');
			if (up && st.eee_active)
				text += ' · EEE';
			if (st.rldp_loop === 1)
				text += ' · LOOP!';
			return E('span', { 'style': 'white-space: nowrap;', 'title': tipParts.join('\n') || null }, [
				E('img', {
					'src': L.resource('icons/port_%s.svg').format(up ? 'up' : 'down'),
					'alt': up ? 'up' : 'down',
					'style': 'vertical-align: middle; width: 16px; height: 16px; margin-right: 4px;'
				}),
				text
			]);
		};

		o = psec.taboption('general', form.ListValue, 'speed_mode', _('Speed Mode'));
		Object.keys(speedModeLabels).forEach(function(k) {
			o.value(k, speedModeLabels[k]);
		});
		o.default = 'auto';
		o.rmempty = false;
		o.textvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (isSfpPortNum(pNum, numPorts)) {
				var cfgMode = uci.get('rtl837x', section_id, 'sfp_mode') || statusData.sds1_cfg_mode || 'auto';
				var nwayCfg = uci.get('rtl837x', section_id, 'sfp_nway') || statusData.sds1_nway || 'default';
				var label;

				if (cfgMode === 'off') {
					label = _('Disabled (Off)');
				} else if (cfgMode === 'auto') {
					if (statusData.sds1_auto_mode === 'unsupported')
						label = _('Auto (Unsupported: %s)').format(statusData.sds1_auto_iface || 'na');
					else if (statusData.sds1_active_mode && statusData.sds1_active_mode !== 'off')
						label = _('Auto (%s)').format(formatSdsModeShort(statusData.sds1_active_mode));
					else
						label = _('Auto (Idle)');
				} else {
					label = _('Forced %s').format(formatSdsModeShort(cfgMode));
				}

				if (cfgMode !== 'off' && cfgMode !== '10gbase-r' && cfgMode !== '100base-fx') {
					if (nwayCfg === 'off')
						label += ' · ' + _('AN Off');
					else if (nwayCfg === 'on')
						label += ' · ' + _('AN On');
				}
				return label;
			}
			if (!isCopperPortNum(pNum, cpuPort, numPorts))
				return _('SerDes');
			var cval = uci.get('rtl837x', section_id, 'speed_mode') || (statusMap[pNum] && statusMap[pNum].speed_mode) || 'auto';
			return speedModeLabels[cval] || cval;
		};
		o.render = function(option_index, section_id, in_table) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!in_table && isSfpPortNum(pNum, numPorts))
				return E([]);
			return baseListRender.apply(this, arguments);
		};
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isCopperPortNum(pNum, cpuPort, numPorts)) {
				return E('em', { 'class': 'cbi-value-description' },
					(pNum === cpuPort) ? _('Internal CPU SerDes') : _('Managed by SFP+ SerDes'));
			}
			return baseListRenderWidget.apply(this, arguments);
		};
		o.parse = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isCopperPortNum(pNum, cpuPort, numPorts))
				return Promise.resolve();
			return baseListParse.apply(this, arguments);
		};

		o = psec.taboption('general', form.Flag, 'eee', _('802.3az EEE'));
		o.editable = true;
		o.rmempty = false;

		o = psec.taboption('general', form.ListValue, 'flowcontrol', _('Flow Control'));
		o.value('', _('Default (Hardware)'));
		o.value('1', _('Enabled'));
		o.value('0', _('Disabled'));
		o.rmempty = true;
		o.textvalue = function(section_id) {
			var cval = uci.get('rtl837x', section_id, 'flowcontrol');
			if (cval === '1')
				return _('Enabled');
			if (cval === '0')
				return _('Disabled');
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var st = statusMap[pNum];
			if (st && st.flowcontrol != null)
				return st.flowcontrol ? _('Default (On)') : _('Default (Off)');
			return _('Default (Hardware)');
		};

		o = psec.taboption('general', form.Value, 'max_frame_size', _('Max Frame Size (MTU)'));
		o.modalonly = true;
		o.placeholder = '16383';
		o.datatype = 'range(1518, 16383)';
		o.rmempty = true;
		o.textvalue = function(section_id) {
			var cval = uci.get('rtl837x', section_id, 'max_frame_size');
			if (cval)
				return cval + ' B';
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var st = statusMap[pNum];
			return ((st && st.max_frame_size) ? st.max_frame_size : 16383) + ' B';
		};

		o = psec.taboption('qos_storm', form.DummyValue, '_qos_summary', _('Rate / Storm'));
		o.modalonly = false;
		o.cfgvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var st = statusMap[pNum] || {};
			var parts = [];
			var igr = uci.get('rtl837x', section_id, 'igr_rate');
			var egr = uci.get('rtl837x', section_id, 'egr_rate');
			var igrStr = formatRateCompact((igr != null && igr !== '') ? igr : st.igr_rate);
			var egrStr = formatRateCompact((egr != null && egr !== '') ? egr : st.egr_rate);
			if (igrStr)
				parts.push('In ' + igrStr);
			if (egrStr)
				parts.push('Out ' + egrStr);

			var storms = [];
			[
				[ 'storm_bcast_rate', 'B' ],
				[ 'storm_mcast_rate', 'M' ],
				[ 'storm_ucast_rate', 'UU' ],
				[ 'storm_umcast_rate', 'UM' ]
			].forEach(function(item) {
				var v = uci.get('rtl837x', section_id, item[0]);
				if (!v || v === '') {
					if (item[0] === 'storm_bcast_rate' && uci.get('rtl837x', section_id, 'storm_bcast') === '1')
						v = 'on';
					else
						v = st[item[0]] || 'off';
				}
				if (v && v !== 'off' && v !== '0')
					storms.push(item[1] + ':' + v);
			});
			if (storms.length > 0)
				parts.push(storms.join(' '));

			var u4act = uci.get('rtl837x', section_id, 'unkn_v4mc_action');
			if (u4act === 'default')
				u4act = '';
			if (!u4act && st.unkn_v4mc_action &&
			    st.unkn_v4mc_action !== (statusData.igmp_unknown_v4_action || 'flood'))
				u4act = st.unkn_v4mc_action;
			if (u4act)
				parts.push('UnknV4:' + u4act);

			return parts.length ? parts.join(' | ') : _('Unlimited');
		};

		o = psec.taboption('stp_iso', form.ListValue, 'stp_state', _('STP State'));
		o.value('0', _('0 - Disabled'));
		o.value('1', _('1 - Blocking'));
		o.value('2', _('2 - Learning'));
		o.value('3', _('3 - Forwarding'));
		o.default = '3';
		o.rmempty = false;

		/* Modal-only options — Tab: General */
		o = psec.taboption('general', form.Value, 'name', _('Name'));
		o.modalonly = true;
		o.rmempty = false;

		o = psec.taboption('general', form.DummyValue, '_sfp_serdes_live', _('Current SerDes1 Hardware State'));
		o.modalonly = true;
		o.render = function(option_index, section_id, in_table) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isSfpPortNum(pNum, numPorts))
				return E([]);
			return baseDummyRender.apply(this, arguments);
		};
		o.renderWidget = function() {
			var actStr = formatSdsModeShort(statusData.sds1_active_mode || 'off');
			var autoStr;
			if (statusData.sds1_auto_mode === 'unsupported')
				autoStr = _('Unsupported (%s)').format(statusData.sds1_auto_iface || 'na');
			else if (!statusData.sds1_auto_mode || statusData.sds1_auto_mode === 'none')
				autoStr = _('Empty / Not Present');
			else
				autoStr = formatSdsModeShort(statusData.sds1_auto_mode) + (statusData.sds1_auto_iface ? ' (' + statusData.sds1_auto_iface + ')' : '');

			var nwayAct = (statusData.sds1_nway_active === 1) ? _('Enabled') :
				((statusData.sds1_nway_active === 0) ? _('Disabled') : _('N/A'));

			var children = [
				E('span', {}, [
					E('strong', {}, _('Active') + ': '), actStr, ' · ',
					E('strong', {}, _('Auto Detected') + ': '), autoStr, ' · ',
					E('strong', {}, _('In-Band AN') + ': '), nwayAct
				])
			];
			if (hasSfpInfoApp) {
				children.push(' · ', E('a', { 'href': L.url('admin/status/sfp-info') }, _('SFP Info Details')));
			}
			return E('div', {}, children);
		};

		o = psec.taboption('general', form.ListValue, 'sfp_mode', _('SFP+ Speed / SerDes Mode'),
			_('Force SFP+ SerDes1 rate/protocol regardless of module EEPROM advertisement. Use 2500BASE-X or HiSGMII for 2.5G sticks/modules; Off shuts down SerDes1 and asserts TX_DISABLE.'));
		o.modalonly = true;
		Object.keys(sfpModeLabels).forEach(function(k) {
			o.value(k, sfpModeLabels[k]);
		});
		o.default = 'auto';
		o.rmempty = false;
		o.render = function(option_index, section_id, in_table) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isSfpPortNum(pNum, numPorts))
				return E([]);
			return baseListRender.apply(this, arguments);
		};
		o.parse = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isSfpPortNum(pNum, numPorts))
				return Promise.resolve();
			return baseListParse.apply(this, arguments);
		};

		o = psec.taboption('general', form.ListValue, 'sfp_nway', _('SFP+ In-Band Auto-Negotiation'),
			_('Control Clause 37 SerDes auto-negotiation for 1000BASE-X, 2500BASE-X, SGMII, and HiSGMII modes. Set to Disabled if a 2.5G GPON stick or forced fiber link fails to come up.'));
		o.modalonly = true;
		Object.keys(sfpNwayLabels).forEach(function(k) {
			o.value(k, sfpNwayLabels[k]);
		});
		o.default = 'default';
		o.rmempty = false;
		o.depends('sfp_mode', 'auto');
		o.depends('sfp_mode', '2500base-x');
		o.depends('sfp_mode', 'hsgmii');
		o.depends('sfp_mode', '1000base-x');
		o.depends('sfp_mode', 'sgmii');
		o.render = function(option_index, section_id, in_table) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isSfpPortNum(pNum, numPorts))
				return E([]);
			return baseListRender.apply(this, arguments);
		};
		o.parse = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isSfpPortNum(pNum, numPorts))
				return Promise.resolve();
			return baseListParse.apply(this, arguments);
		};

		o = psec.taboption('general', form.Flag, 'admin_enable', _('Port Enable'),
			_('Administratively enable or power down this copper PHY port.'));
		o.modalonly = true;
		o.default = '1';
		o.rmempty = false;
		o.render = function(option_index, section_id, in_table) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (isSfpPortNum(pNum, numPorts))
				return E([]);
			return baseFlagRender.apply(this, arguments);
		};
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isCopperPortNum(pNum, cpuPort, numPorts)) {
				return E('em', { 'class': 'cbi-value-description' },
					_('Fixed enabled on CPU / SFP+ port'));
			}
			return baseFlagRenderWidget.apply(this, arguments);
		};
		o.validate = function(section_id, value) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (pNum === cpuPort && value === '0')
				return _('CPU port cannot be administratively disabled');
			return true;
		};
		o.parse = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (!isCopperPortNum(pNum, cpuPort, numPorts))
				return Promise.resolve();
			return baseFlagParse.apply(this, arguments);
		};

		o = psec.taboption('general', form.DummyValue, '_phy_adv', _('Negotiation & EEE Details'));
		o.modalonly = true;
		o.cfgvalue = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			var st = statusMap[pNum];
			if (!isCopperPortNum(pNum, cpuPort, numPorts))
				return _('Not applicable (non-copper port)');
			if (!st)
				return '-';
			return [
				_('Local Adv') + ': ' + (st.adv || 'none'),
				_('Partner Adv') + ': ' + (st.lp_adv || 'none'),
				_('EEE Active') + ': ' + (st.eee_active ? _('Yes') : _('No')),
				_('EEE Adv') + ': ' + (st.eee_adv || 'none'),
				_('EEE LP') + ': ' + (st.eee_lp || 'none')
			].join(' · ');
		};

		/* Modal-only options — Tab: Bandwidth & Storm */
		function makePortBwRateOption(optName, title, desc) {
			var bo = psec.taboption('qos_storm', form.Value, optName, title, desc);
			bo.modalonly = true;
			bo.placeholder = '0';
			bo.default = '0';
			bo.datatype = 'range(0, 10000000)';
			bo.optional = true;
			bo.rmempty = true;
			bo.renderWidget = function(section_id, option_index, cfgvalue) {
				var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
				if (pNum === cpuPort)
					return E('em', { 'class': 'cbi-value-description' }, _('Not supported on CPU port'));
				return baseValueRenderWidget.apply(this, arguments);
			};
			bo.parse = function(section_id) {
				var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
				if (pNum === cpuPort)
					return Promise.resolve();
				return baseValueParse.apply(this, arguments);
			};
			bo.remove = function(section_id) {
				var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
				if (pNum !== cpuPort)
					uci.set('rtl837x', section_id, optName, '0');
			};
			return bo;
		}

		makePortBwRateOption('igr_rate', _('Ingress Rate Limit (kbps)'),
			_('Hardware ingress bandwidth cap in kbps (0 = unlimited, range 16-10000000).'));

		o = psec.taboption('qos_storm', form.Flag, 'igr_fc', _('Ingress Backpressure (FC)'),
			_('Pause frames when ingress rate approaches the limit instead of dropping packets immediately.'));
		o.modalonly = true;
		o.default = '0';
		o.rmempty = false;
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (pNum === cpuPort)
				return E('em', { 'class': 'cbi-value-description' }, _('Not supported on CPU port'));
			return baseFlagRenderWidget.apply(this, arguments);
		};
		o.parse = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (pNum === cpuPort)
				return Promise.resolve();
			return baseFlagParse.apply(this, arguments);
		};

		makePortBwRateOption('egr_rate', _('Egress Rate Limit (kbps)'),
			_('Hardware egress bandwidth cap in kbps (0 = unlimited, range 16-10000000).'));

		function makeStormOption(optName, title, desc, isBcast) {
			var so = psec.taboption('qos_storm', form.Value, optName, title, desc);
			so.modalonly = true;
			so.value('off', _('off'));
			so.value('1000 pps', '1000 pps');
			so.value('5000 pps', '5000 pps');
			so.value('10000 kbps', '10000 kbps');
			so.value('50000 kbps', '50000 kbps');
			so.value('100000 kbps', '100000 kbps');
			so.placeholder = 'off';
			so.default = 'off';
			so.optional = true;
			so.rmempty = true;
			so.validate = validateStormRate;
			if (isBcast) {
				so.cfgvalue = function(section_id) {
					var val = uci.get('rtl837x', section_id, 'storm_bcast_rate');
					if (val && val !== '')
						return val;
					return (uci.get('rtl837x', section_id, 'storm_bcast') === '1') ? '1000 pps' : 'off';
				};
				so.write = function(section_id, formvalue) {
					var clean = (formvalue != null && String(formvalue).trim() !== '') ? String(formvalue).trim() : 'off';
					if (clean === '0')
						clean = 'off';
					uci.set('rtl837x', section_id, 'storm_bcast_rate', clean);
					uci.set('rtl837x', section_id, 'storm_bcast', (clean.toLowerCase() === 'off') ? '0' : '1');
				};
				so.remove = function(section_id) {
					uci.set('rtl837x', section_id, 'storm_bcast_rate', 'off');
					uci.set('rtl837x', section_id, 'storm_bcast', '0');
				};
			} else {
				so.write = function(section_id, formvalue) {
					var clean = (formvalue != null && String(formvalue).trim() !== '') ? String(formvalue).trim() : 'off';
					if (clean === '0')
						clean = 'off';
					uci.set('rtl837x', section_id, optName, clean);
				};
				so.remove = function(section_id) {
					uci.set('rtl837x', section_id, optName, 'off');
				};
			}
			return so;
		}

		makeStormOption('storm_bcast_rate', _('Broadcast Storm Control'),
			_('Suppress excessive broadcast traffic ("off" or "<rate> [kbps|pps]").'), true);
		makeStormOption('storm_mcast_rate', _('Multicast Storm Control'),
			_('Suppress excessive multicast traffic ("off" or "<rate> [kbps|pps]").'), false);
		makeStormOption('storm_ucast_rate', _('Unknown Unicast Storm Control'),
			_('Suppress unknown destination unicast flooding ("off" or "<rate> [kbps|pps]").'), false);
		makeStormOption('storm_umcast_rate', _('Unknown Multicast Storm Control'),
			_('Suppress unregistered multicast flooding ("off" or "<rate> [kbps|pps]").'), false);

		o = psec.taboption('qos_storm', form.ListValue, 'unkn_v4mc_action', _('Unknown IPv4 Multicast Action'),
			_('Per-port lookup-miss behavior for unknown IPv4 multicast traffic when IGMP snooping is enabled.'));
		o.value('', _('Inherit Global'));
		o.value('flood', _('Flood'));
		o.value('drop', _('Drop (Recommended for IPTV WAN port)'));
		o.value('router', _('Forward to Router Ports only'));
		o.value('trap', _('Trap to CPU'));
		o.default = '';
		o.modalonly = true;
		o.rmempty = true;
		o.write = function(section_id, formvalue) {
			if (!formvalue || formvalue === 'default')
				uci.unset('rtl837x', section_id, 'unkn_v4mc_action');
			else
				uci.set('rtl837x', section_id, 'unkn_v4mc_action', formvalue);
		};
		o.remove = function(section_id) {
			uci.unset('rtl837x', section_id, 'unkn_v4mc_action');
		};

		/* Modal-only options — Tab: STP & Isolation */
		o = psec.taboption('stp_iso', form.Value, 'isolation', _('Port Isolation Mask'),
			_('Logical port bitmask permitted to receive traffic from this port (0 = unrestricted, 1 = CPU Port 0, 2 = Port 1, 4 = Port 2, etc.).'));
		o.value('0', _('0 - Unrestricted (All Ports)'));
		o.value('1', _('1 - CPU Only (Port 0)'));
		if (numPorts === 6)
			o.value('33', _('33 - CPU + SFP+ (Ports 0,5)'));
		o.placeholder = '0';
		o.datatype = 'range(0, ' + maxIsoMask + ')';
		o.modalonly = true;
		o.rmempty = false;

		o = psec.taboption('stp_iso', form.Value, 'mac_limit', _('MAC Learning Limit'),
			_('Maximum hardware MAC addresses learned on this port (0 = unlimited, range 1-4160).'));
		o.placeholder = '0';
		o.default = '0';
		o.datatype = 'range(0, 4160)';
		o.modalonly = true;
		o.rmempty = false;
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (pNum === cpuPort)
				return E('em', { 'class': 'cbi-value-description' }, _('Not supported on CPU port'));
			return baseValueRenderWidget.apply(this, arguments);
		};
		o.parse = function(section_id) {
			var pNum = parseInt(uci.get('rtl837x', section_id, 'port'), 10);
			if (pNum === cpuPort)
				return Promise.resolve();
			return baseValueParse.apply(this, arguments);
		};

		/* Tab 2: Global Settings */
		var s = m.section(form.NamedSection, 'global', 'rtl837x', _('Global Settings'));
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.DummyValue, '_chip', _('Switch Chip'));
		o.cfgvalue = function() {
			var info = chip + ' (' + swName + ') · ' + _('CPU Port: ') + cpuPort;
			if (statusData.chip_temp)
				info += ' · ' + _('Temperature: ') + statusData.chip_temp;
			return info;
		};

		o = s.option(form.DummyValue, '_serdes', _('SerDes Mode'));
		o.cfgvalue = function() {
			var raw = statusData.serdes_mode || '-';
			if (!statusData.sds1_active_mode)
				return raw;
			var sds1Desc = formatSdsModeShort(statusData.sds1_active_mode);
			var tags = [];
			if (statusData.sds1_cfg_mode && statusData.sds1_cfg_mode !== 'auto')
				tags.push(_('Forced') + ': ' + formatSdsModeShort(statusData.sds1_cfg_mode));
			else
				tags.push(_('Auto'));
			if (statusData.sds1_nway_active === 1)
				tags.push(_('AN On'));
			else if (statusData.sds1_nway_active === 0)
				tags.push(_('AN Off'));
			return raw + ' (SFP+: ' + sds1Desc + ' [' + tags.join(', ') + '])';
		};

		o = s.option(form.DummyValue, '_vlan_summary', _('Active VLANs'));
		o.cfgvalue = function() {
			return statusData.vlan_summary || 'none';
		};

		o = s.option(form.ListValue, 'led_mode', _('Switch LED Mode'));
		o.value('0', _('Normal (64ms)'));
		o.value('1', _('Off (Stealth)'));
		o.value('2', _('Slow Blink (512ms)'));
		o.value('3', _('Fast Blink (32ms)'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Flag, 'rldp_enable', _('Loop Detection (RLDP)'),
			_('Enable hardware Rapid Loop Detection Protocol across user ports.'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.DummyValue, '_rldp_status', _('RLDP Loop Status'));
		o.renderWidget = function() {
			var txtEl = E('span', {}, statusData.rldp_status || 'enabled=0 looped=none');
			var clrBtn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-reset',
				'style': 'margin-left: 0.75rem;',
				'click': function() {
					clrBtn.disabled = true;
					L.resolveDefault(callRtl837xClearRldp(), {}).then(function(res) {
						if (!res || !res.ok)
							ui.addNotification(null, E('p', {}, (res && res.error) ? res.error : _('Failed to clear RLDP loop status')), 'error');
						return L.resolveDefault(callRtl837xStatus(), {});
					}).then(function(st) {
						if (st && st.rldp_status) {
							statusData = st;
							txtEl.textContent = st.rldp_status;
						}
					}).finally(function() {
						clrBtn.disabled = false;
					});
				}
			}, _('Clear Loop State'));
			return E('div', { 'style': 'display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem;' }, [
				txtEl,
				clrBtn
			]);
		};

		o = s.option(form.Flag, 'igmp_snooping', _('IGMP Snooping'));
		o.rmempty = false;

		o = s.option(form.Flag, 'mld_snooping', _('MLD Snooping (IPv6)'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Flag, 'igmp_fast_leave', _('IGMP Fast Leave'));
		o.rmempty = false;

		o = s.option(form.Flag, 'igmp_bypass_local', _('Bypass Local Reserved Multicast'),
			_('Always flood link-local and service discovery groups (224.0.0.x, 224.0.1.x, 239.255.255.x, ff00::/8) such as mDNS, SSDP, and IPv6 NDP even when unknown multicast suppression is active.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.ListValue, 'igmp_unknown_v4_action', _('Unknown IPv4 Multicast Action (Global)'),
			_('Default lookup-miss action applied to all ports when IGMP snooping is enabled (can be overridden per port; forced to Flood when IGMP snooping is off).'));
		o.value('flood', _('Flood (Default)'));
		o.value('drop', _('Drop'));
		o.value('router', _('Forward to Router Ports only'));
		o.value('trap', _('Trap to CPU'));
		o.default = 'flood';
		o.rmempty = false;

		o = s.option(form.Value, 'igmp_dyn_router_ports', _('Allowed Dynamic Multicast Router Ports'),
			_('Logical ports permitted to dynamically learn multicast router role ("all", "none", or space-separated indices e.g. "0 4"). Already learned slots expire via hardware timer or on toggling IGMP snooping.'));
		o.placeholder = 'all';
		o.default = 'all';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			return validateDynRouterPorts(numPorts, section_id, value);
		};

		o = s.option(form.Value, 'igmp_router_ports', _('Static Multicast Router Ports'),
			_('Space-separated logical port indices (e.g. "0 5") permanently treated as upstream multicast router ports.'));
		o.placeholder = _('empty (dynamic discovery)');
		o.rmempty = true;
		o.validate = function(section_id, value) {
			return validatePortList(numPorts, section_id, value);
		};

		o = s.option(form.ListValue, 'igmp_report_fwd', _('IGMP Report/Leave Forwarding'),
			_('Where hardware forwards snooped IGMP Report/Leave control packets.'));
		o.value('router', _('Router Ports Only (Standard)'));
		o.value('router_adv', _('Router Ports (Advanced / Auto-Flood if None)'));
		o.value('all', _('All Ports'));
		o.default = 'router';
		o.rmempty = false;

		o = s.option(form.ListValue, 'igmp_v3_action', _('IGMPv3 Control Packet Handling'),
			_('Hardware action for IGMPv3 packets. RTL837x ASIC has limited IGMPv3 source-filter parsing; if using ASIC mode for IPTV, setting Force IGMP version = 2 on the upstream IPTV VLAN device (e.g. eth2.999) is recommended.'));
		o.value('flood', _('Flood (Default)'));
		o.value('asic', _('Hardware ASIC Snooping'));
		o.value('trap', _('Trap to CPU'));
		o.value('drop', _('Drop'));
		o.default = 'flood';
		o.rmempty = false;

		o = s.option(form.ListValue, 'mld_v2_action', _('MLDv2 Control Packet Handling'),
			_('Hardware action for IPv6 MLDv2 packets.'));
		o.value('flood', _('Flood (Default)'));
		o.value('asic', _('Hardware ASIC Snooping'));
		o.value('trap', _('Trap to CPU'));
		o.value('drop', _('Drop'));
		o.default = 'flood';
		o.rmempty = false;

		o = s.option(form.MultiValue, 'trunk_hash_mode', _('Link Aggregation Hash Mode'),
			_('Select packet header fields combined into the hardware LACP/trunk hash (leave empty for hardware fallback).'));
		setupBitmaskMultiValue(o, [
			[ 1, _('Bit 0 - Source Port (SPA)') ],
			[ 2, _('Bit 1 - Source MAC (SMAC)') ],
			[ 4, _('Bit 2 - Destination MAC (DMAC)') ],
			[ 8, _('Bit 3 - Source IP (SIP)') ],
			[ 16, _('Bit 4 - Destination IP (DIP)') ],
			[ 32, _('Bit 5 - L4 Source Port (SPORT)') ],
			[ 64, _('Bit 6 - L4 Destination Port (DPORT)') ]
		]);

		o = s.option(form.Value, 'trunk0_ports', _('Trunk Group 0 Member Ports'),
			_('Space-separated logical port indices (e.g. "1 2"), leave empty to disable.'));
		o.placeholder = _('empty (disabled)');
		o.rmempty = true;
		o.validate = validateTrunkPorts.bind(o, numPorts, 'trunk1_ports');

		o = s.option(form.Value, 'trunk1_ports', _('Trunk Group 1 Member Ports'),
			_('Space-separated logical port indices (e.g. "3 4"), leave empty to disable.'));
		o.placeholder = _('empty (disabled)');
		o.rmempty = true;
		o.validate = validateTrunkPorts.bind(o, numPorts, 'trunk0_ports');

		o = s.option(form.Value, 'l2_aging', _('L2 MAC Aging Time (seconds)'),
			_('Dynamic MAC table entry aging timer (1-13107 seconds, default 300).'));
		o.placeholder = '300';
		o.default = '300';
		o.datatype = 'range(1, 13107)';
		o.optional = true;
		o.rmempty = true;
		o.remove = function(section_id) {
			uci.set('rtl837x', section_id, 'l2_aging', '300');
		};

		o = s.option(form.MultiValue, 'dos_protect', _('Hardware DoS Protection'),
			_('Drop malformed L2/L3/L4 attack frames directly in switch hardware.'));
		setupBitmaskMultiValue(o, [
			[ 1, _('DA = SA Attack') ],
			[ 2, _('IPv4 Land Attack') ],
			[ 4, _('IPv6 Land Attack') ],
			[ 8, _('Blat Attack (SPORT = DPORT)') ],
			[ 16, _('TCP SYN+FIN Scan') ],
			[ 32, _('TCP Xmas Scan') ],
			[ 64, _('TCP NULL Scan') ],
			[ 128, _('TCP SYN Source Port < 1024') ],
			[ 256, _('TCP Short Header') ],
			[ 512, _('TCP Fragment Offset Error') ],
			[ 1024, _('ICMP Fragmented Packet') ]
		]);

		o = s.option(form.Flag, 'mirror_enable', _('Enable Port Mirroring'));
		o.default = '0';
		o.rmempty = false;

		var mirrorDestOpt = s.option(form.ListValue, 'mirror_dest', _('Mirror Destination Port'));
		mirrorDestOpt.depends('mirror_enable', '1');
		mirrorDestOpt.retain = true;
		mirrorDestOpt.default = '1';
		mirrorDestOpt.rmempty = false;
		for (var mi = 0; mi < numPorts; mi++) {
			var mpLabel = (statusMap[mi] && statusMap[mi].name) ? statusMap[mi].name : (_('Port') + ' ' + mi);
			mirrorDestOpt.value(String(mi), 'P' + mi + ' · ' + mpLabel);
		}

		o = s.option(form.Value, 'mirror_rx_ports', _('Mirror Source RX Ports'),
			_('Space-separated logical port indices whose ingress packets are copied to the monitor port.'));
		o.depends('mirror_enable', '1');
		o.retain = true;
		o.placeholder = _('e.g. "1 2"');
		o.rmempty = true;
		o.validate = function(section_id, value) {
			return validatePortList(numPorts, section_id, value);
		};

		o = s.option(form.Value, 'mirror_tx_ports', _('Mirror Source TX Ports'),
			_('Space-separated logical port indices whose egress packets are copied to the monitor port.'));
		o.depends('mirror_enable', '1');
		o.retain = true;
		o.placeholder = _('e.g. "1 2"');
		o.rmempty = true;
		o.validate = function(section_id, value) {
			return validatePortList(numPorts, section_id, value);
		};

		o = s.option(form.Flag, 'mirror_iso', _('Isolate Monitor Port'),
			_('Block normal switched forwarding out of the monitor destination port (not permitted when destination is CPU port).'));
		o.depends('mirror_enable', '1');
		o.retain = true;
		o.default = '0';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (value === '1') {
				var dest = mirrorDestOpt.formvalue(section_id);
				if (dest === String(cpuPort))
					return _('Cannot isolate normal forwarding when CPU port is the mirror destination');
			}
			return true;
		};

		/* Tab 3: Static MAC */
		var macSec = m.section(form.GridSection, 'static_mac', _('Static MAC'),
			_('Configure permanent hardware MAC-to-port bindings that survive dynamic aging and dynamic L2 table flushes.'));
		macSec.anonymous = true;
		macSec.addremove = true;
		macSec.nodescriptions = true;
		macSec.addbtntitle = _('Add Static MAC');

		o = macSec.option(form.Flag, 'enabled', _('Enabled'));
		o.editable = true;
		o.default = '1';
		o.rmempty = false;

		o = macSec.option(form.Value, 'mac', _('MAC Address'));
		o.datatype = 'macaddr';
		o.placeholder = '00:11:22:33:44:55';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (!value)
				return true;
			var parts = String(value).trim().split(':');
			if (parts.length === 6) {
				var first = parseInt(parts[0], 16);
				if (isFinite(first) && (first & 0x01) !== 0)
					return _('MAC address must be a unicast address');
			}
			return true;
		};

		o = macSec.option(form.Value, 'vid', _('VLAN ID'));
		o.datatype = 'range(0, 4094)';
		o.placeholder = '0';
		o.default = '0';
		o.rmempty = false;

		o = macSec.option(form.ListValue, 'port', _('Port'));
		for (var si = 0; si < numPorts; si++) {
			var spLabel = (statusMap[si] && statusMap[si].name) ? statusMap[si].name : (_('Port') + ' ' + si);
			o.value(String(si), 'P' + si + ' · ' + spLabel);
		}
		o.default = '1';
		o.rmempty = false;

		o = macSec.option(form.Value, 'comment', _('Description'));
		o.placeholder = _('optional');
		o.rmempty = true;

		/* Tab 4: MAC & Multicast Table (Read-only Live Hardware View) */
		var l2Sec = m.section(form.NamedSection, 'global', 'l2table', _('MAC & Multicast Table'));
		l2Sec.parse = function() { return Promise.resolve(); };
		l2Sec.render = function() {
			var portFilterEl = E('select', { 'class': 'cbi-input-select', 'style': 'width: auto;' }, [
				E('option', { 'value': '' }, _('All Ports'))
			]);
			for (var li = 0; li < numPorts; li++) {
				var lpLabel = (statusMap[li] && statusMap[li].name) ? statusMap[li].name : (_('Port') + ' ' + li);
				portFilterEl.appendChild(E('option', { 'value': String(li) }, 'P' + li + ' · ' + lpLabel));
			}

			var searchInputEl = E('input', {
				'type': 'text',
				'class': 'cbi-input-text',
				'placeholder': _('Filter MAC, IP, or Hostname...'),
				'style': 'width: 14em;'
			});

			var l2CountEl = E('span', { 'style': 'margin-left: 0.5rem;' });
			var dynRouterEl = E('span', {}, '-');
			var dynAllowEl = E('span', {}, '-');

			var fdbTbl = E('table', { 'class': 'table cbi-section-table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('MAC Address')),
					E('th', { 'class': 'th' }, _('IP Address')),
					E('th', { 'class': 'th' }, _('Hostname')),
					E('th', { 'class': 'th' }, _('Port')),
					E('th', { 'class': 'th' }, _('VLAN ID')),
					E('th', { 'class': 'th' }, _('Type')),
					E('th', { 'class': 'th' }, _('Age'))
				])
			]);

			var igmpTbl = E('table', { 'class': 'table cbi-section-table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Multicast Group')),
					E('th', { 'class': 'th' }, _('Source IP')),
					E('th', { 'class': 'th' }, _('Member Ports')),
					E('th', { 'class': 'th' }, _('Learned By'))
				])
			]);

			var applyFilter = function() {
				updateL2Tables(fdbTbl, igmpTbl, l2CountEl, dynRouterEl, dynAllowEl, l2Data, statusMap, portFilterEl.value, searchInputEl.value);
			};

			portFilterEl.addEventListener('change', applyFilter);
			searchInputEl.addEventListener('input', applyFilter);

			var refreshL2Btn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-action',
				'click': function() {
					refreshL2Btn.disabled = true;
					L.resolveDefault(callRtl837xL2Table(), {}).then(function(res) {
						l2Data = res || {};
						applyFilter();
					}).finally(function() {
						refreshL2Btn.disabled = false;
					});
				}
			}, _('Refresh'));

			var flushL2Btn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-reset',
				'click': function() {
					if (!window.confirm(_('Flush all dynamically learned MAC entries? Configured static MAC entries will be preserved.')))
						return;
					flushL2Btn.disabled = true;
					L.resolveDefault(callRtl837xFlushL2(), {}).then(function(res) {
						if (!res || !res.ok)
							ui.addNotification(null, E('p', {}, (res && res.error) ? res.error : _('Failed to flush L2 MAC table')), 'error');
						return L.resolveDefault(callRtl837xL2Table(), {});
					}).then(function(res) {
						l2Data = res || {};
						applyFilter();
					}).finally(function() {
						flushL2Btn.disabled = false;
					});
				}
			}, _('Flush Dynamic MACs'));

			applyFilter();

			return E('div', {
				'id': 'cbi-rtl837x-l2table',
				'class': 'cbi-section',
				'data-tab': 'l2table',
				'data-tab-title': _('MAC & Multicast Table')
			}, [
				E('h3', {}, _('Hardware L2 MAC Address Table')),
				E('div', { 'class': 'cbi-section-descr' },
					_('Live switch FDB entries enriched with DHCP lease and ARP IP/hostname information.')),
				E('div', { 'class': 'cbi-section-node' }, [
					E('div', { 'class': 'cbi-value cbi-value-last' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Filter & Actions')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('div', { 'class': 'control-group', 'style': 'display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center;' }, [
								portFilterEl,
								searchInputEl,
								refreshL2Btn,
								flushL2Btn,
								l2CountEl
							])
						])
					])
				]),
				fdbTbl,
				E('h3', { 'style': 'margin-top: 1.5rem;' }, _('IPv4 Multicast Groups & Router Ports')),
				E('div', { 'class': 'cbi-section-node' }, [
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Dynamic Router Ports')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('strong', {}, dynRouterEl)
						])
					]),
					E('div', { 'class': 'cbi-value cbi-value-last' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Allowed Dynamic Router Ports')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('strong', {}, dynAllowEl)
						])
					])
				]),
				igmpTbl
			]);
		};

		/* Tab 5: Port Statistics (MIB Counters) */
		var mibSec = m.section(form.NamedSection, 'global', 'mibs', _('Port Statistics'));
		mibSec.parse = function() { return Promise.resolve(); };
		mibSec.render = function() {
			var mibTbl = E('table', { 'class': 'table cbi-section-table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Port')),
					E('th', { 'class': 'th' }, _('RX Bytes')),
					E('th', { 'class': 'th' }, _('TX Bytes')),
					E('th', { 'class': 'th' }, _('RX Packets (U/M/B)')),
					E('th', { 'class': 'th' }, _('TX Packets (U/M/B)')),
					E('th', { 'class': 'th' }, _('Pause (In/Out)')),
					E('th', { 'class': 'th' }, _('Errors')),
					E('th', { 'class': 'th cbi-section-actions' }, _('Action'))
				])
			]);

			var refreshMibBtn = null;
			var resetAllMibBtn = null;

			var refreshMibs = function(btn) {
				if (btn) btn.disabled = true;
				return Promise.all([
					L.resolveDefault(callRtl837xStatus(), {}),
					L.resolveDefault(callRtl837xMibs(), {})
				]).then(function(res) {
					if (res[0] && Array.isArray(res[0].ports)) {
						statusData = res[0];
						statusMap = {};
						statusData.ports.forEach(function(p) {
							statusMap[p.port] = p;
						});
					}
					mibData = res[1] || {};
					updateMibTable(mibTbl, mibData, statusMap, resetPortMibs);
				}).finally(function() {
					if (btn) btn.disabled = false;
				});
			};

			var resetPortMibs = function(port, btn) {
				if (btn) btn.disabled = true;
				return L.resolveDefault(callRtl837xResetMibs(port), {}).then(function(res) {
					if (!res || !res.ok)
						ui.addNotification(null, E('p', {}, (res && res.error) ? res.error : _('Failed to reset MIB counters')), 'error');
					return refreshMibs();
				}).finally(function() {
					if (btn) btn.disabled = false;
				});
			};

			refreshMibBtn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-action',
				'click': function() { refreshMibs(refreshMibBtn); }
			}, _('Refresh MIBs'));

			resetAllMibBtn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-reset',
				'click': function() { resetPortMibs(null, resetAllMibBtn); }
			}, _('Reset All MIBs'));

			updateMibTable(mibTbl, mibData, statusMap, resetPortMibs);

			return E('div', {
				'id': 'cbi-rtl837x-mibs',
				'class': 'cbi-section',
				'data-tab': 'mibs',
				'data-tab-title': _('Port Statistics')
			}, [
				E('h3', {}, _('Port MIB Counters')),
				E('div', { 'class': 'cbi-section-descr' }, _('Hardware traffic and error counters per switch port.')),
				E('div', { 'class': 'cbi-section-node' }, [
					E('div', { 'class': 'cbi-value cbi-value-last' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Actions')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('div', { 'style': 'display: flex; gap: 0.5rem; flex-wrap: wrap;' }, [
								refreshMibBtn,
								resetAllMibBtn
							])
						])
					])
				]),
				mibTbl
			]);
		};

		/* Tab 6: SFP+ & Diagnostics */
		var diagSec = m.section(form.NamedSection, 'global', 'diagnostics', _('SFP+ & Diagnostics'));
		diagSec.parse = function() { return Promise.resolve(); };
		diagSec.render = function() {
			var sfpNoteEl = E('span', { 'style': 'margin-left: 0.75rem;' });
			var sfpSerdesEl = E('div', { 'class': 'cbi-value-description', 'style': 'margin-top: 0.35rem;' });

			var updateSdsSummary = function(st) {
				sfpSerdesEl.textContent = '';
				if (!st || !st.sds1_active_mode)
					return;
				var cfgText = (!st.sds1_cfg_mode || st.sds1_cfg_mode === 'auto') ?
					_('Auto') : (_('Forced') + ': ' + formatSdsModeShort(st.sds1_cfg_mode));
				var actText = formatSdsModeShort(st.sds1_active_mode);
				var autoText;
				if (st.sds1_auto_mode === 'unsupported')
					autoText = _('Unsupported (%s)').format(st.sds1_auto_iface || 'na');
				else if (!st.sds1_auto_mode || st.sds1_auto_mode === 'none')
					autoText = _('Empty / Not Present');
				else
					autoText = formatSdsModeShort(st.sds1_auto_mode);
				var nwayText = (st.sds1_nway_active === 1) ? _('On') :
					((st.sds1_nway_active === 0) ? _('Off') : _('N/A'));
				var nodes = [
					E('strong', {}, _('SerDes1 Mode') + ': '),
					_('Configured') + ': ' + cfgText + ' · ' +
					_('Active') + ': ' + actText + ' · ' +
					_('Auto Detected') + ': ' + autoText + ' · ' +
					_('In-Band AN') + ': ' + nwayText
				];
				if (hasSfpInfoApp) {
					nodes.push(' · ', E('a', { 'href': L.url('admin/status/sfp-info') }, _('Full SFP Details')));
				}
				if (st.sds1_auto_mode === 'unsupported' && (!st.sds1_cfg_mode || st.sds1_cfg_mode === 'auto')) {
					nodes.push(E('div', { 'style': 'color: #d9534f; margin-top: 0.25rem;' },
						_('This module interface is unsupported in Auto mode (SerDes1 and TX laser remain off). You can select a forced SFP+ speed in Port Configuration.')));
				}
				sfpSerdesEl.appendChild(E('div', {}, nodes));
			};
			updateSdsSummary(statusData);
			var sfpIdTbl = E('table', { 'class': 'table', 'style': 'display: none;' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Vendor')),
					E('th', { 'class': 'th' }, _('Part Number')),
					E('th', { 'class': 'th' }, _('Rev / Date')),
					E('th', { 'class': 'th' }, _('Serial')),
					E('th', { 'class': 'th' }, _('Connector')),
					E('th', { 'class': 'th' }, _('Transceiver')),
					E('th', { 'class': 'th' }, _('Bitrate / Wavelength')),
					E('th', { 'class': 'th' }, _('Reach'))
				])
			]);

			var sfpDdmTbl = E('table', { 'class': 'table', 'style': 'display: none; margin-top: 0.5rem;' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Calibration')),
					E('th', { 'class': 'th' }, _('Temperature')),
					E('th', { 'class': 'th' }, _('Supply Voltage')),
					E('th', { 'class': 'th' }, _('TX Bias Current')),
					E('th', { 'class': 'th' }, _('TX Optical Power')),
					E('th', { 'class': 'th' }, _('RX Optical Power')),
					E('th', { 'class': 'th' }, _('Status')),
					E('th', { 'class': 'th' }, _('Alarms'))
				])
			]);

			var diagTbl = E('table', { 'class': 'table', 'style': 'display: none;' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Port')),
					E('th', { 'class': 'th' }, _('Result')),
					E('th', { 'class': 'th' }, _('Pair A (1-2)')),
					E('th', { 'class': 'th' }, _('Pair B (3-6)')),
					E('th', { 'class': 'th' }, _('Pair C (4-5)')),
					E('th', { 'class': 'th' }, _('Pair D (7-8)')),
					E('th', { 'class': 'th' }, _('Details'))
				])
			]);

			updateSfpTables(sfpIdTbl, sfpDdmTbl, sfpNoteEl, sfpData);

			var refreshSfpBtn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-action',
				'click': function() {
					refreshSfpBtn.disabled = true;
					Promise.all([
						L.resolveDefault(callRtl837xSfp(), {}),
						L.resolveDefault(callRtl837xStatus(), {})
					]).then(function(pair) {
						sfpData = pair[0] || {};
						if (pair[1] && pair[1].sds1_active_mode) {
							statusData = pair[1];
							updateSdsSummary(statusData);
						}
						updateSfpTables(sfpIdTbl, sfpDdmTbl, sfpNoteEl, sfpData);
					}).finally(function() {
						refreshSfpBtn.disabled = false;
					});
				}
			}, _('Refresh SFP+'));

			var portSelect = E('select', { 'class': 'cbi-input-select', 'style': 'width: auto;' }, [
				E('option', { 'value': '' }, _('All Ports'))
			]);
			for (var pi = 0; pi < numPorts; pi++) {
				var pLabel = (statusMap[pi] && statusMap[pi].name) ? statusMap[pi].name : (_('Port') + ' ' + pi);
				portSelect.appendChild(E('option', { 'value': String(pi) }, 'P' + pi + ' · ' + pLabel));
			}

			var forceCheckEl = E('input', {
				'type': 'checkbox',
				'id': 'cbi-rtl837x-rtct-force',
				'disabled': true
			});

			var syncForceCheckbox = function() {
				var v = portSelect.value;
				var sel = (v === '') ? null : parseInt(v, 10);
				var allow = (sel !== null && isCopperPortNum(sel, cpuPort, numPorts));
				forceCheckEl.disabled = !allow;
				if (!allow)
					forceCheckEl.checked = false;
			};

			portSelect.addEventListener('change', syncForceCheckbox);
			syncForceCheckbox();

			var forceLabelEl = E('label', {
				'for': 'cbi-rtl837x-rtct-force',
				'style': 'display: inline-flex; align-items: center; gap: 0.35rem; margin: 0 0.25rem;'
			}, [
				forceCheckEl,
				E('span', {}, _('Force test on active link'))
			]);

			var runDiagBtn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-action',
				'click': function() {
					var sel = portSelect.value === '' ? null : parseInt(portSelect.value, 10);
					var force = (sel !== null && forceCheckEl.checked && isCopperPortNum(sel, cpuPort, numPorts));
					if (force && !window.confirm(_('Running a forced TDR test will momentarily reset the PHY and drop link on port P%d. Continue?').format(sel)))
						return;
					runDiagBtn.disabled = true;
					diagTbl.style.display = '';
					cbi_update_table(diagTbl, [], E('em', {}, _('Running RTCT diagnostics...')));
					L.resolveDefault(callRtl837xCableDiag(sel, force ? true : false), {}).then(function(res) {
						updateCableDiagTable(diagTbl, res, statusMap);
					}).finally(function() {
						runDiagBtn.disabled = false;
					});
				}
			}, _('Run Cable Diagnostics'));

			return E('div', {
				'id': 'cbi-rtl837x-diagnostics',
				'class': 'cbi-section',
				'data-tab': 'diagnostics',
				'data-tab-title': _('SFP+ & Diagnostics')
			}, [
				E('h3', {}, _('SFP+ Optical Module & Cable Diagnostics (RTCT)')),
				E('div', { 'class': 'cbi-section-node' }, [
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('SFP+ Optical Module (DDM)')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('div', { 'style': 'display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem;' }, [
								refreshSfpBtn,
								sfpNoteEl
							]),
							sfpSerdesEl
						])
					]),
					E('div', { 'class': 'cbi-value cbi-value-last' }, [
						E('label', { 'class': 'cbi-value-title' }, _('RTCT Copper TDR Test')),
						E('div', { 'class': 'cbi-value-field' }, [
							E('div', { 'class': 'control-group', 'style': 'display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center;' }, [
								portSelect,
								forceLabelEl,
								runDiagBtn
							]),
							E('div', { 'class': 'cbi-value-description' },
								_('Active links report OK without interrupting traffic unless Force test is checked on a single copper port.'))
						])
					])
				]),
				sfpIdTbl,
				sfpDdmTbl,
				diagTbl
			]);
		};

		return m.render();
	}
});
