// SPDX-License-Identifier: Apache-2.0
// Base view from ImmortalWrt/OpenWrt LuCI (modules/luci-mod-status/view/status/index.js).
// Adapted for luci-app-online-hosts to swap 40_dhcp with online_hosts in-place
// without modifying feeds/luci.
// Original-Author (Online Hosts): coolsnowwolf <coolsnowwolf@gmail.com>
'use strict';
'require view';
'require dom';
'require poll';
'require fs';
'require network';

function invokeIncludesLoad(includes) {
	var tasks = [];

	for (var i = 0; i < includes.length; i++) {
		var include = includes[i];

		if (typeof(include.load) == 'function') {
			tasks.push(Promise.resolve().then(L.bind(function() {
				return this.load();
			}, include)).then(function(value) {
				return { ok: true, value: value };
			}, function(error) {
				return { ok: false, error: error };
			}));
		}
		else {
			tasks.push(Promise.resolve({ ok: true, value: null }));
		}
	}

	return Promise.all(tasks);
}

function startPolling(includes, containers) {
	var registered = false;
	var step = function() {
		return Promise.resolve().then(function() {
			return network.flushCache();
		}).catch(function() {
			/* A cache flush failure must not stop independent include refreshes. */
			return null;
		}).then(function() {
			return invokeIncludesLoad(includes);
		}).then(function(results) {
			for (var i = 0; i < includes.length; i++) {
				var content = null;

				if (!results[i].ok)
					continue;

				try {
					if (typeof(includes[i].render) == 'function')
						content = includes[i].render(results[i].value);
					else if (includes[i].content != null)
						content = includes[i].content;

					if (content != null) {
						containers[i].parentNode.style.display = '';
						containers[i].parentNode.classList.add('fade-in');

						dom.content(containers[i], content);
					}
				}
				catch (e) {
					/* Keep one broken include from blocking the remaining sections. */
					continue;
				}
			}

			var ssi = document.querySelector('div.includes');
			if (ssi) {
				ssi.style.display = '';
				ssi.classList.add('fade-in');
			}
		}).catch(function() {
			/* Keep the poll step live after an unexpected per-cycle failure. */
			return null;
		});
	};

	return step().then(function() {
		if (!registered) {
			registered = true;
			poll.add(step);
		}
	});
}

return view.extend({
	resolveIncludeModules: function(entries) {
		var mods = (entries || []).filter(function(e) {
			return (e.type == 'file' && e.name.match(/\.js$/));
		}).map(function(e) {
			return 'view.status.include.' + e.name.replace(/\.js$/, '');
		}).sort().map(function(mod) {
			return (mod == 'view.status.include.40_dhcp') ? 'view.status.online_hosts' : mod;
		});

		if (mods.indexOf('view.status.online_hosts') == -1)
			mods.push('view.status.online_hosts');

		return mods;
	},

	load: function() {
		return L.resolveDefault(fs.list('/www' + L.resource('view/status/include')), []).then(L.bind(function(entries) {
			return Promise.all(this.resolveIncludeModules(entries).map(function(n) {
				return L.require(n);
			}));
		}, this));
	},

	render: function(includes) {
		var rv = E([]), containers = [];

		for (var i = 0; i < includes.length; i++) {
			var title = null;

			if (includes[i].title != null)
				title = includes[i].title;
			else
				title = String(includes[i]).replace(/^\[ViewStatusInclude\d+_(.+)Class\]$/,
					function(m, n) { return n.replace(/(^|_)(.)/g,
						function(m, s, c) { return (s ? ' ' : '') + c.toUpperCase() })
					});

			var container = E('div');

			rv.appendChild(E('div', { 'class': 'cbi-section', 'style': 'display:none' }, [
				title != '' ? E('h3', title) : '',
				container
			]));

			containers.push(container);
		}

		return startPolling(includes, containers).then(function() {
			return rv;
		});
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
