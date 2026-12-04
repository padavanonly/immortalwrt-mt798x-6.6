'use strict';
'require view';
'require rpc';
'require poll';
'require dom';

var callList = rpc.declare({
	object: 'luci.sfp-info',
	method: 'list',
	expect: { '': {} }
});

function extractResponse(data) {
	if (Array.isArray(data))
		return { modules: data, switchTemps: [], ethtoolVersion: null };

	var d = data || {};
	return {
		modules: Array.isArray(d.modules) ? d.modules :
			(Array.isArray(d.result) ? d.result : []),
		switchTemps: Array.isArray(d.switch_temps) ? d.switch_temps : [],
		ethtoolVersion: d.ethtool_version || null
	};
}

function mwToDbm(mw) {
	if (mw == null || mw <= 0)
		return null;

	return 10 * Math.log10(mw);
}

function fmtDate(code) {
	if (!code)
		return '-';

	var m = String(code).match(/^(\d{2})(\d{2})(\d{2})/);

	if (!m)
		return code;

	return '20' + m[1] + '-' + m[2] + '-' + m[3];
}

function fmtVal(val, unit, dec) {
	if (val == null || isNaN(val))
		return '-';

	return Number(val).toFixed(dec != null ? dec : 1) + (unit ? ' ' + unit : '');
}

function rangeTip(lo, hi, unit, dec) {
	if (lo == null && hi == null)
		return '';

	dec = dec != null ? dec : 1;
	var l = lo != null ? Number(lo).toFixed(dec) : '?';
	var h = hi != null ? Number(hi).toFixed(dec) : '?';

	return _('Range') + ': ' + l + ' - ' + h + (unit ? ' ' + unit : '');
}

function fmtReach(r) {
	if (!r)
		return '-';

	var parts = [];
	if (r.smf_km) parts.push(r.smf_km + ' km (SMF)');
	if (r.smf_m) parts.push(r.smf_m + ' m (SMF)');
	if (r.om4_m) parts.push(r.om4_m + ' m (OM4)');
	if (r.om3_m) parts.push(r.om3_m + ' m (OM3)');
	if (r.om2_m) parts.push(r.om2_m + ' m (OM2)');
	if (r.om1_m) parts.push(r.om1_m + ' m (OM1)');
	if (r.copper_m) parts.push(r.copper_m + ' m (' + _('Copper') + ')');

	return parts.length ? parts.join(', ') : '-';
}

function fmtSerdesNway(nway, active) {
	var base = nway || '-';
	if (active === 1)
		return base + ' (' + _('Active') + ')';
	if (active === 0)
		return base + ' (' + _('Inactive') + ')';
	return base;
}

function makeKvTable(rows) {
	var tbl = E('table', { 'class': 'table' });
	for (var i = 0; i < rows.length; i++) {
		var r = rows[i];
		if (r == null)
			continue;
		tbl.appendChild(E('tr', { 'class': 'tr cbi-rowstyle-' + ((i % 2) ? 2 : 1) }, [
			E('td', { 'class': 'td', 'style': 'width: 32%; font-weight: bold;' }, r[0]),
			E('td', { 'class': 'td' }, r[1])
		]));
	}
	return tbl;
}

function statusLabel(mod) {
	var items = [];
	var alarms = mod.alarms;
	var warnings = mod.warnings;

	var L = {
		'temp_high':     _('Temperature high'),
		'temp_low':      _('Temperature low'),
		'voltage_high':  _('Voltage high'),
		'voltage_low':   _('Voltage low'),
		'tx_bias_high':  _('TX bias high'),
		'tx_bias_low':   _('TX bias low'),
		'tx_power_high': _('TX power high'),
		'tx_power_low':  _('TX power low'),
		'rx_power_high': _('RX power high'),
		'rx_power_low':  _('RX power low')
	};

	if (mod.readable === false)
		items.push(E('span', { 'class': 'label notice' }, _('A0h Unreadable')));

	if (mod.unsupported_format)
		items.push(E('span', { 'class': 'label warning' }, _('Unsupported Format')));

	if (mod.los_mismatch)
		items.push(E('span', { 'class': 'label warning' }, _('LOS Mismatch')));

	if (mod.checksum && (!mod.checksum.cc_base_ok || !mod.checksum.cc_ext_ok))
		items.push(E('span', { 'class': 'label warning' }, _('Checksum Mismatch')));

	if (alarms) {
		for (var k in alarms) {
			if (alarms[k])
				items.push(E('span', { 'class': 'label notice' },
					L[k] || k.replace(/_/g, ' ')));
		}
	}

	if (warnings) {
		for (var w in warnings) {
			if (warnings[w])
				items.push(E('span', { 'class': 'label warning' },
					L[w] || w.replace(/_/g, ' ')));
		}
	}

	if (mod.hwmon_fallback)
		items.push(E('span', { 'class': 'label' }, _('HWMon Fallback')));

	if (items.length)
		return E('div', { 'style': 'display: flex; flex-wrap: wrap; gap: 4px;' }, items);

	return E('span', { 'class': 'label success' }, _('Normal'));
}

return view.extend({
	load: function() {
		return callList();
	},

	render: function(data) {
		var parsed = extractResponse(data);

		var banner = E('div', { 'class': 'cbi-section-descr', 'style': 'margin-bottom: 0.75rem;' });
		var tbl = E('table', { 'class': 'table cbi-section-table' }, [
			E('tr', { 'class': 'tr cbi-section-table-titles' }, [
				E('th', { 'class': 'th' }, _('Interface')),
				E('th', { 'class': 'th' }, _('Vendor')),
				E('th', { 'class': 'th' }, _('Type')),
				E('th', { 'class': 'th' }, _('Part Number')),
				E('th', { 'class': 'th' }, _('Date Code')),
				E('th', { 'class': 'th' }, _('Temperature')),
				E('th', { 'class': 'th' }, _('Voltage')),
				E('th', { 'class': 'th' }, _('Bias Current')),
				E('th', { 'class': 'th' }, _('TX Power')),
				E('th', { 'class': 'th' }, _('RX Power')),
				E('th', { 'class': 'th' }, _('Status'))
			])
		]);
		var detailsWrap = E('div', {});

		this._renderAll(banner, tbl, detailsWrap, parsed);

		var root = E('div', {}, [
			E('h2', {}, _('SFP / QSFP Transceiver Information')),
			banner,
			E('div', { 'class': 'cbi-section' }, [ tbl ]),
			detailsWrap
		]);

		var self = this;
		poll.add(function() {
			return callList().then(function(res) {
				self._renderAll(banner, tbl, detailsWrap, extractResponse(res));
			});
		}, 10);

		return root;
	},

	_renderAll: function(banner, tbl, detailsWrap, parsed) {
		this._populateBanner(banner, parsed.switchTemps, parsed.ethtoolVersion, parsed.modules);
		this._populateTable(tbl, parsed.modules);
		this._populateDetails(detailsWrap, parsed.modules);
	},

	_populateBanner: function(banner, switchTemps, ethVer, modules) {
		var nodes = [];

		if (switchTemps && switchTemps.length) {
			for (var i = 0; i < switchTemps.length; i++) {
				var st = switchTemps[i];
				nodes.push(E('strong', {}, _('Switch Temperature') + ' (' + st.dev + '): '));
				nodes.push(fmtVal(st.temp_c, '\u00b0C', 1));
				if (i + 1 < switchTemps.length || ethVer)
					nodes.push(' \u00b7 ');
			}
		}

		if (ethVer) {
			var maj = parseInt(String(ethVer).split('.')[0], 10);
			nodes.push(E('strong', {}, _('Parser') + ': '));
			nodes.push('ethtool ' + ethVer + ' (' + (maj >= 7 ? 'JSON' : 'hex') + ')');
		}

		if (!nodes.length && modules.length) {
			nodes.push(_('Detected modules') + ': ' + modules.length);
		}

		banner.style.display = nodes.length ? '' : 'none';
		dom.content(banner, nodes);
	},

	_populateTable: function(tbl, modules) {
		var rows = tbl.querySelectorAll('tr:not(.cbi-section-table-titles)');
		rows.forEach(function(r) {
			r.remove();
		});

		if (!modules.length) {
			tbl.appendChild(E('tr', { 'class': 'tr placeholder' }, [
				E('td', { 'class': 'td', 'colspan': '11' },
					E('em', {}, _('No SFP/QSFP modules detected.')))
			]));
			return;
		}

		for (var i = 0; i < modules.length; i++) {
			var row = this._renderRow(modules[i]);
			row.classList.add('cbi-rowstyle-' + ((i % 2) ? 2 : 1));
			tbl.appendChild(row);
		}
	},

	_renderRow: function(mod) {
		var d = mod.diagnostics || {};
		var thr = mod.thresholds || {};

		var typeParts = [];
		if (mod.identifier)
			typeParts.push(mod.identifier);
		if (mod.connector)
			typeParts.push(mod.connector);
		if (mod.media_type && mod.media_type !== 'Unknown')
			typeParts.push(mod.media_type);
		var typeText = typeParts.length ? typeParts.join(' ') : '-';
		if (mod.transceiver_type && mod.transceiver_type.length)
			typeText += ' \u00b7 ' + mod.transceiver_type.join(', ');
		if (mod.wavelength)
			typeText += ' (' + mod.wavelength + ' nm)';

		var ifaceChildren = [ E('strong', {}, mod.iface) ];
		if (mod.link) {
			var linkTxt = mod.link === 'up' ? _('Up') :
				(mod.link === 'admin_down' ? _('Admin Down') : _('Down'));
			if (mod.link === 'up' && mod.speed)
				linkTxt += ' ' + mod.speed + 'M';
			ifaceChildren.push(E('div', { 'style': 'font-size: 85%; opacity: 0.8;' }, linkTxt));
		}

		var tempTitle = rangeTip(thr.temp_low_c, thr.temp_high_c, '\u00b0C');
		var voltTitle = rangeTip(thr.voltage_low_v, thr.voltage_high_v, 'V', 3);
		var biasTitle = rangeTip(thr.tx_bias_low_ma, thr.tx_bias_high_ma, 'mA');
		var txTitle = rangeTip(mwToDbm(thr.tx_power_low_mw), mwToDbm(thr.tx_power_high_mw), 'dBm', 2);
		var rxTitle = rangeTip(mwToDbm(thr.rx_power_low_mw), mwToDbm(thr.rx_power_high_mw), 'dBm', 2);

		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td' }, ifaceChildren),
			E('td', { 'class': 'td' }, mod.vendor_name || '-'),
			E('td', { 'class': 'td' }, typeText),
			E('td', { 'class': 'td' }, mod.vendor_pn || '-'),
			E('td', { 'class': 'td' }, fmtDate(mod.date_code)),
			E('td', { 'class': 'td', 'title': tempTitle }, fmtVal(d.temperature_c, '\u00b0C', 1)),
			E('td', { 'class': 'td', 'title': voltTitle }, fmtVal(d.voltage_v, 'V', 3)),
			E('td', { 'class': 'td', 'title': biasTitle }, fmtVal(d.bias_current_ma, 'mA', 1)),
			E('td', { 'class': 'td', 'title': txTitle }, fmtVal(d.tx_power_dbm, 'dBm', 2)),
			E('td', { 'class': 'td', 'title': rxTitle }, fmtVal(d.rx_power_dbm, 'dBm', 2)),
			E('td', { 'class': 'td' }, statusLabel(mod))
		]);
	},

	_populateDetails: function(wrap, modules) {
		if (!modules.length) {
			dom.content(wrap, []);
			return;
		}

		var cards = [];
		for (var i = 0; i < modules.length; i++)
			cards.push(this._renderModuleCard(modules[i]));

		dom.content(wrap, cards);
	},

	_renderModuleCard: function(mod) {
		var children = [];
		var srcLabel = mod.source === 'swconfig' ? 'swconfig' :
			(mod.source === 'ethtool-json' ? 'ethtool JSON' :
				(mod.source === 'ethtool-hex' ? 'ethtool hex' : (mod.source || '-')));

		var hdrChildren = [
			mod.iface + ' (' + srcLabel + ')'
		];
		if (mod.source === 'swconfig') {
			hdrChildren.push(' \u2014 ');
			hdrChildren.push(E('a', {
				'href': L.url('admin/network/rtl837x'),
				'style': 'font-size: 85%; font-weight: normal;'
			}, _('Switch / SerDes1 Settings')));
		}
		children.push(E('h3', {}, hdrChildren));

		if (mod.readable === false) {
			children.push(E('div', { 'class': 'alert-message warning' },
				mod.error || _('Module detected, but failed to read A0h EEPROM.')));
		} else if (mod.unsupported_format) {
			children.push(E('div', { 'class': 'alert-message notice' },
				mod.error || _('Module EEPROM uses a non-SFF-8472 identifier.')));
		}

		if (mod.los_mismatch) {
			children.push(E('div', { 'class': 'alert-message warning' },
				_('Hardware RX_LOS GPIO state disagrees with EEPROM A2h RX_LOS status bit.')));
		}

		if (mod.checksum && (!mod.checksum.cc_base_ok || !mod.checksum.cc_ext_ok)) {
			var bad = [];
			if (!mod.checksum.cc_base_ok)
				bad.push('CC_BASE (0x' + mod.checksum.cc_base_actual.toString(16) +
					' != 0x' + mod.checksum.cc_base_expected.toString(16) + ')');
			if (!mod.checksum.cc_ext_ok)
				bad.push('CC_EXT (0x' + mod.checksum.cc_ext_actual.toString(16) +
					' != 0x' + mod.checksum.cc_ext_expected.toString(16) + ')');
			children.push(E('div', { 'class': 'alert-message warning' },
				_('EEPROM checksum error') + ': ' + bad.join(', ')));
		}

		if (mod.hwmon_fallback) {
			children.push(E('div', { 'class': 'alert-message notice' },
				_('A2h DDM unavailable; displaying kernel hwmon fallback telemetry.')));
		}

		var csText = '-';
		if (mod.checksum) {
			csText = 'CC_BASE: ' + (mod.checksum.cc_base_ok ? _('OK') : _('FAIL')) +
				' · CC_EXT: ' + (mod.checksum.cc_ext_ok ? _('OK') : _('FAIL'));
		}

		var brText = '-';
		if (mod.nominal_bitrate_mbps != null) {
			brText = mod.nominal_bitrate_mbps + ' Mbps';
			if (mod.br_margin_max_pct != null && mod.br_margin_min_pct != null &&
			    (mod.br_margin_max_pct > 0 || mod.br_margin_min_pct > 0)) {
				brText += ' (+' + mod.br_margin_max_pct + '% / -' + mod.br_margin_min_pct + '%)';
			}
		}

		var idRows = [
			[_('Identifier'), (mod.identifier || '-') + (mod.identifier_hex ? ' (' + mod.identifier_hex + ')' : '')],
			mod.ext_identifier ? [_('Extended Identifier'), mod.ext_identifier] : null,
			[_('Connector'), mod.connector || '-'],
			[_('Media Type'), mod.media_type || '-'],
			[_('Transceiver Compliance'), (mod.transceiver_type && mod.transceiver_type.length) ? mod.transceiver_type.join(', ') : '-'],
			mod.ext_compliance ? [_('Extended Compliance'), mod.ext_compliance] : null,
			mod.encoding ? [_('Encoding'), mod.encoding] : null,
			[_('Nominal Bitrate'), brText],
			mod.wavelength != null ? [_('Wavelength'), mod.wavelength + ' nm'] : null,
			mod.cu_compliance ? [_('Copper Compliance'), mod.cu_compliance] : null,
			[_('Reach'), fmtReach(mod.reach)],
			[_('Vendor'), (mod.vendor_name || '-') + (mod.vendor_oui ? ' (OUI: ' + mod.vendor_oui + ')' : '')],
			[_('Part Number'), (mod.vendor_pn || '-') + (mod.vendor_rev ? ' (' + _('Rev') + ': ' + mod.vendor_rev + ')' : '')],
			[_('Serial Number'), mod.vendor_sn || '-'],
			[_('Date Code'), fmtDate(mod.date_code)],
			mod.sff8472_rev ? [_('SFF-8472 Revision'), mod.sff8472_rev] : null,
			mod.options && mod.options.length ? [_('Options'), mod.options.join(', ')] : null,
			mod.checksum ? [_('Checksums'), csText] : null,
			[_('DDM Calibration'), mod.ddm_supported ? (mod.calibration || _('Internal')) : _('Not supported')]
		];
		children.push(E('h4', {}, _('Identity & Transceiver Specifications')));
		children.push(makeKvTable(idRows));

		var d = mod.diagnostics || {};
		var thr = mod.thresholds || {};
		var hasAnyDiag = (d.temperature_c != null || d.voltage_v != null ||
			d.bias_current_ma != null || d.tx_power_mw != null || d.rx_power_mw != null);

		if (hasAnyDiag) {
			children.push(E('h4', { 'style': 'margin-top: 1rem;' }, _('DDM Diagnostics & Thresholds')));
			var diagTbl = E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Metric')),
					E('th', { 'class': 'th' }, _('Current Value')),
					E('th', { 'class': 'th' }, _('Warning Range')),
					E('th', { 'class': 'th' }, _('Alarm Range'))
				])
			]);

			var metrics = [
				[
					_('Temperature'),
					fmtVal(d.temperature_c, '\u00b0C', 2),
					(thr.temp_low_warn_c != null || thr.temp_high_warn_c != null) ?
						fmtVal(thr.temp_low_warn_c, '', 1) + ' .. ' + fmtVal(thr.temp_high_warn_c, '\u00b0C', 1) : '-',
					(thr.temp_low_c != null || thr.temp_high_c != null) ?
						fmtVal(thr.temp_low_c, '', 1) + ' .. ' + fmtVal(thr.temp_high_c, '\u00b0C', 1) : '-'
				],
				[
					_('Voltage'),
					fmtVal(d.voltage_v, 'V', 3),
					(thr.voltage_low_warn_v != null || thr.voltage_high_warn_v != null) ?
						fmtVal(thr.voltage_low_warn_v, '', 3) + ' .. ' + fmtVal(thr.voltage_high_warn_v, 'V', 3) : '-',
					(thr.voltage_low_v != null || thr.voltage_high_v != null) ?
						fmtVal(thr.voltage_low_v, '', 3) + ' .. ' + fmtVal(thr.voltage_high_v, 'V', 3) : '-'
				],
				[
					_('Bias Current'),
					fmtVal(d.bias_current_ma, 'mA', 2),
					(thr.tx_bias_low_warn_ma != null || thr.tx_bias_high_warn_ma != null) ?
						fmtVal(thr.tx_bias_low_warn_ma, '', 1) + ' .. ' + fmtVal(thr.tx_bias_high_warn_ma, 'mA', 1) : '-',
					(thr.tx_bias_low_ma != null || thr.tx_bias_high_ma != null) ?
						fmtVal(thr.tx_bias_low_ma, '', 1) + ' .. ' + fmtVal(thr.tx_bias_high_ma, 'mA', 1) : '-'
				],
				[
					_('TX Power'),
					fmtVal(d.tx_power_dbm, 'dBm', 2) + (d.tx_power_mw != null ? ' (' + fmtVal(d.tx_power_mw, 'mW', 4) + ')' : ''),
					(thr.tx_power_low_warn_mw != null || thr.tx_power_high_warn_mw != null) ?
						fmtVal(mwToDbm(thr.tx_power_low_warn_mw), '', 2) + ' .. ' + fmtVal(mwToDbm(thr.tx_power_high_warn_mw), 'dBm', 2) : '-',
					(thr.tx_power_low_mw != null || thr.tx_power_high_mw != null) ?
						fmtVal(mwToDbm(thr.tx_power_low_mw), '', 2) + ' .. ' + fmtVal(mwToDbm(thr.tx_power_high_mw), 'dBm', 2) : '-'
				],
				[
					_('RX Power') + (d.rx_power_type ? ' (' + d.rx_power_type + ')' : ''),
					fmtVal(d.rx_power_dbm, 'dBm', 2) + (d.rx_power_mw != null ? ' (' + fmtVal(d.rx_power_mw, 'mW', 4) + ')' : ''),
					(thr.rx_power_low_warn_mw != null || thr.rx_power_high_warn_mw != null) ?
						fmtVal(mwToDbm(thr.rx_power_low_warn_mw), '', 2) + ' .. ' + fmtVal(mwToDbm(thr.rx_power_high_warn_mw), 'dBm', 2) : '-',
					(thr.rx_power_low_mw != null || thr.rx_power_high_mw != null) ?
						fmtVal(mwToDbm(thr.rx_power_low_mw), '', 2) + ' .. ' + fmtVal(mwToDbm(thr.rx_power_high_mw), 'dBm', 2) : '-'
				]
			];

			for (var m = 0; m < metrics.length; m++) {
				diagTbl.appendChild(E('tr', { 'class': 'tr cbi-rowstyle-' + ((m % 2) ? 2 : 1) }, [
					E('td', { 'class': 'td' }, metrics[m][0]),
					E('td', { 'class': 'td' }, metrics[m][1]),
					E('td', { 'class': 'td' }, metrics[m][2]),
					E('td', { 'class': 'td' }, metrics[m][3])
				]));
			}
			children.push(diagTbl);

			if (d.tx_power_dbm_ch2 != null || d.rx_power_dbm_ch2 != null || d.bias_current_ma_ch2 != null) {
				var chTbl = E('table', { 'class': 'table', 'style': 'margin-top: 0.5rem;' }, [
					E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, _('Channel')),
						E('th', { 'class': 'th' }, _('Bias Current')),
						E('th', { 'class': 'th' }, _('TX Power')),
						E('th', { 'class': 'th' }, _('RX Power'))
					])
				]);
				for (var c = 1; c <= 4; c++) {
					var b = d['bias_current_ma_ch' + c];
					var tx = d['tx_power_dbm_ch' + c];
					var rx = d['rx_power_dbm_ch' + c];
					if (b == null && tx == null && rx == null)
						continue;
					chTbl.appendChild(E('tr', { 'class': 'tr cbi-rowstyle-' + ((c % 2) ? 1 : 2) }, [
						E('td', { 'class': 'td' }, 'Ch ' + c),
						E('td', { 'class': 'td' }, fmtVal(b, 'mA', 2)),
						E('td', { 'class': 'td' }, fmtVal(tx, 'dBm', 2)),
						E('td', { 'class': 'td' }, fmtVal(rx, 'dBm', 2))
					]));
				}
				children.push(chTbl);
			}
		}

		if (mod.serdes) {
			var s = mod.serdes;
			children.push(E('h4', { 'style': 'margin-top: 1rem;' }, _('Switch SerDes1 Status')));
			children.push(makeKvTable([
				[_('Configured SerDes1 Mode'), s.cfg_mode || '-'],
				[_('Active SerDes1 Mode'), s.active_mode || '-'],
				[_('Auto Suggested Mode'), s.auto_mode || '-'],
				[_('Auto PHY Interface'), s.auto_iface || '-'],
				[_('In-Band NWay'), fmtSerdesNway(s.nway, s.nway_active)]
			]));
		}

		if (mod.debugfs) {
			var df = mod.debugfs;
			children.push(E('h4', { 'style': 'margin-top: 1rem;' }, _('Kernel SFP State & GPIO Pins') + ' (' + df.name + ')'));
			children.push(makeKvTable([
				[_('Module / Device / Main State'), (df.mod_state || '-') + ' / ' + (df.dev_state || '-') + ' / ' + (df.sm_state || '-')],
				['moddef0 / rx_los / tx_fault / tx_disable',
					'moddef0=' + (df.gpio_mod_def0 != null ? df.gpio_mod_def0 : '-') +
					', rx_los=' + (df.gpio_los != null ? df.gpio_los : '-') +
					', tx_fault=' + (df.gpio_tx_fault != null ? df.gpio_tx_fault : '-') +
					', tx_disable=' + (df.gpio_tx_disable != null ? df.gpio_tx_disable : '-')]
			]));
		}

		return E('div', { 'class': 'cbi-section' }, children);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
