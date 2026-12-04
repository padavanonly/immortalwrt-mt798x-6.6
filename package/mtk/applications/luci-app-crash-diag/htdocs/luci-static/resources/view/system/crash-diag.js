'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';
'require dom';

var isReadonlyView = !L.hasViewPermission();

var callCrashDiagStatus = rpc.declare({
	object: 'crash-diag',
	method: 'status',
	expect: { '': {} }
});

var callCrashDiagReadLog = rpc.declare({
	object: 'crash-diag',
	method: 'read_log',
	params: [ 'name' ],
	expect: { '': {} }
});

var callCrashDiagClearLogs = rpc.declare({
	object: 'crash-diag',
	method: 'clear_logs',
	params: [ 'include_ram' ],
	expect: { '': {} }
});

var callCrashDiagTestNetconsole = rpc.declare({
	object: 'crash-diag',
	method: 'test_netconsole',
	expect: { '': {} }
});

var callCrashDiagRestartNetconsole = rpc.declare({
	object: 'crash-diag',
	method: 'restart_netconsole',
	expect: { '': {} }
});

var callCrashDiagResolveMac = rpc.declare({
	object: 'crash-diag',
	method: 'resolve_mac',
	params: [ 'ip', 'iface' ],
	expect: { '': {} }
});

function formatBytes(val) {
	var n = Number(val || 0);
	if (!isFinite(n) || n < 0)
		return '0 B';
	if (n < 1024)
		return n.toFixed(0) + ' B';
	var units = [ 'KiB', 'MiB', 'GiB' ];
	var u = -1;
	while (n >= 1024 && u < units.length - 1) {
		n /= 1024;
		u++;
	}
	return n.toFixed(2) + ' ' + units[u];
}

function formatStatusValues(statusData) {
	var d = statusData || {};
	var sys = d.sysctls || {};
	var pfiles = Array.isArray(d.pstore_files) ? d.pstore_files : [];
	var pstoreText;

	if (!d.pstore_mounted) {
		pstoreText = _('Not mounted');
	} else if (pfiles.length === 0) {
		pstoreText = _('Mounted (empty)');
	} else {
		pstoreText = pfiles.map(function(f) {
			return f.name + ' (' + formatBytes(f.size) + ')';
		}).join(', ');
	}

	return {
		modNode: d.module_loaded
			? E('strong', {}, _('Loaded'))
			: E('em', {}, _('Stopped')),
		targetNode: d.active_target || E('em', {}, _('None')),
		pstoreNode: pstoreText,
		sysctlsNode: 'panic=%s, panic_on_oops=%s, softlockup_panic=%s, nmi_watchdog=%s, hardlockup_panic=%s, panic_on_rcu_stall=%s, watchdog_thresh=%ss, hung_task=%ss (panic=%s)'.format(
			sys.panic || '-',
			sys.panic_on_oops || '-',
			sys.softlockup_panic || '-',
			sys.nmi_watchdog || '-',
			sys.hardlockup_panic || '-',
			sys.panic_on_rcu_stall || '-',
			sys.watchdog_thresh || '-',
			sys.hung_task_timeout_secs || '-',
			sys.hung_task_panic || '-'
		)
	};
}

function downloadLogContent(filename, content) {
	var blob = new Blob([ content || '' ], { type: 'text/plain;charset=utf-8' });
	var url = URL.createObjectURL(blob);
	var a = document.createElement('a');
	a.href = url;
	a.download = filename || 'crash.log';
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

function openLogModal(name) {
	ui.showModal(_('Crash Log') + ': ' + name, [
		E('p', { 'class': 'spinning' }, _('Loading log content...'))
	], 'cbi-modal');

	return L.resolveDefault(callCrashDiagReadLog(name), {}).then(function(res) {
		if (!res || !res.ok) {
			ui.showModal(_('Crash Log') + ': ' + name, [
				E('p', { 'class': 'alert-message warning' }, (res && res.error) ? res.error : _('Failed to read log file.')),
				E('div', { 'class': 'right' }, [
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button',
						'click': ui.hideModal
					}, _('Close'))
				])
			], 'cbi-modal');
			return;
		}
		var meta = _('Total size: %s').format(formatBytes(res.total_bytes || 0));
		if (res.truncated)
			meta += ' · ' + _('Showing last 64 KiB');

		ui.showModal(_('Crash Log') + ': ' + name, [
			E('p', {}, meta),
			E('textarea', {
				'class': 'cbi-input-textarea',
				'readonly': 'readonly',
				'wrap': 'off',
				'rows': 20,
				'style': 'width: 100%; font-family: monospace; font-size: 12px;'
			}, [ res.content || '' ]),
			E('div', { 'class': 'right' }, [
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action',
					'click': function() { downloadLogContent(name, res.content || ''); }
				}, _('Download')),
				' ',
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button',
					'click': ui.hideModal
				}, _('Close'))
			])
		], 'cbi-modal');
	});
}

function buildLogsRows(statusData) {
	var d = statusData || {};
	var entries = [];
	var archived = Array.isArray(d.archived_logs) ? d.archived_logs : [];

	archived.forEach(function(item) {
		entries.push({
			name: item.name,
			kind: _('Archived Crash Dump'),
			size: item.size,
			mtime: item.mtime || '-'
		});
	});

	if (d.ram_console_exists) {
		entries.push({
			name: 'last-console-ramoops.log',
			kind: _('RAM Console Snapshot'),
			size: d.ram_console_size,
			mtime: d.ram_console_mtime || '-'
		});
	}

	if (entries.length === 0)
		return [];

	return entries.map(function(e) {
		return [
			e.name,
			e.kind,
			formatBytes(e.size),
			e.mtime,
			E('div', {}, [
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action',
					'click': ui.createHandlerFn(null, openLogModal, e.name)
				}, _('View')),
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-neutral',
					'click': ui.createHandlerFn(null, function() {
						return L.resolveDefault(callCrashDiagReadLog(e.name), {}).then(function(res) {
							if (res && res.ok)
								downloadLogContent(e.name, res.content || '');
							else
								ui.addNotification(null, E('p', (res && res.error) || _('Failed to read log file.')), 'error');
						});
					})
				}, _('Download'))
			])
		];
	});
}

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(callCrashDiagStatus(), {}),
			uci.load('netconsole')
		]);
	},

	render: function(results) {
		var statusData = results[0] || {};
		var m, s, o, logsTbl;
		var modField, targetField, pstoreField, sysctlsField;

		function updateStatus(fresh) {
			statusData = fresh || {};
			if (!modField)
				return;
			var next = formatStatusValues(statusData);
			dom.content(modField, next.modNode);
			dom.content(targetField, next.targetNode);
			dom.content(pstoreField, next.pstoreNode);
			dom.content(sysctlsField, next.sysctlsNode);
		}

		m = new form.Map('netconsole', _('Kernel Crash Diagnostics'),
			_('Configure serial-less UDP netconsole logging, inspect kernel lockup watchdog sysctls, and view pstore crash archives.'));

		s = m.section(form.TypedSection, '_status', _('Runtime Status'));
		s.anonymous = true;
		s.cfgsections = function() { return [ '_status' ]; };
		s.render = function() {
			var vals = formatStatusValues(statusData);
			modField = E('div', { 'class': 'cbi-value-field', 'id': 'crash-diag-mod' }, [ vals.modNode ]);
			targetField = E('div', { 'class': 'cbi-value-field', 'id': 'crash-diag-target' }, [ vals.targetNode ]);
			pstoreField = E('div', { 'class': 'cbi-value-field', 'id': 'crash-diag-pstore' }, [ vals.pstoreNode ]);
			sysctlsField = E('div', { 'class': 'cbi-value-field', 'id': 'crash-diag-sysctls' }, [ vals.sysctlsNode ]);

			var refreshBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-action',
				'click': ui.createHandlerFn(null, function() {
					return L.resolveDefault(callCrashDiagStatus(), {}).then(function(fresh) {
						updateStatus(fresh);
						if (logsTbl)
							cbi_update_table(logsTbl, buildLogsRows(statusData), E('em', {}, _('No crash logs found.')));
					});
				})
			}, _('Refresh Status'));

			var testBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-action',
				'disabled': isReadonlyView || null,
				'click': ui.createHandlerFn(null, function() {
					return L.resolveDefault(callCrashDiagTestNetconsole(), {}).then(function(res) {
						if (res && res.ok) {
							var note = res.message || _('Test marker written to /dev/kmsg.');
							if (!res.loaded)
								note += ' (' + _('Warning: netconsole module is currently stopped') + ')';
							ui.addNotification(null, E('p', note), res.loaded ? 'info' : 'warning');
						} else {
							ui.addNotification(null, E('p', (res && res.message) || _('Failed to send test marker.')), 'error');
						}
					});
				})
			}, _('Send Test Marker'));

			var restartBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-neutral',
				'disabled': isReadonlyView || null,
				'click': ui.createHandlerFn(null, function() {
					return L.resolveDefault(callCrashDiagRestartNetconsole(), {}).then(function(res) {
						if (res && res.ok)
							ui.addNotification(null, E('p', _('Netconsole service restarted.')), 'info');
						else
							ui.addNotification(null, E('p', (res && res.message) || _('Netconsole restart failed. Check system log and target IP/MAC.')), 'warning');
						return L.resolveDefault(callCrashDiagStatus(), {}).then(function(fresh) {
							updateStatus(fresh);
						});
					});
				})
			}, _('Restart Service'));

			return E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('Runtime Status & Watchdogs')),
				E('div', { 'class': 'cbi-section-node' }, [
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Netconsole Kernel Module')),
						modField
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Active UDP Target')),
						targetField
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Pstore Filesystem')),
						pstoreField
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, _('Watchdog & Panic Sysctls')),
						sysctlsField
					])
				]),
				E('div', { 'class': 'cbi-section-create' }, [
					E('div', { 'class': 'control-group' }, [
						refreshBtn,
						testBtn,
						restartBtn
					])
				])
			]);
		};

		s = m.section(form.NamedSection, 'default', 'netconsole', _('Netconsole UDP Target'));
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('Enable Netconsole'));
		o.rmempty = false;

		var ifaceOpt = s.option(form.Value, 'iface', _('Source Interface'));
		ifaceOpt.default = 'br-lan';
		ifaceOpt.placeholder = 'br-lan';
		ifaceOpt.rmempty = false;

		o = s.option(form.Value, 'local_port', _('Local UDP Port'));
		o.datatype = 'port';
		o.default = '6665';
		o.placeholder = '6665';
		o.rmempty = false;

		var ripOpt = s.option(form.Value, 'remote_ip', _('Listener IPv4 Address'));
		ripOpt.datatype = 'ip4addr';
		ripOpt.placeholder = '192.168.1.100';
		ripOpt.rmempty = true;

		o = s.option(form.Value, 'remote_port', _('Listener UDP Port'));
		o.datatype = 'port';
		o.default = '6666';
		o.placeholder = '6666';
		o.rmempty = false;

		var rmacOpt = s.option(form.Value, 'remote_mac', _('Listener Unicast MAC Address'),
			_('Strongly recommended: resolve the wired LAN listener MAC to avoid L2 broadcast flooding during driver lockups.'));
		rmacOpt.datatype = 'macaddr';
		rmacOpt.placeholder = 'aa:bb:cc:dd:ee:ff';
		rmacOpt.rmempty = true;

		var resolveBtnOpt = s.option(form.Button, '_resolve_mac', _('Resolve Listener MAC'));
		resolveBtnOpt.inputtitle = _('Auto-Resolve MAC');
		resolveBtnOpt.inputstyle = 'action';
		resolveBtnOpt.readonly = isReadonlyView;
		resolveBtnOpt.onclick = function(ev, section_id) {
			var ipEl = ripOpt.getUIElement(section_id);
			var ifEl = ifaceOpt.getUIElement(section_id);
			var macEl = rmacOpt.getUIElement(section_id);
			var ipVal = ipEl ? ipEl.getValue().trim() : '';
			var ifVal = ifEl ? ifEl.getValue().trim() : 'br-lan';

			if (!ipVal) {
				ui.addNotification(null, E('p', _('Please enter the Listener IPv4 Address first.')), 'warning');
				return;
			}
			return L.resolveDefault(callCrashDiagResolveMac(ipVal, ifVal || 'br-lan'), {}).then(function(res) {
				if (res && res.ok && res.mac) {
					if (macEl) {
						macEl.setValue(res.mac);
						macEl.node.dispatchEvent(new Event('change', { bubbles: true }));
					}
					var msg = _('Resolved MAC for %s: %s').format(ipVal, res.mac);
					if (res.wifi_warn)
						msg += ' — ' + _('Warning: listener is behind wireless interface %s; a wired LAN listener is recommended.').format(res.wifi_dev || '');
					ui.addNotification(null, E('p', msg), res.wifi_warn ? 'warning' : 'info');
				} else {
					ui.addNotification(null, E('p', (res && res.error) || _('Could not resolve unicast MAC.')), 'error');
				}
			});
		};

		o = s.option(form.Flag, 'oops_only', _('Oops / Panic Only'),
			_('Transmit only kernel Oops and Panic messages instead of normal dmesg traffic.'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.Flag, 'allow_broadcast', _('Allow Broadcast MAC Fallback'),
			_('Keep disabled unless debugging an unreachable gateway. Enabling broadcast fallback can flood LAN/Wi-Fi on heavy logging.'));
		o.default = '0';
		o.rmempty = false;

		s = m.section(form.TypedSection, '_logs', _('Crash Logs & Ramoops Archive'));
		s.anonymous = true;
		s.cfgsections = function() { return [ '_logs' ]; };
		s.render = function() {
			logsTbl = E('table', { 'class': 'table cbi-section-table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('Filename')),
					E('th', { 'class': 'th' }, _('Type')),
					E('th', { 'class': 'th' }, _('Size')),
					E('th', { 'class': 'th' }, _('Modified')),
					E('th', { 'class': 'th nowrap cbi-section-actions' }, _('Actions'))
				])
			]);
			cbi_update_table(logsTbl, buildLogsRows(statusData), E('em', {}, _('No crash logs found.')));

			var clearBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-negative',
				'disabled': isReadonlyView || null,
				'click': ui.createHandlerFn(null, function() {
					if (!window.confirm(_('Delete all archived crash logs under /etc/crash-logs/?')))
						return;
					return L.resolveDefault(callCrashDiagClearLogs(false), {}).then(function(res) {
						ui.addNotification(null, E('p', _('Removed %d archived crash log(s).').format((res && res.removed) || 0)), 'info');
						return L.resolveDefault(callCrashDiagStatus(), {});
					}).then(function(fresh) {
						updateStatus(fresh);
						cbi_update_table(logsTbl, buildLogsRows(statusData), E('em', {}, _('No crash logs found.')));
					});
				})
			}, _('Clear Archived Logs'));

			return E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('Crash Logs & Ramoops Archive')),
				E('div', { 'class': 'cbi-section-descr' }, _('Kernel crashes captured by pstore are archived to /etc/crash-logs/ on boot; warm reboot console tails are kept in RAM at /tmp/last-console-ramoops.log.')),
				logsTbl,
				E('div', { 'class': 'cbi-section-create' }, [ clearBtn ])
			]);
		};

		return m.render();
	}
});
