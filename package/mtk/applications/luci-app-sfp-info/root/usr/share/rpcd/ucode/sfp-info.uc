#!/usr/bin/env ucode
'use strict';

import { basename, lsdir, popen, readfile, readlink, stat } from 'fs';
import { isnan, log, pow } from 'math';

let ethtool_ver_cache = {};

function shellquote(s) {
	return `'${replace(s, "'", "'\\''")}'`;
}

function run_cmd(cmd) {
	let proc = popen(cmd, 'r');

	if (!proc)
		return null;

	let out = proc.read('all');

	proc.close();

	return out;
}

function run_json(cmd) {
	let out = run_cmd(cmd);

	if (!out)
		return null;

	try {
		return json(trim(out));
	} catch (e) {
		return null;
	}
}

function safe_read_raw(path, limit) {
	try {
		if (!stat(path))
			return null;

		return limit != null ? readfile(path, limit) : readfile(path);
	} catch (e) {
		return null;
	}
}

function safe_read_text(path) {
	let raw = safe_read_raw(path);

	if (raw == null)
		return null;

	let s = trim(raw);

	return length(s) > 0 ? s : null;
}

function safe_read_int(path) {
	let s = safe_read_text(path);

	if (!s || !match(s, /^-?[0-9]+$/))
		return null;

	return int(s);
}

function read_u32_be(path) {
	let raw = safe_read_raw(path, 4);

	if (raw == null || length(raw) < 4)
		return null;

	let b0 = ord(substr(raw, 0, 1));
	let b1 = ord(substr(raw, 1, 1));
	let b2 = ord(substr(raw, 2, 1));
	let b3 = ord(substr(raw, 3, 1));

	return (b0 * 16777216) + (b1 << 16) + (b2 << 8) + b3;
}

function mw_to_dbm(mw) {
	if (mw == null || isnan(mw) || mw <= 0)
		return null;

	let v = 10 * log(mw) / log(10);

	return isnan(v) ? null : v;
}

function u16_be(b, off) {
	return (b[off] << 8) | b[off + 1];
}

function s16_be(b, off) {
	let v = u16_be(b, off);

	return (v >= 32768) ? (v - 65536) : v;
}

function decode_be_f32(b, off) {
	let b0 = b[off];
	let b1 = b[off + 1];
	let b2 = b[off + 2];
	let b3 = b[off + 3];

	let sign = (b0 & 0x80) ? -1.0 : 1.0;
	let exp = ((b0 & 0x7f) << 1) | ((b1 & 0x80) >> 7);
	let mant = ((b1 & 0x7f) << 16) | (b2 << 8) | b3;

	if (exp == 255)
		return 0.0;

	if (exp == 0)
		return mant == 0 ? 0.0 : sign * mant * pow(2, -149);

	return sign * (8388608 + mant) * pow(2, exp - 150);
}

function read_ascii_field(b, start, count) {
	let all_pad = true;
	let out = '';

	for (let i = 0; i < count; i++) {
		let c = b[start + i];

		if (c != 0x00 && c != 0xff && c != 0x20)
			all_pad = false;

		if (c >= 0x20 && c <= 0x7e)
			out += chr(c);
		else if (c == 0x00 || c == 0xff)
			out += ' ';
	}

	if (all_pad)
		return null;

	let t = trim(out);

	return length(t) > 0 ? t : null;
}

function get_ethtool_version_info(ethtool_bin) {
	if (exists(ethtool_ver_cache, ethtool_bin))
		return ethtool_ver_cache[ethtool_bin];

	let info = { available: false, version: null, major: null, minor: null };

	if (!ethtool_bin) {
		ethtool_ver_cache[ethtool_bin] = info;
		return info;
	}

	if (substr(ethtool_bin, 0, 1) == '/' && !stat(ethtool_bin)) {
		ethtool_ver_cache[ethtool_bin] = info;
		return info;
	}

	let out = run_cmd(shellquote(ethtool_bin) + ' --version 2>/dev/null');

	if (out) {
		let m = match(out, /ethtool[ \t]+version[ \t]+([0-9]+)\.([0-9]+[.a-zA-Z0-9_-]*)/);

		if (m) {
			info.available = true;
			info.version = m[1] + '.' + m[2];
			info.major = int(m[1]);
			let m2 = match(m[2], /^([0-9]+)/);
			if (m2)
				info.minor = int(m2[1]);
		} else {
			info.available = true;
		}
	}

	ethtool_ver_cache[ethtool_bin] = info;
	return info;
}

function parse_hex_bytes(txt) {
	if (!txt)
		return null;

	let bytes = [];
	let lines = split(txt, '\n');

	for (let raw_line in lines) {
		let line = trim(raw_line);

		if (length(line) == 0)
			continue;

		/* Continuous pure hex stream (e.g., swconfig get sfp_eeprom) */
		if (length(line) >= 32 && match(line, /^[0-9a-fA-F]+$/) && (length(line) % 2) == 0) {
			for (let i = 0; i < length(line); i += 2)
				push(bytes, hex(substr(line, i, 2)));
			continue;
		}

		let colon = index(line, ':');

		if (colon >= 0) {
			let hdr = substr(line, 0, colon);

			if (!match(hdr, /^(0[xX])?[0-9a-fA-F]+$/))
				continue;

			let rest = substr(line, colon + 1);
			let toks = match(rest, /[0-9a-fA-F][0-9a-fA-F]/g);

			if (toks) {
				for (let t in toks)
					push(bytes, hex(t[0]));
			}
			continue;
		}

		/* Bare whitespace-separated 2-hex-digit tokens */
		if (match(line, /^[0-9a-fA-F][0-9a-fA-F]([ \t]+[0-9a-fA-F][0-9a-fA-F])*$/)) {
			let toks = match(line, /[0-9a-fA-F][0-9a-fA-F]/g);

			if (toks) {
				for (let t in toks)
					push(bytes, hex(t[0]));
			}
		}
	}

	return length(bytes) >= 96 ? bytes : null;
}

const ID_NAMES = {
	'0x00': 'Unknown or unspecified',
	'0x01': 'GBIC',
	'0x02': 'Module/connector soldered to motherboard (SFF-8472)',
	'0x03': 'SFP or SFP+',
	'0x04': '300 pin XBI',
	'0x05': 'XENPAK',
	'0x06': 'XFP',
	'0x07': 'XFF',
	'0x08': 'XFP-E',
	'0x09': 'XPAK',
	'0x0a': 'X2',
	'0x0b': 'DWDM-SFP/SFP+',
	'0x0c': 'QSFP',
	'0x0d': 'QSFP+',
	'0x0e': 'CXP',
	'0x0f': 'Shielded Mini Multilane HD 4X',
	'0x10': 'Shielded Mini Multilane HD 8X',
	'0x11': 'QSFP28',
	'0x12': 'CXP2',
	'0x13': 'CDFP (Style 1/Style 2)',
	'0x14': 'Shielded Mini Multilane HD 4X Fanout Cable',
	'0x15': 'Shielded Mini Multilane HD 8X Fanout Cable',
	'0x16': 'CDFP (Style 3)',
	'0x17': 'microQSFP',
	'0x18': 'QSFP-DD',
	'0x19': 'OSFP',
	'0x1e': 'QSFP+ or later with CMIS',
};

const CONNECTOR_NAMES = {
	'0x00': 'Unknown or unspecified',
	'0x01': 'SC',
	'0x02': 'Fibre Channel Style 1 copper',
	'0x03': 'Fibre Channel Style 2 copper',
	'0x04': 'BNC/TNC',
	'0x05': 'Fibre Channel coax headers',
	'0x06': 'FiberJack',
	'0x07': 'LC',
	'0x08': 'MT-RJ',
	'0x09': 'MU',
	'0x0a': 'SG',
	'0x0b': 'Optical pigtail',
	'0x0c': 'MPO 1x12',
	'0x0d': 'MPO 2x16',
	'0x20': 'HSSDC II',
	'0x21': 'Copper pigtail',
	'0x22': 'RJ45',
	'0x23': 'No separable connector',
	'0x24': 'MXC 2x16',
};

const ENCODING_NAMES = {
	'0x00': 'Unspecified',
	'0x01': '8B/10B',
	'0x02': '4B/5B',
	'0x03': 'NRZ',
	'0x04': 'Manchester',
	'0x05': 'SONET Scrambled',
	'0x06': '64B/66B',
	'0x07': '256B/257B',
	'0x08': 'PAM4',
};

const EXT_COMPLIANCE_NAMES = {
	'0x01': '100G AOC or 25GAUI C2M AOC (BER 5e-5)',
	'0x02': '100GBASE-SR4 or 25GBASE-SR',
	'0x03': '100GBASE-LR4 or 25GBASE-LR',
	'0x04': '100GBASE-ER4 or 25GBASE-ER',
	'0x05': '100GBASE-SR10',
	'0x06': '100G CWDM4',
	'0x07': '100G PSM4 Parallel SMF',
	'0x08': '100G ACC or 25GAUI C2M ACC (BER 5e-5)',
	'0x0b': '100GBASE-CR4 or 25GBASE-CR CA-L',
	'0x0c': '25GBASE-CR CA-S',
	'0x0d': '25GBASE-CR CA-N',
	'0x16': '10GBASE-T with SFI',
	'0x18': '100G AOC or 25GAUI C2M AOC (BER 1e-12)',
	'0x19': '100G ACC or 25GAUI C2M ACC (BER 1e-12)',
	'0x1a': '100GE-DWDM2',
	'0x1b': '100G 1550nm WDM (4 wavelengths)',
	'0x1c': '10GBASE-T Short Reach',
	'0x1d': '5GBASE-T',
	'0x1e': '2.5GBASE-T',
	'0x1f': '40G SWDM4',
	'0x20': '100G SWDM4',
	'0x21': '100G PAM4 BiDi',
	'0x22': '4WDM-10 MSA',
	'0x23': '4WDM-20 MSA',
	'0x24': '4WDM-40 MSA',
	'0x25': '100GBASE-DR',
	'0x26': '100GBASE-FR1',
	'0x27': '100GBASE-LR1',
	'0x30': 'Active Copper Cable (50G/100G/200G, BER 1e-6)',
	'0x31': 'Active Optical Cable (50G/100G/200G, BER 1e-6)',
	'0x32': 'Active Copper Cable (50G/100G/200G, BER 2.6e-4)',
	'0x33': 'Active Optical Cable (50G/100G/200G, BER 2.6e-4)',
	'0x40': '50GBASE-CR / 100GBASE-CR2 / 200GBASE-CR4',
	'0x41': '50GBASE-SR / 100GBASE-SR2 / 200GBASE-SR4',
	'0x42': '50GBASE-FR / 200GBASE-DR4',
	'0x43': '200GBASE-FR4',
	'0x44': '200G 1550nm PSM4',
	'0x45': '50GBASE-LR',
	'0x46': '200GBASE-LR4',
	'0x50': '64GFC EA',
	'0x51': '64GFC SW',
	'0x52': '64GFC LW',
	'0x53': '128GFC EA',
	'0x54': '128GFC SW',
	'0x55': '128GFC LW',
};

const SFF8472_REV_NAMES = {
	'0x00': 'None',
	'0x01': '9.3',
	'0x02': '9.5',
	'0x03': '10.2',
	'0x04': '10.4',
	'0x05': '11.0',
	'0x06': '11.3',
	'0x07': '11.4',
	'0x08': '12.0',
	'0x09': '12.3',
};

function parse_sff8472_hex(b, iface) {
	if (!b || length(b) < 96)
		return null;

	let id0 = b[0];
	let identifier_hex = sprintf('0x%02x', id0);
	let identifier = ID_NAMES[identifier_hex] || sprintf('Reserved/Unknown (%s)', identifier_hex);

	if (id0 != 0x01 && id0 != 0x02 && id0 != 0x03 && id0 != 0x0b) {
		return {
			iface,
			present: true,
			readable: true,
			error: sprintf('Unsupported EEPROM format (%s)', identifier_hex),
			unsupported_format: true,
			identifier,
			identifier_hex,
			transceiver_type: [],
			options: [],
			reach: {},
			checksum: null,
			ddm_supported: false,
			calibration: 'none',
			diagnostics: {},
			alarms: {},
			warnings: {},
			thresholds: {},
		};
	}

	let ext_identifier = b[1] == 0x04 ?
		'Function defined by serial ID only' :
		sprintf('0x%02x', b[1]);

	let conn_hex = sprintf('0x%02x', b[2]);
	let connector = CONNECTOR_NAMES[conn_hex] || conn_hex;

	let transceiver_type = [];
	/* Byte 3: 10G Ethernet & Infiniband */
	if (b[3] & 0x80) push(transceiver_type, '10GBASE-ER');
	if (b[3] & 0x40) push(transceiver_type, '10GBASE-LRM');
	if (b[3] & 0x20) push(transceiver_type, '10GBASE-LR');
	if (b[3] & 0x10) push(transceiver_type, '10GBASE-SR');
	if (b[3] & 0x08) push(transceiver_type, '1X SX');
	if (b[3] & 0x04) push(transceiver_type, '1X LX');
	if (b[3] & 0x02) push(transceiver_type, '1X Copper Active');
	if (b[3] & 0x01) push(transceiver_type, '1X Copper Passive');

	/* Byte 4-5: SONET/ESCON compliance */
	if (b[4] & 0x08) push(transceiver_type, 'OC-192 Short Reach');
	if (b[4] & 0x04) push(transceiver_type, 'OC-192 Intermediate Reach');
	if (b[4] & 0x02) push(transceiver_type, 'OC-192 Long Reach');
	if (b[4] & 0x01) push(transceiver_type, 'OC-48 Long Reach');
	if (b[5] & 0x40) push(transceiver_type, 'OC-48 Intermediate Reach');
	if (b[5] & 0x20) push(transceiver_type, 'OC-48 Short Reach');

	/* Byte 6: 1G / 100M Ethernet */
	if (b[6] & 0x80) push(transceiver_type, 'BASE-PX');
	if (b[6] & 0x40) push(transceiver_type, 'BASE-BX10');
	if (b[6] & 0x20) push(transceiver_type, '100BASE-FX');
	if (b[6] & 0x10) push(transceiver_type, '100BASE-LX/LX10');
	if (b[6] & 0x08) push(transceiver_type, '1000BASE-T');
	if (b[6] & 0x04) push(transceiver_type, '1000BASE-CX');
	if (b[6] & 0x02) push(transceiver_type, '1000BASE-LX');
	if (b[6] & 0x01) push(transceiver_type, '1000BASE-SX');

	/* Byte 8: SFP+ Cable Technology */
	if (b[8] & 0x08) push(transceiver_type, 'Active Cable');
	if (b[8] & 0x04) push(transceiver_type, 'Passive Cable');

	/* Byte 7 & 10: Fibre Channel media/speed hints when needed */
	if (b[10] & 0x80) push(transceiver_type, '1200 MBytes/sec (FC)');
	if (b[10] & 0x40) push(transceiver_type, '800 MBytes/sec (FC)');
	if (b[10] & 0x10) push(transceiver_type, '400 MBytes/sec (FC)');
	if (b[10] & 0x04) push(transceiver_type, '200 MBytes/sec (FC)');
	if (b[10] & 0x01) push(transceiver_type, '100 MBytes/sec (FC)');

	/* Byte 36: Extended Specification Compliance Code (read UNGATED) */
	let ext_compliance = null;

	if (b[36] != 0x00) {
		let ec_hex = sprintf('0x%02x', b[36]);
		ext_compliance = EXT_COMPLIANCE_NAMES[ec_hex] || sprintf('Extended (%s)', ec_hex);
		push(transceiver_type, ext_compliance);
	}

	let enc_hex = sprintf('0x%02x', b[11]);
	let encoding = ENCODING_NAMES[enc_hex] || enc_hex;

	let nominal_bitrate_mbps = null;
	let br_margin_max_pct = null;
	let br_margin_min_pct = null;

	if (b[12] == 0xff) {
		if (b[66] > 0)
			nominal_bitrate_mbps = b[66] * 250;
	} else if (b[12] > 0) {
		nominal_bitrate_mbps = b[12] * 100;
		br_margin_max_pct = b[66];
		br_margin_min_pct = b[67];
	}

	let is_passive_cu = (b[8] & 0x04) != 0;
	let is_active_cu = (b[8] & 0x08) != 0;
	let is_rj45 = (b[36] == 0x16 || b[36] == 0x1c || b[36] == 0x1d || b[36] == 0x1e ||
		(b[6] & 0x08) != 0 || b[2] == 0x22);
	let raw_wl = u16_be(b, 60);

	let media_type = 'Unknown';
	let wavelength = null;
	let cu_compliance = null;

	if (is_passive_cu) {
		media_type = 'Passive Copper';
		let cu_bits = [];
		if (b[60] & 0x01) push(cu_bits, 'SFF-8431 Appendix E');
		if (b[60] & 0x02) push(cu_bits, 'SFF-8431 Limiting');
		cu_compliance = length(cu_bits) > 0 ? join(', ', cu_bits) :
			(b[60] ? sprintf('0x%02x', b[60]) : null);
	} else if (is_active_cu) {
		media_type = 'Active Cable';
		let cu_bits = [];
		if (b[60] & 0x01) push(cu_bits, 'SFF-8431 Appendix E');
		if (b[60] & 0x02) push(cu_bits, 'SFF-8431 Limiting');
		if (b[60] & 0x04) push(cu_bits, 'FC-PI-4 Limiting');
		if (b[60] & 0x08) push(cu_bits, 'SFF-8431 Limiting (Active)');
		cu_compliance = length(cu_bits) > 0 ? join(', ', cu_bits) :
			(b[60] ? sprintf('0x%02x', b[60]) : null);
	} else if (is_rj45) {
		media_type = 'Copper (RJ45)';
	} else if ((b[3] & 0xf0) || (b[6] & 0xf7) || raw_wl > 0) {
		media_type = 'Fiber';
		if (raw_wl > 0)
			wavelength = raw_wl;
	} else if (b[2] == 0x21) {
		media_type = 'Passive Copper';
	}

	let is_copper = is_passive_cu || is_active_cu || is_rj45 || b[2] == 0x21;
	let reach = {
		smf_km: b[14] > 0 ? b[14] : null,
		smf_m: b[15] > 0 ? b[15] * 100 : null,
		om1_m: b[17] > 0 ? b[17] * 10 : null,
		om2_m: b[16] > 0 ? b[16] * 10 : null,
		om3_m: b[19] > 0 ? b[19] * 10 : null,
		copper_m: (is_copper && b[18] > 0) ? b[18] : null,
	};
	if (!is_copper && b[18] > 0)
		reach.om4_m = b[18] * 10;

	let options = [];
	if (b[64] & 0x20) push(options, 'Power Level 2/3');
	if (b[64] & 0x10) push(options, 'Paging Implemented');
	if (b[64] & 0x08) push(options, 'Retimer/CDR');
	if (b[64] & 0x04) push(options, 'Cooled Transceiver');
	if (b[64] & 0x02) push(options, 'Power Level Declaration');
	if (b[64] & 0x01) push(options, 'Linear Receiver Output');
	if (b[65] & 0x80) push(options, 'Rx Decision Threshold');
	if (b[65] & 0x40) push(options, 'Tunable Transmitter');
	if (b[65] & 0x20) push(options, 'RATE_SELECT');
	if (b[65] & 0x10) push(options, 'TX_DISABLE');
	if (b[65] & 0x08) push(options, 'TX_FAULT');
	if (b[65] & 0x04) push(options, 'RX_LOS Inverted');
	if (b[65] & 0x02) push(options, 'RX_LOS');

	let vendor_name = read_ascii_field(b, 20, 16);
	let vendor_oui = sprintf('%02x:%02x:%02x', b[37], b[38], b[39]);
	let vendor_pn = read_ascii_field(b, 40, 16);
	let vendor_rev = read_ascii_field(b, 56, 4);
	let vendor_sn = read_ascii_field(b, 68, 16);
	let date_code = read_ascii_field(b, 84, 8);
	let rev_hex = sprintf('0x%02x', b[94]);
	let sff8472_rev = SFF8472_REV_NAMES[rev_hex] || rev_hex;

	let sum_base = 0;
	for (let i = 0; i < 63; i++)
		sum_base += b[i];
	let cc_base_expected = sum_base & 0xff;
	let cc_base_actual = b[63];

	let sum_ext = 0;
	for (let i = 64; i < 95; i++)
		sum_ext += b[i];
	let cc_ext_expected = sum_ext & 0xff;
	let cc_ext_actual = b[95];

	let checksum = {
		cc_base_ok: cc_base_expected == cc_base_actual,
		cc_ext_ok: cc_ext_expected == cc_ext_actual,
		cc_base_expected,
		cc_base_actual,
		cc_ext_expected,
		cc_ext_actual,
	};

	let ddm_supported = (b[92] & 0x40) != 0;
	let calibration = 'none';
	if (ddm_supported) {
		if ((b[92] & 0x10) && !(b[92] & 0x20))
			calibration = 'external';
		else if (b[92] & 0x20)
			calibration = 'internal';
	}

	let diag = {};
	let alarms = {};
	let warnings = {};
	let thresholds = {};

	if (ddm_supported && length(b) >= 512) {
		let a2 = 256;
		let t_slp = 1.0, t_off = 0.0;
		let v_slp = 1.0, v_off = 0.0;
		let i_slp = 1.0, i_off = 0.0;
		let tx_slp = 1.0, tx_off = 0.0;
		let rx4 = 0.0, rx3 = 0.0, rx2 = 0.0, rx1 = 1.0, rx0 = 0.0;

		if (calibration == 'external') {
			i_slp = b[a2 + 76] + b[a2 + 77] / 256.0;
			i_off = s16_be(b, a2 + 78);
			tx_slp = b[a2 + 80] + b[a2 + 81] / 256.0;
			tx_off = s16_be(b, a2 + 82);
			t_slp = b[a2 + 84] + b[a2 + 85] / 256.0;
			t_off = s16_be(b, a2 + 86);
			v_slp = b[a2 + 88] + b[a2 + 89] / 256.0;
			v_off = s16_be(b, a2 + 90);

			rx4 = decode_be_f32(b, a2 + 56);
			rx3 = decode_be_f32(b, a2 + 60);
			rx2 = decode_be_f32(b, a2 + 64);
			rx1 = decode_be_f32(b, a2 + 68);
			rx0 = decode_be_f32(b, a2 + 72);
		}

		let conv_t = (off) => (s16_be(b, a2 + off) * t_slp + t_off) / 256.0;
		let conv_v = (off) => (u16_be(b, a2 + off) * v_slp + v_off) / 10000.0;
		let conv_i = (off) => {
			let ma = (u16_be(b, a2 + off) * i_slp + i_off) / 500.0;
			return ma < 0 ? 0.0 : ma;
		};
		let conv_tx = (off) => {
			let mw = (u16_be(b, a2 + off) * tx_slp + tx_off) / 10000.0;
			return mw < 0 ? 0.0 : mw;
		};
		let conv_rx = (off) => {
			let r = u16_be(b, a2 + off);
			let uw10 = (rx4 * pow(r, 4)) + (rx3 * pow(r, 3)) + (rx2 * pow(r, 2)) + (rx1 * r) + rx0;
			let mw = uw10 / 10000.0;
			return mw < 0 ? 0.0 : mw;
		};

		diag.temperature_c = conv_t(96);
		diag.voltage_v = conv_v(98);
		diag.bias_current_ma = conv_i(100);
		diag.tx_power_mw = conv_tx(102);
		diag.tx_power_dbm = mw_to_dbm(diag.tx_power_mw);
		diag.rx_power_mw = conv_rx(104);
		diag.rx_power_dbm = mw_to_dbm(diag.rx_power_mw);
		diag.rx_power_type = (b[92] & 0x08) ? 'average' : 'OMA';

		let st = b[a2 + 110];
		diag.status_bits = st;
		diag.tx_disable = (st & 0x80) != 0;
		diag.tx_fault = (st & 0x04) != 0;
		diag.rx_los = (st & 0x02) != 0;

		if (b[93] & 0x80) {
			let a0f = b[a2 + 112];
			let a1f = b[a2 + 113];
			alarms = {
				temp_high: (a0f & 0x80) != 0,
				temp_low: (a0f & 0x40) != 0,
				voltage_high: (a0f & 0x20) != 0,
				voltage_low: (a0f & 0x10) != 0,
				tx_bias_high: (a0f & 0x08) != 0,
				tx_bias_low: (a0f & 0x04) != 0,
				tx_power_high: (a0f & 0x02) != 0,
				tx_power_low: (a0f & 0x01) != 0,
				rx_power_high: (a1f & 0x80) != 0,
				rx_power_low: (a1f & 0x40) != 0,
			};

			let w0f = b[a2 + 116];
			let w1f = b[a2 + 117];
			warnings = {
				temp_high: (w0f & 0x80) != 0,
				temp_low: (w0f & 0x40) != 0,
				voltage_high: (w0f & 0x20) != 0,
				voltage_low: (w0f & 0x10) != 0,
				tx_bias_high: (w0f & 0x08) != 0,
				tx_bias_low: (w0f & 0x04) != 0,
				tx_power_high: (w0f & 0x02) != 0,
				tx_power_low: (w0f & 0x01) != 0,
				rx_power_high: (w1f & 0x80) != 0,
				rx_power_low: (w1f & 0x40) != 0,
			};

			thresholds = {
				temp_high_c: conv_t(0),
				temp_low_c: conv_t(2),
				temp_high_warn_c: conv_t(4),
				temp_low_warn_c: conv_t(6),
				voltage_high_v: conv_v(8),
				voltage_low_v: conv_v(10),
				voltage_high_warn_v: conv_v(12),
				voltage_low_warn_v: conv_v(14),
				tx_bias_high_ma: conv_i(16),
				tx_bias_low_ma: conv_i(18),
				tx_bias_high_warn_ma: conv_i(20),
				tx_bias_low_warn_ma: conv_i(22),
				tx_power_high_mw: conv_tx(24),
				tx_power_low_mw: conv_tx(26),
				tx_power_high_warn_mw: conv_tx(28),
				tx_power_low_warn_mw: conv_tx(30),
				rx_power_high_mw: conv_rx(32),
				rx_power_low_mw: conv_rx(34),
				rx_power_high_warn_mw: conv_rx(36),
				rx_power_low_warn_mw: conv_rx(38),
			};
		}
	}

	return {
		iface,
		present: true,
		readable: true,
		error: null,
		unsupported_format: false,
		checksum,
		identifier,
		identifier_hex,
		ext_identifier,
		connector,
		media_type,
		transceiver_type,
		ext_compliance,
		encoding,
		nominal_bitrate_mbps,
		br_margin_max_pct,
		br_margin_min_pct,
		wavelength,
		cu_compliance,
		reach,
		options,
		vendor_name,
		vendor_oui,
		vendor_pn,
		vendor_rev,
		vendor_sn,
		date_code,
		sff8472_rev,
		ddm_supported,
		calibration,
		diagnostics: diag,
		alarms,
		warnings,
		thresholds,
	};
}

function parse_ethtool_json(eth_data, iface) {
	/* ethtool 7+ --json -m outputs a JSON array with one element */
	let data = null;

	if (type(eth_data) == 'array' && length(eth_data) > 0)
		data = eth_data[0];
	else if (type(eth_data) == 'object')
		data = eth_data;
	else
		return null;

	let identifier = data.identifier_description || null;

	if (!identifier)
		return null;

	let connector = data.connector_description || null;
	let wavelength = data.laser_wavelength != null ? +data.laser_wavelength : null;

	let vendor_oui = type(data.vendor_oui) == 'array' && length(data.vendor_oui) >= 3 ?
		sprintf('%02x:%02x:%02x',
			data.vendor_oui[0],
			data.vendor_oui[1],
			data.vendor_oui[2]) : null;

	let transceiver_types = [];
	let tt = data.transceiver_type;

	if (type(tt) == 'array') {
		for (let t in tt) {
			if (type(t) == 'string' && length(t) > 0)
				push(transceiver_types, t);
		}
	} else if (type(tt) == 'string' && length(tt) > 0) {
		push(transceiver_types, tt);
	}

	let bias = data.laser_tx_bias_current;
	let tx_val = data.transmit_avg_optical_power;
	let rx_obj = data.rx_power;
	let rx_arr = (type(rx_obj) == 'object' && type(rx_obj.values) == 'array') ? rx_obj.values : null;

	let is_multi_ch = type(bias) == 'array' || type(tx_val) == 'array' || rx_arr != null;
	let ch_count = 1;

	if (type(bias) == 'array')
		ch_count = max(ch_count, length(bias));
	if (type(tx_val) == 'array')
		ch_count = max(ch_count, length(tx_val));
	if (rx_arr != null)
		ch_count = max(ch_count, length(rx_arr));

	ch_count = min(ch_count, 4);

	let diag = {};

	diag.temperature_c = data.module_temperature_measurement != null ?
		+data.module_temperature_measurement : null;
	diag.voltage_v = data.module_voltage_measurement != null ?
		+data.module_voltage_measurement : null;

	if (is_multi_ch) {
		for (let ch = 0; ch < ch_count; ch++) {
			let ci = ch + 1;

			diag[`bias_current_ma_ch${ci}`] =
				(type(bias) == 'array' && bias[ch] != null) ? +bias[ch] : null;

			let tx_mw = (type(tx_val) == 'array' && tx_val[ch] != null) ? +tx_val[ch] : null;
			diag[`tx_power_mw_ch${ci}`] = tx_mw;
			diag[`tx_power_dbm_ch${ci}`] = mw_to_dbm(tx_mw);

			let rx_mw = (rx_arr != null && rx_arr[ch] != null) ? +rx_arr[ch] : null;
			diag[`rx_power_mw_ch${ci}`] = rx_mw;
			diag[`rx_power_dbm_ch${ci}`] = mw_to_dbm(rx_mw);
		}

		diag.bias_current_ma = diag.bias_current_ma_ch1;
		diag.tx_power_mw = diag.tx_power_mw_ch1;
		diag.tx_power_dbm = diag.tx_power_dbm_ch1;
		diag.rx_power_mw = diag.rx_power_mw_ch1;
		diag.rx_power_dbm = diag.rx_power_dbm_ch1;
	} else {
		diag.bias_current_ma = bias != null ? +bias : null;
		diag.tx_power_mw = tx_val != null ? +tx_val : null;
		diag.tx_power_dbm = mw_to_dbm(diag.tx_power_mw);

		let rx_val = (type(rx_obj) == 'object') ? rx_obj.value : null;
		diag.rx_power_mw = rx_val != null ? +rx_val : null;
		diag.rx_power_dbm = mw_to_dbm(diag.rx_power_mw);
	}

	const alarm_map = {
		'laser_bias_current_high_alarm': 'tx_bias_high',
		'laser_output_power_high_alarm': 'tx_power_high',
		'laser_tx_power_high_alarm': 'tx_power_high',
		'laser_bias_current_low_alarm': 'tx_bias_low',
		'laser_output_power_low_alarm': 'tx_power_low',
		'laser_tx_power_low_alarm': 'tx_power_low',
		'module_temperature_high_alarm': 'temp_high',
		'module_temperature_low_alarm': 'temp_low',
		'module_voltage_high_alarm': 'voltage_high',
		'module_voltage_low_alarm': 'voltage_low',
		'laser_rx_power_high_alarm': 'rx_power_high',
		'laser_rx_power_low_alarm': 'rx_power_low',
	};

	const warning_map = {
		'laser_bias_current_high_warning': 'tx_bias_high',
		'laser_output_power_high_warning': 'tx_power_high',
		'laser_tx_power_high_warning': 'tx_power_high',
		'laser_bias_current_low_warning': 'tx_bias_low',
		'laser_output_power_low_warning': 'tx_power_low',
		'laser_tx_power_low_warning': 'tx_power_low',
		'module_temperature_high_warning': 'temp_high',
		'module_temperature_low_warning': 'temp_low',
		'module_voltage_high_warning': 'voltage_high',
		'module_voltage_low_warning': 'voltage_low',
		'laser_rx_power_high_warning': 'rx_power_high',
		'laser_rx_power_low_warning': 'rx_power_low',
	};

	function map_flags(src, map) {
		let out = {};

		for (let json_key, out_key in map) {
			let val = src[json_key];

			if (val == null)
				continue;

			if (type(val) == 'array') {
				let has = false;
				for (let v in val) {
					if (v) {
						has = true;
						break;
					}
				}
				out[out_key] = has;
			} else {
				out[out_key] = !!val;
			}
		}

		return out;
	}

	let alarms = map_flags(data, alarm_map);
	let warnings = map_flags(data, warning_map);

	function get_thr(obj, key) {
		if (type(obj) != 'object')
			return null;

		return obj[key] != null ? +obj[key] : null;
	}

	let thresholds = {};
	const thr_map = {
		'module_temperature': { h: 'temp_high_c', l: 'temp_low_c', hw: 'temp_high_warn_c', lw: 'temp_low_warn_c' },
		'module_voltage': { h: 'voltage_high_v', l: 'voltage_low_v', hw: 'voltage_high_warn_v', lw: 'voltage_low_warn_v' },
		'laser_bias_current': { h: 'tx_bias_high_ma', l: 'tx_bias_low_ma', hw: 'tx_bias_high_warn_ma', lw: 'tx_bias_low_warn_ma' },
		'laser_output_power': { h: 'tx_power_high_mw', l: 'tx_power_low_mw', hw: 'tx_power_high_warn_mw', lw: 'tx_power_low_warn_mw' },
		'laser_rx_power': { h: 'rx_power_high_mw', l: 'rx_power_low_mw', hw: 'rx_power_high_warn_mw', lw: 'rx_power_low_warn_mw' },
	};

	for (let src_key, out_keys in thr_map) {
		let obj = data[src_key];

		if (type(obj) == 'object') {
			thresholds[out_keys.h] = get_thr(obj, 'high_alarm_threshold');
			thresholds[out_keys.l] = get_thr(obj, 'low_alarm_threshold');
			let hw = get_thr(obj, 'high_warning_threshold');
			let lw = get_thr(obj, 'low_warning_threshold');
			if (hw != null) thresholds[out_keys.hw] = hw;
			if (lw != null) thresholds[out_keys.lw] = lw;
		}
	}

	let ddm_sup = data.optical_diagnostics_support != null ?
		!!data.optical_diagnostics_support :
		(diag.temperature_c != null || diag.voltage_v != null || diag.tx_power_mw != null || diag.rx_power_mw != null);

	return {
		iface,
		present: true,
		readable: true,
		error: null,
		unsupported_format: false,
		identifier,
		connector,
		media_type: data.media_type || (wavelength != null && wavelength > 0 ? 'Fiber' : null),
		encoding: data.encoding_description || null,
		nominal_bitrate_mbps: data.br_nominal != null ? +data.br_nominal : null,
		wavelength,
		vendor_name: data.vendor_name || null,
		vendor_oui,
		vendor_pn: data.vendor_pn || null,
		vendor_rev: data.vendor_rev || null,
		vendor_sn: data.vendor_sn || null,
		date_code: data.date_code || null,
		transceiver_type: transceiver_types,
		ddm_supported: ddm_sup,
		calibration: ddm_sup ? (data.calibration_type || 'internal') : 'none',
		diagnostics: diag,
		alarms,
		warnings,
		thresholds,
	};
}

function scan_debugfs(debugfs_dir, platform_dir) {
	let entries = [];
	let dirs = lsdir(debugfs_dir);

	if (!dirs)
		return entries;

	for (let d in dirs) {
		if (d == '.' || d == '..')
			continue;

		let st_path = debugfs_dir + '/' + d + '/state';

		if (!stat(st_path))
			continue;

		let txt = safe_read_text(st_path);

		if (!txt || index(txt, 'Module state:') < 0)
			continue;

		let m_mod = match(txt, /Module state:[ \t]*([^\r\n]+)/);
		let m_dev = match(txt, /Device state:[ \t]*([^\r\n]+)/);
		let m_sm = match(txt, /Main state:[ \t]*([^\r\n]+)/);
		let m_m0 = match(txt, /moddef0:[ \t]*([0-9]+)/);
		let m_los = match(txt, /rx_los:[ \t]*([0-9]+)/);
		let m_txd = match(txt, /tx_disable:[ \t]*([0-9]+)/);
		let m_txf = match(txt, /tx_fault:[ \t]*([0-9]+)/);

		let ph = read_u32_be(platform_dir + '/' + d + '/of_node/phandle');
		if (ph == null)
			ph = read_u32_be(debugfs_dir + '/' + d + '/of_node/phandle');

		push(entries, {
			name: d,
			phandle: ph,
			mod_state: m_mod ? trim(m_mod[1]) : null,
			dev_state: m_dev ? trim(m_dev[1]) : null,
			sm_state: m_sm ? trim(m_sm[1]) : null,
			gpio_mod_def0: m_m0 ? int(m_m0[1]) : null,
			gpio_los: m_los ? int(m_los[1]) : null,
			gpio_tx_disable: m_txd ? int(m_txd[1]) : null,
			gpio_tx_fault: m_txf ? int(m_txf[1]) : null,
			used: false,
		});
	}

	return entries;
}

function scan_hwmons(hwmon_dir) {
	let entries = [];
	let dirs = lsdir(hwmon_dir);

	if (!dirs)
		return entries;

	for (let h in dirs) {
		if (h == '.' || h == '..')
			continue;

		let hp = hwmon_dir + '/' + h;
		let hname = safe_read_text(hp + '/name');
		let drv = null;
		let compat = safe_read_raw(hp + '/device/of_node/compatible');

		try {
			drv = readlink(hp + '/device/driver');
		} catch (e) {}

		let is_sfp = false;
		if (hname && substr(hname, 0, 3) == 'sfp')
			is_sfp = true;
		if (drv && match(drv, /\/sfp$/))
			is_sfp = true;
		if (compat && index(compat, 'sff,sfp') >= 0)
			is_sfp = true;

		if (!is_sfp)
			continue;

		let dev_link = null;
		try {
			dev_link = readlink(hp + '/device');
		} catch (e) {}

		let dev_name = dev_link ? basename(dev_link) : null;
		let ph = read_u32_be(hp + '/device/of_node/phandle');
		let t_mc = safe_read_int(hp + '/temp1_input');
		let v_mv = safe_read_int(hp + '/in1_input');
		let i_ma = safe_read_int(hp + '/curr1_input');
		let p1_uw = safe_read_int(hp + '/power1_input');
		let p2_uw = safe_read_int(hp + '/power2_input');

		let tx_mw = p1_uw != null ? p1_uw / 1000.0 : null;
		let rx_mw = p2_uw != null ? p2_uw / 1000.0 : null;

		push(entries, {
			hwmon: h,
			name: hname,
			dev_name,
			phandle: ph,
			temperature_c: t_mc != null ? t_mc / 1000.0 : null,
			voltage_v: v_mv != null ? v_mv / 1000.0 : null,
			bias_current_ma: i_ma != null ? +i_ma : null,
			tx_power_mw: tx_mw,
			tx_power_dbm: mw_to_dbm(tx_mw),
			rx_power_mw: rx_mw,
			rx_power_dbm: mw_to_dbm(rx_mw),
		});
	}

	return entries;
}

function debugfs_public(dbg) {
	if (!dbg)
		return null;

	return {
		name: dbg.name,
		mod_state: dbg.mod_state,
		dev_state: dbg.dev_state,
		sm_state: dbg.sm_state,
		gpio_mod_def0: dbg.gpio_mod_def0,
		gpio_los: dbg.gpio_los,
		gpio_tx_disable: dbg.gpio_tx_disable,
		gpio_tx_fault: dbg.gpio_tx_fault,
	};
}

function apply_debugfs_and_hwmon(mod, dbg, hw) {
	if (dbg) {
		mod.debugfs = debugfs_public(dbg);

		if (mod.present && mod.readable && mod.diagnostics && mod.diagnostics.status_bits != null && dbg.gpio_los != null) {
			let a2_los = (mod.diagnostics.status_bits & 0x02) != 0;
			let gpio_los = dbg.gpio_los != 0;

			mod.los_mismatch = (a2_los != gpio_los);
		} else {
			mod.los_mismatch = false;
		}
	} else {
		mod.los_mismatch = false;
	}

	if (hw) {
		if (!mod.diagnostics)
			mod.diagnostics = {};

		let d = mod.diagnostics;
		let used = false;

		if (d.temperature_c == null && hw.temperature_c != null) {
			d.temperature_c = hw.temperature_c;
			used = true;
		}
		if (d.voltage_v == null && hw.voltage_v != null) {
			d.voltage_v = hw.voltage_v;
			used = true;
		}
		if (d.bias_current_ma == null && hw.bias_current_ma != null) {
			d.bias_current_ma = hw.bias_current_ma;
			used = true;
		}
		if (d.tx_power_mw == null && hw.tx_power_mw != null) {
			d.tx_power_mw = hw.tx_power_mw;
			d.tx_power_dbm = hw.tx_power_dbm;
			used = true;
		}
		if (d.rx_power_mw == null && hw.rx_power_mw != null) {
			d.rx_power_mw = hw.rx_power_mw;
			d.rx_power_dbm = hw.rx_power_dbm;
			used = true;
		}

		if (used)
			mod.hwmon_fallback = true;
	}

	if (mod.hwmon_fallback == null)
		mod.hwmon_fallback = false;
}

function read_netdev_link(sys_net, iface) {
	let np = sys_net + '/' + iface;
	let op = safe_read_text(np + '/operstate');
	let carrier = safe_read_int(np + '/carrier');
	let spd = safe_read_int(np + '/speed');
	let dup = safe_read_text(np + '/duplex');

	let lnk = 'down';
	if (op == 'up' || carrier == 1)
		lnk = 'up';
	else if (op)
		lnk = op;

	return {
		link: lnk,
		speed: (spd != null && spd > 0) ? sprintf('%d', spd) : null,
		duplex: dup || null,
	};
}

function parse_sfp_info_text(txt, iface) {
	let fields = {};

	for (let raw_line in split(txt, '\n')) {
		let line = trim(replace(raw_line, '\r', ''));
		let colon = index(line, ':');

		if (colon > 0) {
			let k = trim(substr(line, 0, colon));
			let v = trim(substr(line, colon + 1));

			fields[k] = v;
		}
	}

	let mod_val = fields['Module'];
	if (mod_val && match(mod_val, /Not present/))
		return null;

	if (mod_val && match(mod_val, /Failed to read A0h/)) {
		return {
			iface,
			present: true,
			readable: false,
			error: trim(split(txt, '\n')[0]),
			unsupported_format: false,
			ddm_supported: false,
			calibration: 'none',
			transceiver_type: [],
			options: [],
			reach: {},
			diagnostics: {},
			alarms: {},
			warnings: {},
			thresholds: {},
			_raw_sds1_mode: fields['SerDes1 Mode'] || null,
			_raw_auto_iface: fields['Auto Interface'] || null,
		};
	}

	let tt = [];
	if (fields['Transceiver'] && fields['Transceiver'] != '-') {
		for (let item in split(fields['Transceiver'], ',')) {
			let s = trim(item);
			if (length(s) > 0 && s != 'Unspecified')
				push(tt, s);
		}
	}

	let br = null;
	if (fields['Bitrate']) {
		let bm = match(fields['Bitrate'], /^([0-9]+)/);
		if (bm)
			br = int(bm[1]);
	}

	let wl = null;
	if (fields['Wavelength']) {
		let wm = match(fields['Wavelength'], /^([0-9]+)/);
		if (wm && int(wm[1]) > 0)
			wl = int(wm[1]);
	}

	let reach = {};
	if (fields['Reach'] && fields['Reach'] != '-') {
		for (let part in split(fields['Reach'], ',')) {
			let s = trim(part);
			let m_km = match(s, /^([0-9]+)[ \t]*km[ \t]*\(SMF\)/);
			let m_sm = match(s, /^([0-9]+)[ \t]*m[ \t]*\(SMF\)/);
			let m_o3 = match(s, /^([0-9]+)[ \t]*m[ \t]*\(OM3\)/);
			let m_o2 = match(s, /^([0-9]+)[ \t]*m[ \t]*\(OM2\)/);
			let m_o1 = match(s, /^([0-9]+)[ \t]*m[ \t]*\(OM1\)/);
			let m_cu = match(s, /^([0-9]+)[ \t]*m[ \t]*\(Cu\)/);

			if (m_km) reach.smf_km = int(m_km[1]);
			if (m_sm) reach.smf_m = int(m_sm[1]);
			if (m_o3) reach.om3_m = int(m_o3[1]);
			if (m_o2) reach.om2_m = int(m_o2[1]);
			if (m_o1) reach.om1_m = int(m_o1[1]);
			if (m_cu) reach.copper_m = int(m_cu[1]);
		}
	}

	let diag = {};
	let ddm_str = fields['DDM'] || '';
	let ddm_supported = match(ddm_str, /^Supported/) != null;
	let unsup = match(ddm_str, /unsupported identifier[ \t]+(0x[0-9a-fA-F]+)/);

	function parse_float_field(val, pat) {
		if (!val)
			return null;

		let m = match(val, pat);

		return m ? +m[1] : null;
	}

	if (ddm_supported) {
		diag.temperature_c = parse_float_field(fields['Temperature'], /^(-?[0-9]+(\.[0-9]+)?)/);
		diag.voltage_v = parse_float_field(fields['Voltage'], /^([0-9]+(\.[0-9]+)?)/);
		diag.bias_current_ma = parse_float_field(fields['TX Bias'], /^([0-9]+(\.[0-9]+)?)/);

		let tx_dbm = parse_float_field(fields['TX Power'], /^(-?[0-9]+(\.[0-9]+)?)[ \t]*dBm/);
		let tx_mw = parse_float_field(fields['TX Power'], /^([0-9]+(\.[0-9]+)?)[ \t]*mW/);
		if (tx_dbm != null) {
			diag.tx_power_dbm = tx_dbm;
			diag.tx_power_mw = pow(10, tx_dbm / 10.0);
		} else if (tx_mw != null) {
			diag.tx_power_mw = tx_mw;
			diag.tx_power_dbm = mw_to_dbm(tx_mw);
		}

		let rx_dbm = parse_float_field(fields['RX Power'], /^(-?[0-9]+(\.[0-9]+)?)[ \t]*dBm/);
		let rx_mw = parse_float_field(fields['RX Power'], /^([0-9]+(\.[0-9]+)?)[ \t]*mW/);
		if (rx_dbm != null) {
			diag.rx_power_dbm = rx_dbm;
			diag.rx_power_mw = pow(10, rx_dbm / 10.0);
		} else if (rx_mw != null) {
			diag.rx_power_mw = rx_mw;
			diag.rx_power_dbm = mw_to_dbm(rx_mw);
		}
	}

	let alarms = {};
	if (fields['Alarms'] && fields['Alarms'] != 'None' && fields['Alarms'] != '-') {
		let al = fields['Alarms'];
		if (index(al, 'Temp-High') >= 0) alarms.temp_high = true;
		if (index(al, 'Temp-Low') >= 0) alarms.temp_low = true;
		if (index(al, 'Vcc-High') >= 0) alarms.voltage_high = true;
		if (index(al, 'Vcc-Low') >= 0) alarms.voltage_low = true;
		if (index(al, 'TxBias-High') >= 0) alarms.tx_bias_high = true;
		if (index(al, 'TxBias-Low') >= 0) alarms.tx_bias_low = true;
		if (index(al, 'TxPwr-High') >= 0) alarms.tx_power_high = true;
		if (index(al, 'TxPwr-Low') >= 0) alarms.tx_power_low = true;
		if (index(al, 'RxPwr-High') >= 0) alarms.rx_power_high = true;
		if (index(al, 'RxPwr-Low') >= 0) alarms.rx_power_low = true;
	}

	return {
		iface,
		present: true,
		readable: true,
		error: unsup ? sprintf('Unsupported EEPROM format (%s)', unsup[1]) : null,
		unsupported_format: unsup != null,
		identifier: 'SFP or SFP+',
		identifier_hex: unsup ? unsup[1] : null,
		connector: fields['Connector'] || null,
		media_type: fields['Media'] || null,
		transceiver_type: tt,
		nominal_bitrate_mbps: br,
		wavelength: wl,
		reach,
		options: [],
		vendor_name: (fields['Vendor'] && fields['Vendor'] != 'Unknown') ? fields['Vendor'] : null,
		vendor_oui: fields['OUI'] || null,
		vendor_pn: (fields['Part'] && fields['Part'] != 'Unknown') ? fields['Part'] : null,
		vendor_rev: (fields['Rev'] && fields['Rev'] != '-') ? fields['Rev'] : null,
		vendor_sn: (fields['Serial'] && fields['Serial'] != 'Unknown') ? fields['Serial'] : null,
		date_code: (fields['Date'] && fields['Date'] != '-') ? fields['Date'] : null,
		ddm_supported,
		calibration: fields['Calibration'] ? lc(fields['Calibration']) : 'none',
		diagnostics: diag,
		alarms,
		warnings: {},
		thresholds: {},
		_raw_sds1_mode: fields['SerDes1 Mode'] || null,
		_raw_auto_iface: fields['Auto Interface'] || null,
	};
}

function parse_swconfig_help(txt) {
	let info = {
		num_ports: 0,
		cpu_port: null,
		sw_attrs: {},
		port_attrs: {},
	};

	if (!txt)
		return info;

	let m_ports = match(txt, /ports:[ \t]*([0-9]+)/);
	if (m_ports)
		info.num_ports = int(m_ports[1]);

	let m_cpu = match(txt, /cpu @[ \t]*([0-9]+)/);
	if (m_cpu)
		info.cpu_port = int(m_cpu[1]);

	let section = '';
	for (let raw_line in split(txt, '\n')) {
		let line = trim(replace(raw_line, '\r', ''));

		if (index(line, '--switch') >= 0) {
			section = 'switch';
			continue;
		} else if (index(line, '--vlan') >= 0) {
			section = 'vlan';
			continue;
		} else if (index(line, '--port') >= 0) {
			section = 'port';
			continue;
		}

		let m_attr = match(line, /^Attribute[ \t]+[0-9]+[ \t]+\([^)]+\):[ \t]+([^ \t(]+)/);
		if (m_attr) {
			let aname = m_attr[1];
			if (section == 'switch')
				info.sw_attrs[aname] = true;
			else if (section == 'port')
				info.port_attrs[aname] = true;
		}
	}

	return info;
}

function parse_swconfig_status_all(txt) {
	let res = {
		chip_temp_mc: null,
		serdes: null,
		ports: {},
	};

	if (!txt)
		return res;

	let sds = {};
	let has_sds = false;

	for (let raw_line in split(txt, '\n')) {
		let line = replace(raw_line, '\r', '');
		if (length(line) == 0)
			continue;

		let cols = split(line, '\t');
		if (cols[0] == 'G' && length(cols) >= 3) {
			let k = cols[1];
			let v = cols[2];

			if (k == 'chip_temp_mc' && match(v, /^-?[0-9]+$/)) {
				res.chip_temp_mc = int(v);
			} else if (k == 'sds1_cfg_mode') {
				sds.cfg_mode = v;
				has_sds = true;
			} else if (k == 'sds1_active_mode') {
				sds.active_mode = v;
				has_sds = true;
			} else if (k == 'sds1_auto_mode') {
				sds.auto_mode = v;
				has_sds = true;
			} else if (k == 'sds1_auto_iface') {
				sds.auto_iface = v;
				has_sds = true;
			} else if (k == 'sds1_nway') {
				sds.nway = v;
				has_sds = true;
			} else if (k == 'sds1_nway_active' && match(v, /^-?[0-9]+$/)) {
				sds.nway_active = int(v);
				has_sds = true;
			}
		} else if (cols[0] == 'P' && length(cols) >= 4 && match(cols[1], /^[0-9]+$/)) {
			/* P row columns: P, port, link, speed, duplex, admin_enable, ... */
			let pn = cols[1];
			let admin_en = (length(cols) >= 6 && match(cols[5], /^[0-9]+$/)) ? int(cols[5]) : 1;

			res.ports[pn] = {
				link: (admin_en == 0) ? 'admin_down' : (cols[2] || 'down'),
				speed: (cols[3] && cols[3] != '0' && cols[3] != '-') ? cols[3] : null,
				duplex: (length(cols) >= 5 && cols[4] && cols[4] != '-' && cols[4] != 'unknown') ? cols[4] : null,
			};
		}
	}

	if (has_sds)
		res.serdes = sds;

	return res;
}

function collect_swconfig(swconfig_bin, debugfs_list, hwmon_list, switch_temps, modules) {
	if (!swconfig_bin)
		return;

	if (substr(swconfig_bin, 0, 1) == '/' && !stat(swconfig_bin))
		return;

	let list_out = run_cmd(shellquote(swconfig_bin) + ' list 2>/dev/null');

	if (!list_out)
		return;

	let sw_devs = [];
	for (let raw_line in split(list_out, '\n')) {
		let line = trim(replace(raw_line, '\r', ''));
		let m = match(line, /^Found:[ \t]+([^ \t]+)/);
		if (m)
			push(sw_devs, m[1]);
	}

	for (let sw in sw_devs) {
		let help_txt = run_cmd(shellquote(swconfig_bin) + ' dev ' + shellquote(sw) + ' help 2>/dev/null');
		let help = parse_swconfig_help(help_txt);

		let st_all = { chip_temp_mc: null, serdes: null, ports: {} };
		if (help.sw_attrs.status_all) {
			let st_txt = run_cmd(shellquote(swconfig_bin) + ' dev ' + shellquote(sw) + ' get status_all 2>/dev/null');
			st_all = parse_swconfig_status_all(st_txt);
		} else {
			let t_txt = null;
			if (help.sw_attrs.chip_temp_mc)
				t_txt = run_cmd(shellquote(swconfig_bin) + ' dev ' + shellquote(sw) + ' get chip_temp_mc 2>/dev/null');
			if (t_txt && match(trim(t_txt), /^-?[0-9]+$/))
				st_all.chip_temp_mc = int(trim(t_txt));
		}

		if (st_all.chip_temp_mc != null) {
			push(switch_temps, {
				dev: sw,
				temp_mc: st_all.chip_temp_mc,
				temp_c: st_all.chip_temp_mc / 1000.0,
			});
		}

		let has_port_sfp = help.port_attrs.sfp_eeprom || help.port_attrs.sfp_info;
		let has_sw_sfp = help.sw_attrs.sfp_eeprom || help.sw_attrs.sfp_info;

		if (!has_port_sfp && !has_sw_sfp)
			continue;

		let targets = [];
		if (has_port_sfp && help.num_ports > 0) {
			for (let p = 0; p < help.num_ports; p++) {
				if (help.cpu_port != null && p == help.cpu_port)
					continue;
				push(targets, p);
			}
		} else {
			push(targets, null);
		}

		for (let port in targets) {
			let iface = port != null ? sprintf('%s:p%d', sw, port) : sw;
			let port_prefix = port != null ? (' port ' + sprintf('%d', port)) : '';
			let base_cmd = shellquote(swconfig_bin) + ' dev ' + shellquote(sw) + port_prefix;
			let mod = null;

			let can_eeprom = (port != null) ? help.port_attrs.sfp_eeprom : help.sw_attrs.sfp_eeprom;
			let can_info = (port != null) ? help.port_attrs.sfp_info : help.sw_attrs.sfp_info;

			if (can_eeprom) {
				let eep_out = run_cmd(base_cmd + ' get sfp_eeprom 2>/dev/null');
				if (eep_out) {
					let t = trim(replace(eep_out, '\r', ''));

					if (match(t, /not an SFP slot/i) || match(t, /^Not present/i))
						continue;

					if (match(t, /^Error:/)) {
						mod = {
							iface,
							present: true,
							readable: false,
							error: split(t, '\n')[0],
							unsupported_format: false,
							ddm_supported: false,
							calibration: 'none',
							transceiver_type: [],
							options: [],
							reach: {},
							diagnostics: {},
							alarms: {},
							warnings: {},
							thresholds: {},
						};
					} else {
						let bytes = parse_hex_bytes(t);
						if (bytes)
							mod = parse_sff8472_hex(bytes, iface);
					}
				}
			}

			if (!mod && can_info) {
				let info_out = run_cmd(base_cmd + ' get sfp_info 2>/dev/null');
				if (info_out) {
					let t = trim(replace(info_out, '\r', ''));

					if (match(t, /not an SFP slot/i) || match(t, /Module:[ \t]*Not present/i))
						continue;

					mod = parse_sfp_info_text(t, iface);
				}
			}

			if (!mod)
				continue;

			mod.source = 'swconfig';
			mod.switch_dev = sw;
			mod.switch_port = port;

			if (port != null && st_all.ports['' + port]) {
				let ps = st_all.ports['' + port];
				mod.link = ps.link;
				mod.speed = ps.speed;
				mod.duplex = ps.duplex;
			}

			if (st_all.serdes) {
				mod.serdes = st_all.serdes;
			} else if (mod._raw_sds1_mode || mod._raw_auto_iface) {
				mod.serdes = {
					active_mode: mod._raw_sds1_mode,
					auto_iface: mod._raw_auto_iface,
				};
			} else if (port != null && (help.port_attrs.sfp_mode || help.port_attrs.sfp_nway)) {
				let sds = {};
				if (help.port_attrs.sfp_mode) {
					let sm = run_cmd(base_cmd + ' get sfp_mode 2>/dev/null');
					if (sm) sds.cfg_mode = trim(sm);
				}
				if (help.port_attrs.sfp_nway) {
					let sn = run_cmd(base_cmd + ' get sfp_nway 2>/dev/null');
					if (sn) sds.nway = trim(sn);
				}
				mod.serdes = sds;
			}

			delete mod._raw_sds1_mode;
			delete mod._raw_auto_iface;

			/* Match single unattached debugfs/hwmon SFP device if present on switch board */
			let dbg = null;
			let unattached = [];
			for (let d in debugfs_list) {
				if (!d.used)
					push(unattached, d);
			}
			if (length(unattached) == 1) {
				dbg = unattached[0];
				dbg.used = true;
			}

			let hw = null;
			if (dbg) {
				for (let h in hwmon_list) {
					if (h.dev_name == dbg.name || (dbg.phandle != null && h.phandle == dbg.phandle)) {
						hw = h;
						break;
					}
				}
			} else if (length(hwmon_list) == 1 && !mod.ddm_supported) {
				hw = hwmon_list[0];
			}

			apply_debugfs_and_hwmon(mod, dbg, hw);
			push(modules, mod);
		}
	}
}

function find_netdev_debugfs(sys_net, name, debugfs_list, has_eeprom) {
	let sfp_ph = read_u32_be(sys_net + '/' + name + '/of_node/sfp');

	if (sfp_ph == null && !stat(sys_net + '/' + name + '/of_node'))
		sfp_ph = read_u32_be(sys_net + '/' + name + '/device/of_node/sfp');

	if (sfp_ph != null) {
		for (let d in debugfs_list) {
			if (d.phandle != null && d.phandle == sfp_ph) {
				d.used = true;
				return { dbg: d, sfp_ph, linked_by_phandle: true };
			}
		}
	}

	for (let d in debugfs_list) {
		if (!d.used && d.name == name) {
			d.used = true;
			return { dbg: d, sfp_ph, linked_by_phandle: true };
		}
	}

	if (has_eeprom) {
		let unattached = [];
		for (let d in debugfs_list) {
			if (!d.used)
				push(unattached, d);
		}
		if (length(unattached) == 1) {
			unattached[0].used = true;
			return { dbg: unattached[0], sfp_ph, linked_by_phandle: false };
		}
	}

	return { dbg: null, sfp_ph, linked_by_phandle: false };
}

function rpc_list(opts) {
	opts = opts || {};

	let sys_net = opts.sys_net ?? getenv('SFP_INFO_SYS_NET') ?? '/sys/class/net';
	let debugfs_dir = opts.debugfs ?? getenv('SFP_INFO_DEBUGFS') ?? '/sys/kernel/debug';
	let platform_dir = opts.platform_dev ?? getenv('SFP_INFO_PLATFORM_DEV') ?? '/sys/bus/platform/devices';
	let hwmon_dir = opts.hwmon ?? getenv('SFP_INFO_HWMON') ?? '/sys/class/hwmon';
	let ethtool_bin = opts.ethtool ?? getenv('SFP_INFO_ETHTOOL') ?? '/usr/sbin/ethtool';
	let swconfig_bin = opts.swconfig ?? getenv('SFP_INFO_SWCONFIG') ?? '/sbin/swconfig';

	let eth_ver = get_ethtool_version_info(ethtool_bin);
	let debugfs_list = scan_debugfs(debugfs_dir, platform_dir);
	let hwmon_list = scan_hwmons(hwmon_dir);

	let result = [];
	let switch_temps = [];
	let names = lsdir(sys_net);

	if (names) {
		names = sort(names);
		for (let name in names) {
			if (name == '.' || name == '..')
				continue;

			if (!stat(sys_net + '/' + name + '/device'))
				continue;

			let mod = null;

			if (eth_ver.available) {
				let use_json = (eth_ver.major != null && eth_ver.major >= 7);

				if (use_json) {
					let out = run_json(
						shellquote(ethtool_bin) + ' --json -m ' +
						shellquote(name) + ' 2>/dev/null');

					if (out) {
						try {
							mod = parse_ethtool_json(out, name);
							if (mod)
								mod.source = 'ethtool-json';
						} catch (e) {}
					}
				} else {
					let hex_txt = run_cmd(
						shellquote(ethtool_bin) + ' -m ' +
						shellquote(name) + ' hex on 2>/dev/null');

					if (hex_txt) {
						let bytes = parse_hex_bytes(hex_txt);
						if (bytes) {
							mod = parse_sff8472_hex(bytes, name);
							if (mod)
								mod.source = 'ethtool-hex';
						}
					}
				}
			}

			let link_res = find_netdev_debugfs(sys_net, name, debugfs_list, mod != null);
			let dbg = link_res.dbg;
			let hw = null;

			if (dbg || link_res.sfp_ph != null) {
				for (let h in hwmon_list) {
					if ((dbg && h.dev_name == dbg.name) ||
					    (link_res.sfp_ph != null && h.phandle == link_res.sfp_ph)) {
						hw = h;
						break;
					}
				}
			}

			if (!mod && dbg && link_res.linked_by_phandle &&
			    (dbg.gpio_mod_def0 == 1 || dbg.mod_state == 'error')) {
				mod = {
					iface: name,
					source: 'debugfs',
					present: true,
					readable: false,
					error: sprintf('Failed to read EEPROM (module state: %s)', dbg.mod_state || 'error'),
					unsupported_format: false,
					ddm_supported: false,
					calibration: 'none',
					transceiver_type: [],
					options: [],
					reach: {},
					diagnostics: {},
					alarms: {},
					warnings: {},
					thresholds: {},
				};
			}

			if (!mod)
				continue;

			let nlink = read_netdev_link(sys_net, name);
			mod.link = nlink.link;
			mod.speed = nlink.speed;
			mod.duplex = nlink.duplex;

			apply_debugfs_and_hwmon(mod, dbg, hw);
			push(result, mod);
		}
	}

	collect_swconfig(swconfig_bin, debugfs_list, hwmon_list, switch_temps, result);

	return {
		result,
		modules: result,
		switch_temps,
		ethtool_version: eth_ver.version,
	};
}

const methods = {
	list: { call: () => rpc_list() },
};

return getenv('SFP_INFO_EXPOSE_TEST') ? {
	'luci.sfp-info': methods,
	_test: {
		rpc_list,
		parse_hex_bytes,
		parse_sff8472_hex,
		parse_ethtool_json,
		parse_swconfig_status_all,
		decode_be_f32,
	},
} : {
	'luci.sfp-info': methods,
};
