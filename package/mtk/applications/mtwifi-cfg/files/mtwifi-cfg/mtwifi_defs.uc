#!/usr/bin/env ucode
/*
 * Copyright (C) 2023 hanwckf <hanwckf@vip.qq.com>
 *
 * 	This program is free software; you can redistribute it and/or modify
 * 	it under the terms of the GNU General Public License as published by
 * 	The Free Software Foundation; either version 2 of the License, or
 * 	(at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 */

let mtwifi_defs = {};

mtwifi_defs.max_mbssid = 16;
mtwifi_defs.max_runtime_ap = 4;
mtwifi_defs.max_acl_entry = 129;

mtwifi_defs.vif_cfgs = {
	// dat cfg = default val
	"AuthMode": "OPEN",
	"EncrypType": "NONE",
	"PMFMFPC": "0",
	"PMFMFPR": "0",
	"PMFSHA256": "0",
	"RekeyInterval": "3600",
	"DefaultKeyID": "1",
	"IEEE8021X": "0",
	"Key1Type": "0",
	"Key2Type": "0",
	"Key3Type": "0",
	"Key4Type": "0",
	"PMKCachePeriod": "10",
	"PreAuth": "0",
	"RADIUS_Port": "1812",
	"RADIUS_Server": "0",
	"RekeyMethod": "DISABLE",
	"session_timeout_interval": "0",
	"Wapiifname": "",
	"HideSSID": "0",
	"WirelessMode": "",
	"NoForwarding": "0",
	"MldGroup": "0",
	"EHT_ApEmlsr_mr": "0",
	"EHT_ApEmlsr_mr_OMN": "0",
	"EHT_ApEmlsr_mr_trans_to": "0",
	"EHT_ApT2lmNegoSupport": "0",
	"APSDCapable": "1",
	"WmmCapable": "1",
	"FragThreshold": "2346",
	"RTSThreshold": "2347",
	"HT_AMSDU": "1",
	"HT_AutoBA": "1",
	"HT_BAWinSize": "1024",
	"HT_GI": "1",
	"HT_LDPC": "1",
	"HT_OpMode": "0",
	"HT_PROTECT": "1",
	"HT_STBC": "1",
	"IgmpSnEnable": "1",
	"McastPhyMode": "0",
	"McastMcs": "",
	"RRMEnable": "1",
	"WNMEnable": "1",
	"VHT_BW_SIGNAL": "0",
	"VHT_LDPC": "1",
	"VHT_SGI": "1",
	"VHT_STBC": "1",
	"MuMimoDlEnable": "0",
	"MuMimoUlEnable": "0",
	"MuOfdmaDlEnable": "1",
	"MuOfdmaUlEnable": "1",
	"PpMuMimoDlEnable": "0",
	"PpMuMimoUlEnable": "0",
	"PpOfdmaDlEnable": "1",
	"PpOfdmaUlEnable": "1",
	"DLSCapable": "0",
	"WdsEnable": "0",
	"WscConfMode": "0",
	"TxRate": "0",
	"DtimPeriod": "3",
};

mtwifi_defs.vif_cfgs_idx = {
	"WPAPSK": "12345678",
	"SSID": "",
	"RADIUS_Key": "",
};

mtwifi_defs.vif_mac = {
	"MacAddress": "",
	// "MldAddr": "",
};

mtwifi_defs.vif_acl = {
	"AccessPolicy": "0",
	"AccessControlList": "",
};

mtwifi_defs.chip_cfgs = {
	// uci config = dat config, default value
	"beacon_int": [ "BeaconPeriod", "100" ],
	"whnat": [ "WHNAT", "1" ],
};

mtwifi_defs.reinstall_cfgs = [
	"BssidNum", "WHNAT", "E2pAccessMode",
	"HT_RxStream", "HT_TxStream", "WdsEnable"
];

mtwifi_defs.iwpriv_ap_cfgs = {
	// uci config = iwpriv set cmd, default value
	"kicklow": [ "KickStaRssiLow", "0" ],
	"assocthres": [ "AssocReqRssiThres", "0" ],
};

mtwifi_defs.enc2dat = {
	// enc = AuthMode, EncrypType
	"none": [ "OPEN", "NONE" ],
	"sae": [ "WPA3PSK", "AES" ],
	"sae+ccmp": [ "WPA3PSK", "AES" ],
	"sae+aes": [ "WPA3PSK", "AES" ],
	"sae+gcmp256": [ "WPA3PSK", "GCMP256" ],
	"sae-mixed": [ "WPA2PSKWPA3PSK", "AES" ],
	"sae-mixed+ccmp": [ "WPA2PSKWPA3PSK", "AES" ],
	"sae-mixed+aes": [ "WPA2PSKWPA3PSK", "AES" ],
	"sae-mixed+gcmp256": [ "WPA2PSKWPA3PSK", "GCMP256" ],
	"psk2+tkip+ccmp": [ "WPA2PSK", "TKIPAES" ],
	"psk2+tkip+aes": [ "WPA2PSK", "TKIPAES" ],
	"psk2+tkip": [ "WPA2PSK", "TKIP" ],
	"psk2+ccmp": [ "WPA2PSK", "AES" ],
	"psk2+aes": [ "WPA2PSK", "AES" ],
	"psk2+gcmp256": [ "WPA2PSK", "GCMP256" ],
	"psk2": [ "WPA2PSK", "AES" ],
	"psk+tkip+ccmp": [ "WPAPSK", "TKIPAES" ],
	"psk+tkip+aes": [ "WPAPSK", "TKIPAES" ],
	"psk+tkip": [ "WPAPSK", "TKIP" ],
	"psk+ccmp": [ "WPAPSK", "AES" ],
	"psk+aes": [ "WPAPSK", "AES" ],
	"psk": [ "WPAPSK", "AES" ],
	"psk-mixed+tkip+ccmp": [ "WPAPSKWPA2PSK", "TKIPAES" ],
	"psk-mixed+tkip+aes": [ "WPAPSKWPA2PSK", "TKIPAES" ],
	"psk-mixed+tkip": [ "WPAPSKWPA2PSK", "TKIP" ],
	"psk-mixed+ccmp": [ "WPAPSKWPA2PSK", "AES" ],
	"psk-mixed+aes": [ "WPAPSKWPA2PSK", "AES" ],
	"psk-mixed": [ "WPAPSKWPA2PSK", "AES" ],
	"owe": [ "OWE", "AES" ],
	"owe+ccmp": [ "OWE", "AES" ],
	"owe+aes": [ "OWE", "AES" ],
	"owe+gcmp256": [ "OWE", "GCMP256" ],
};

// Optional aliases for descriptive lookup
mtwifi_defs.wirelessModes = {
	"2g": { "legacy": 9, "ax": 16, "be": 22 },
	"5g": { "legacy": 15, "ax": 17, "be": 23 },
	"6g": { "ax": 18, "be": 24 },
};

mtwifi_defs.bwMap = {
	"20": { "HT_BW": 0, "VHT_BW": 0, "EHT_ApBw": 0 },
	"40": { "HT_BW": 1, "VHT_BW": 0, "EHT_ApBw": 1 },
	"80": { "HT_BW": 1, "VHT_BW": 1, "EHT_ApBw": 2 },
	"160": { "HT_BW": 1, "VHT_BW": 2, "EHT_ApBw": 3 },
	"320": { "HT_BW": 1, "VHT_BW": 2, "EHT_ApBw": 4 },
};

mtwifi_defs.dfs5gSkipList = "52;56;60;64;100;104;108;112;116;120;124;128;132;136;140;144";

mtwifi_defs.encryptionMap = mtwifi_defs.enc2dat;
mtwifi_defs.cipherMap = mtwifi_defs.enc2dat;
mtwifi_defs.apcliEncryptionMap = mtwifi_defs.enc2dat;

mtwifi_defs.pmfMap = {
	"OWE": { "PMFMFPC": 1, "PMFMFPR": 1, "PMFSHA256": 0 },
	"WPA3PSK": { "PMFMFPC": 1, "PMFMFPR": 1, "PMFSHA256": 0 },
	"WPA2PSKWPA3PSK": { "PMFMFPC": 1, "PMFMFPR": 0, "PMFSHA256": 0 },
};

mtwifi_defs.twtMap = {
	"0": 0,
	"1": 1,
	"2": 2,
	"3": 3,
};

mtwifi_defs.mcastRateMap = {
	"6": "0",
	"9": "1",
	"12": "2",
	"18": "3",
	"24": "4",
	"36": "5",
	"48": "6",
	"54": "7",
};

mtwifi_defs.countryRegions = {
	// CountryCode = 2g region, 5g region
	"DB": [ 5, 7 ],
	"AE": [ 1, 0 ],
	"AL": [ 1, 0 ],
	"AR": [ 1, 3 ],
	"AT": [ 1, 1 ],
	"AM": [ 1, 2 ],
	"AU": [ 1, 0 ],
	"AZ": [ 1, 2 ],
	"BE": [ 1, 1 ],
	"BH": [ 1, 0 ],
	"BY": [ 1, 0 ],
	"BO": [ 1, 4 ],
	"BR": [ 1, 1 ],
	"BN": [ 1, 4 ],
	"BG": [ 1, 1 ],
	"BZ": [ 1, 4 ],
	"CA": [ 0, 0 ],
	"CH": [ 1, 1 ],
	"CL": [ 1, 0 ],
	"CN": [ 1, 0 ],
	"CO": [ 0, 0 ],
	"CR": [ 1, 0 ],
	"CY": [ 1, 1 ],
	"CZ": [ 1, 2 ],
	"DE": [ 1, 1 ],
	"DK": [ 1, 1 ],
	"DO": [ 0, 0 ],
	"DZ": [ 1, 0 ],
	"EC": [ 1, 0 ],
	"EG": [ 1, 2 ],
	"EE": [ 1, 1 ],
	"ES": [ 1, 1 ],
	"FI": [ 1, 1 ],
	"FR": [ 1, 1 ],
	"GE": [ 1, 2 ],
	"GB": [ 1, 1 ],
	"GR": [ 1, 1 ],
	"GT": [ 0, 0 ],
	"HN": [ 1, 0 ],
	"HK": [ 1, 0 ],
	"HU": [ 1, 1 ],
	"HR": [ 1, 2 ],
	"IS": [ 1, 1 ],
	"IN": [ 1, 0 ],
	"ID": [ 1, 4 ],
	"IR": [ 1, 4 ],
	"IE": [ 1, 1 ],
	"IL": [ 1, 0 ],
	"IT": [ 1, 1 ],
	"JP": [ 1, 9 ],
	"JO": [ 1, 0 ],
	"KP": [ 1, 5 ],
	"KR": [ 1, 5 ],
	"KW": [ 1, 0 ],
	"KZ": [ 1, 0 ],
	"LB": [ 1, 0 ],
	"LI": [ 1, 1 ],
	"LT": [ 1, 1 ],
	"LU": [ 1, 1 ],
	"LV": [ 1, 1 ],
	"MA": [ 1, 0 ],
	"MC": [ 1, 2 ],
	"MO": [ 1, 0 ],
	"MK": [ 1, 0 ],
	"MX": [ 0, 0 ],
	"MY": [ 1, 0 ],
	"NL": [ 1, 1 ],
	"NO": [ 0, 0 ],
	"NZ": [ 1, 0 ],
	"OM": [ 1, 0 ],
	"PA": [ 0, 0 ],
	"PE": [ 1, 4 ],
	"PH": [ 1, 4 ],
	"PL": [ 1, 1 ],
	"PK": [ 1, 0 ],
	"PT": [ 1, 1 ],
	"PR": [ 0, 0 ],
	"QA": [ 1, 0 ],
	"RO": [ 1, 0 ],
	"RU": [ 1, 0 ],
	"SA": [ 1, 0 ],
	"SG": [ 1, 0 ],
	"SK": [ 1, 1 ],
	"SI": [ 1, 1 ],
	"SV": [ 1, 0 ],
	"SE": [ 1, 1 ],
	"SY": [ 1, 0 ],
	"TH": [ 1, 0 ],
	"TN": [ 1, 2 ],
	"TR": [ 1, 2 ],
	"TT": [ 1, 2 ],
	"TW": [ 0, 3 ],
	"UA": [ 1, 0 ],
	"US": [ 0, 9 ],
	"UY": [ 1, 5 ],
	"UZ": [ 0, 1 ],
	"VE": [ 1, 5 ],
	"VN": [ 1, 0 ],
	"YE": [ 1, 0 ],
	"ZA": [ 1, 1 ],
	"ZW": [ 1, 0 ],
};

mtwifi_defs.countryRegions6G = {
	// 0: 5955-7115 MHz (UNII-5..8), 1: 5955-6425 MHz (UNII-5), 0..7 valid
	"DB": 0,
	"AR": 0,
	"BR": 0,
	"CA": 0,
	"CL": 0,
	"CO": 0,
	"CR": 0,
	"DO": 0,
	"EC": 0,
	"GT": 0,
	"HN": 0,
	"KR": 0,
	"MX": 0,
	"PA": 0,
	"PE": 0,
	"PR": 0,
	"SA": 0,
	"US": 0,
};

mtwifi_defs.countryRdRegion = {
	"DB": "FCC",
	"AR": "FCC",
	"AU": "FCC",
	"BR": "FCC",
	"CA": "FCC",
	"CL": "FCC",
	"CO": "FCC",
	"DO": "FCC",
	"GT": "FCC",
	"JP": "JAP",
	"KR": "KR",
	"MX": "FCC",
	"NZ": "FCC",
	"PA": "FCC",
	"PE": "FCC",
	"PR": "FCC",
	"TW": "FCC",
	"US": "FCC",
};

return mtwifi_defs;
