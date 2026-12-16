// SPDX-License-Identifier: GPL-2.0-or-later

import { readfile, stat } from 'fs';

function capabilities() {
	let enabled = stat("/sys/module/mt_wifi") != null && stat("/sys/module/mtk_hwifi") != null;
	let raw = enabled ? trim(readfile("/sys/module/mt_wifi/parameters/mlo_group_limit") ?? "") : "";
	let limit = enabled ? (match(raw, /^[0-9]+$/) ? int(raw) : 1) : 0;
	let radios = [];
	if (enabled) {
		let l1 = require("mtwifi.l1dat_parser");
		let mlo = require("mtwifi.mtwifi_mlo");
		let topology = l1.load_l1_profile(l1.L1_DAT_PATH)?.devname_ridx ?? {};
		for (let name in keys(topology)) {
			if (mlo.usable_radio(topology, name))
				push(radios, name);
		}
		sort(radios);
	}
	return { enabled, group_limit: enabled ? min(16, max(limit, 1)) : 0, max_links: 3, radios };
}

return {
	"mtwifi.mlo": {
		capabilities: { call: capabilities }
	}
};
