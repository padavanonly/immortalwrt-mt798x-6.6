'use strict';
'require baseclass';
'require rpc';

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

function hasStormActive(p) {
	if (p.storm_bcast)
		return true;
	var keys = [ 'storm_bcast_rate', 'storm_mcast_rate', 'storm_ucast_rate', 'storm_umcast_rate' ];
	for (var i = 0; i < keys.length; i++) {
		var v = p[keys[i]];
		if (v && v !== 'off' && v !== '0')
			return true;
	}
	return false;
}

function buildSfpCell(sfp) {
	if (!sfp || !sfp.present)
		return E('em', {}, _('Empty / Not Present'));

	if (sfp.readable === false) {
		var errText = sfp.error || _('EEPROM Unreadable');
		return E('span', {
			'class': 'cbi-tooltip-container',
			'title': errText,
			'style': 'color: #d9534f; cursor: help;'
		}, [
			E('strong', {}, _('Module Present (EEPROM Unreadable)')),
			E('span', { 'class': 'cbi-tooltip' }, errText)
		]);
	}

	var vendor = sfp.vendor || _('Generic');
	var part = sfp.part || '';
	var serial = sfp.serial || '';
	var hasDdm = sfp.ddm_supported;

	var tooltipLines = [
		_('Vendor') + ': ' + vendor
	];
	if (sfp.oui)
		tooltipLines.push(_('Vendor OUI') + ': ' + sfp.oui);
	tooltipLines.push(
		_('Part Number') + ': ' + (part || '-'),
		_('Serial') + ': ' + (serial || '-')
	);
	if (sfp.rev && sfp.rev !== '-')
		tooltipLines.push(_('Revision') + ': ' + sfp.rev);
	if (sfp.date && sfp.date !== '-')
		tooltipLines.push(_('Date Code') + ': ' + sfp.date);
	if (sfp.connector && sfp.connector !== '-')
		tooltipLines.push(_('Connector') + ': ' + sfp.connector);
	if (sfp.media)
		tooltipLines.push(_('Media') + ': ' + sfp.media);
	if (sfp.transceiver && sfp.transceiver !== '-')
		tooltipLines.push(_('Transceiver') + ': ' + sfp.transceiver);
	if (sfp.bitrate)
		tooltipLines.push(_('Bitrate') + ': ' + sfp.bitrate);
	if (sfp.wavelength && sfp.wavelength !== '0 nm')
		tooltipLines.push(_('Wavelength') + ': ' + sfp.wavelength);
	if (sfp.reach && sfp.reach !== '-')
		tooltipLines.push(_('Reach') + ': ' + sfp.reach);
	if (sfp.serdes1_mode)
		tooltipLines.push(_('SerDes1 Mode') + ': ' + sfp.serdes1_mode);
	if (sfp.auto_interface && sfp.auto_interface !== 'none')
		tooltipLines.push(_('Auto Interface') + ': ' + sfp.auto_interface);

	if (hasDdm) {
		tooltipLines.push('--- ' + _('DDM Optical Diagnostics') + ' ---');
		if (sfp.calibration)
			tooltipLines.push(_('Calibration') + ': ' + sfp.calibration);
		if (sfp.temperature)
			tooltipLines.push(_('Temperature') + ': ' + sfp.temperature);
		if (sfp.voltage)
			tooltipLines.push(_('Supply Voltage') + ': ' + sfp.voltage);
		if (sfp.tx_bias)
			tooltipLines.push(_('TX Bias Current') + ': ' + sfp.tx_bias);
		if (sfp.tx_power)
			tooltipLines.push(_('TX Optical Power') + ': ' + sfp.tx_power);
		if (sfp.rx_power)
			tooltipLines.push(_('RX Optical Power') + ': ' + sfp.rx_power);
		if (sfp.status)
			tooltipLines.push(_('Status') + ': ' + sfp.status);
		if (sfp.alarms && sfp.alarms !== 'None')
			tooltipLines.push(_('Alarms') + ': ' + sfp.alarms);
	} else {
		tooltipLines.push(_('DDM') + ': ' + _('Passive DAC or Non-DDM module'));
	}

	var tooltipText = tooltipLines.join('\n');

	var ddmParts = [];
	if (hasDdm) {
		if (sfp.temperature)
			ddmParts.push(sfp.temperature);
		if (sfp.tx_power)
			ddmParts.push('TX ' + sfp.tx_power.split(' ')[0]);
		if (sfp.rx_power)
			ddmParts.push('RX ' + sfp.rx_power.split(' ')[0]);
	} else {
		ddmParts.push(_('DAC / Non-DDM'));
	}

	return E('span', {
		'class': 'cbi-tooltip-container',
		'title': tooltipText,
		'style': 'cursor: help;'
	}, [
		E('strong', {}, vendor + (part ? ' ' + part : '')),
		' (' + ddmParts.join(', ') + ')',
		E('span', { 'class': 'cbi-tooltip' }, tooltipText)
	]);
}

return baseclass.extend({
	title: _('RTL837x Switch & SFP Status'),

	load: function() {
		return Promise.all([
			L.resolveDefault(callRtl837xStatus(), {}),
			L.resolveDefault(callRtl837xSfp(), {}),
			L.resolveDefault(rpc.list('luci.sfp-info'), {})
		]);
	},

	render: function(data) {
		var status = data[0] || {};
		var globalSfp = data[1] || {};
		var hasSfpInfoApp = Boolean(data[2] && data[2]['luci.sfp-info']);

		if (!status || status.error || !Array.isArray(status.ports))
			return null;

		var chip = status.chip || 'RTL837x';
		var swName = status.switch || 'switch0';

		var summaryChildren = [
			E('strong', {}, _('Switch Chip: ')), chip + ' (' + swName + ') · ',
			E('strong', {}, _('CPU Port: ')), _('Port') + ' ' + status.cpu_port + ' · ',
			status.chip_temp ? E('span', {}, [ E('strong', {}, _('Temperature: ')), status.chip_temp + ' · ' ]) : '',
			status.serdes_mode ? E('span', {}, [ E('strong', {}, _('SerDes Mode: ')), status.serdes_mode + ' · ' ]) : '',
			E('strong', {}, _('IGMP Snooping: ')), (status.igmp_snooping ? _('Active') : _('Disabled')) + ' · '
		];

		if (status.mld_snooping != null) {
			summaryChildren.push(
				E('strong', {}, _('MLD Snooping: ')),
				(status.mld_snooping ? _('Active') : _('Disabled')) + ' · '
			);
		}

		summaryChildren.push(
			E('strong', {}, _('IGMP Fast Leave: ')),
			(status.igmp_fast_leave ? _('Active') : _('Disabled')) + ' · '
		);

		if (status.mirror_enable) {
			summaryChildren.push(
				E('strong', {}, _('Port Mirroring: ')),
				_('Active') + ' (P' + status.mirror_dest + ') · '
			);
		}

		summaryChildren.push(E('a', { 'href': L.url('admin/network/rtl837x') }, _('Configure')));

		var summary = E('div', {
			'class': 'cbi-section-descr',
			'style': 'padding-bottom: var(--field-gap, 0.75rem);'
		}, summaryChildren);

		var table = E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Port')),
				E('th', { 'class': 'th' }, _('Status')),
				E('th', { 'class': 'th' }, _('Speed / Duplex')),
				E('th', { 'class': 'th' }, _('Details'))
			])
		]);

		cbi_update_table(table, status.ports.map(function(p) {
			var adminDown = (p.admin_enable === 0);
			var up = !adminDown && (p.link === 'up');
			var portCell = E('span', {}, [
				E('strong', {}, 'P' + p.port),
				' · ' + (p.name || (_('Port') + ' ' + p.port))
			]);

			var statusCell = E('span', { 'style': 'white-space: nowrap;' }, [
				E('img', {
					'src': L.resource('icons/port_%s.svg').format(up ? 'up' : 'down'),
					'alt': adminDown ? 'disabled' : (up ? 'up' : 'down'),
					'style': 'vertical-align: middle; width: 16px; height: 16px; margin-right: 4px;' + (adminDown ? ' opacity: 0.5;' : '')
				}),
				adminDown ? _('Admin Down') : (up ? _('Link Up') : _('Link Down'))
			]);

			var portSpeed = formatSpeed(p.speed, p.duplex);
			var customMtu = (p.max_frame_size && Number(p.max_frame_size) > 0 && Number(p.max_frame_size) < 16383)
				? Number(p.max_frame_size)
				: 0;

			var detailNode;
			if (p.is_sfp) {
				var sfpChildren = [ buildSfpCell(p.sfp || globalSfp) ];
				if (status.sds1_cfg_mode && status.sds1_cfg_mode !== 'auto') {
					var badge = (status.sds1_cfg_mode === 'off') ?
						_('Disabled') :
						_('Forced: %s').format(status.sds1_cfg_mode);
					sfpChildren.push(' · [' + badge + ']');
				}
				if (customMtu)
					sfpChildren.push(' | ' + _('MTU') + ': ' + customMtu + ' B');
				if (hasSfpInfoApp)
					sfpChildren.push(' · ', E('a', { 'href': L.url('admin/status/sfp-info') }, _('SFP Details')));
				detailNode = E('span', {}, sfpChildren);
			} else if (p.port === status.cpu_port) {
				detailNode = E('em', {}, _('Internal CPU SerDes Interconnect'));
				if (customMtu)
					detailNode = E('span', {}, [ detailNode, ' | ' + _('MTU') + ': ' + customMtu + ' B' ]);
			} else {
				var items = [
					p.eee_active ? _('EEE Active') : (p.eee ? _('EEE On') : _('EEE Off')),
					p.flowcontrol ? _('FC On') : _('FC Off'),
					(p.stp_state === 3) ? _('STP Fwd') : _('STP Block')
				];
				if ((p.igr_rate && Number(p.igr_rate) > 0) || (p.egr_rate && Number(p.egr_rate) > 0))
					items.push(_('BW Limit'));
				if (hasStormActive(p))
					items.push(_('Storm Filter'));
				if (p.isolation)
					items.push(_('Isolated'));
				if (customMtu)
					items.push(_('MTU') + ': ' + customMtu + ' B');
				if (p.learned_macs != null)
					items.push(_('MAC') + ': ' + Number(p.learned_macs || 0));
				detailNode = items.join(' | ');
			}

			return [
				portCell,
				statusCell,
				portSpeed,
				detailNode
			];
		}));

		return E([], [
			summary,
			table
		]);
	}
});
