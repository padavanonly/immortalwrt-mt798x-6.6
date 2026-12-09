'use strict';
'require baseclass';
'require rpc';

var callList = rpc.declare({
	object: 'luci.sfp-info',
	method: 'list',
	expect: { '': {} }
});

function fmtVal(val, unit, dec) {
	if (val == null || isNaN(val))
		return '-';

	return Number(val).toFixed(dec != null ? dec : 1) + ' ' + unit;
}

function getStatusBadge(mod) {
	if (mod.readable === false)
		return E('span', { 'class': 'label notice' }, _('A0h Unreadable'));

	if (mod.unsupported_format)
		return E('span', { 'class': 'label warning' }, _('Unsupported Format'));

	if (mod.los_mismatch)
		return E('span', { 'class': 'label warning' }, _('LOS Mismatch'));

	if (mod.alarms) {
		for (var k in mod.alarms) {
			if (mod.alarms[k])
				return E('span', { 'class': 'label notice' }, _('Alarm'));
		}
	}

	if (mod.warnings) {
		for (var w in mod.warnings) {
			if (mod.warnings[w])
				return E('span', { 'class': 'label warning' }, _('Warning'));
		}
	}

	return E('span', { 'class': 'label success' }, _('Normal'));
}

return baseclass.extend({
	title: _('SFP Modules'),

	load: function() {
		return L.resolveDefault(callList(), {});
	},

	render: function(data) {
		var resp = data || {};
		var all = Array.isArray(resp.modules) ? resp.modules :
			(Array.isArray(resp.result) ? resp.result : []);

		/* Avoid duplicating the swconfig SFP card already shown by 25_rtl837x.js */
		var modules = all.filter(function(m) {
			return m && m.source !== 'swconfig';
		});

		if (!modules.length)
			return null;

		var table = E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Interface')),
				E('th', { 'class': 'th' }, _('Module')),
				E('th', { 'class': 'th' }, _('Temperature')),
				E('th', { 'class': 'th' }, _('TX / RX Power')),
				E('th', { 'class': 'th' }, _('Status'))
			])
		]);

		for (var i = 0; i < modules.length; i++) {
			var m = modules[i];
			var d = m.diagnostics || {};
			var modTitle = [m.vendor_name, m.vendor_pn].filter(Boolean).join(' ') || m.identifier || '-';
			if (m.media_type && m.media_type !== 'Unknown')
				modTitle += ' (' + m.media_type + (m.wavelength ? ', ' + m.wavelength + ' nm' : '') + ')';

			var pwrText = fmtVal(d.tx_power_dbm, 'dBm', 2) + ' / ' + fmtVal(d.rx_power_dbm, 'dBm', 2);

			var linkInfo = m.link === 'up' ?
				(_('Up') + (m.speed ? ' ' + m.speed + 'M' : '')) :
				(m.link === 'down' ? _('Down') : (m.link || '-'));

			table.appendChild(E('tr', { 'class': 'tr cbi-rowstyle-' + ((i % 2) ? 2 : 1) }, [
				E('td', { 'class': 'td' }, [
					E('strong', {}, m.iface),
					E('span', { 'style': 'opacity: 0.75;' }, ' (' + linkInfo + ')')
				]),
				E('td', { 'class': 'td' }, modTitle),
				E('td', { 'class': 'td' }, fmtVal(d.temperature_c, '\u00b0C', 1)),
				E('td', { 'class': 'td' }, pwrText),
				E('td', { 'class': 'td' }, getStatusBadge(m))
			]));
		}

		return E('div', {}, [
			table,
			E('div', { 'class': 'cbi-section-descr', 'style': 'margin-top: 0.5rem;' }, [
				E('a', { 'href': L.url('admin/status/sfp-info') }, _('SFP Details'))
			])
		]);
	}
});
