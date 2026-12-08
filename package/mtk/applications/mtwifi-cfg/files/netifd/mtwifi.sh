#!/bin/sh
#
# Copyright (c) 2023, hanwckf <hanwckf@vip.qq.com>
#

. /lib/netifd/netifd-wireless.sh

init_wireless_driver "$@"

LOCK_FILE="/tmp/mtwifi.lock"

MTWIFI_MAX_AP_IDX=3
MTWIFI_MAX_APCLI_IDX=0
MTWIFI_CFG_IFNAME_KEY="mtwifi_ifname"

drv_mtwifi_init_device_config() {
	config_add_int txpower beacon_int
	config_add_boolean mu_beamformer dbdc_main whnat dfs
	config_add_string country twt
}

drv_mtwifi_init_iface_config() {
	config_add_string 'ssid:string' macfilter bssid kicklow assocthres 'macaddr:macaddr' mcast_rate
	config_add_boolean mlo mlo_emlsr mlo_t2lm wmm hidden isolate ieee80211k bss_transition igmp_snooping
	config_add_int wpa_group_rekey frag rts dtim_period
	config_add_array 'maclist:list(macaddr)'
	config_add_boolean mumimo_dl mumimo_ul ofdma_dl ofdma_ul amsdu autoba uapsd
}

drv_mtwifi_cleanup() {
	return
}

mtwifi_lock() {
	if command -v flock >/dev/null 2>&1; then
		exec 200>>"$LOCK_FILE"
		flock -x 200
	else
		trap 'lock -u "$LOCK_FILE" 2>/dev/null || true' EXIT INT TERM HUP
		lock "$LOCK_FILE"
	fi
}

mtwifi_unlock() {
	if command -v flock >/dev/null 2>&1; then
		flock -u 200 2>/dev/null || true
		exec 200>&- 2>/dev/null || true
	else
		lock -u "$LOCK_FILE" 2>/dev/null || true
		trap - EXIT INT TERM HUP
	fi
}

mtwifi_vif_ap_config() {
	local name="$1"
	local ifname=""
	local disabled=""

	json_select config
	json_get_var disabled disabled
	json_select ..

	[ "$disabled" = "1" ] && return

	json_get_var ifname $MTWIFI_CFG_IFNAME_KEY

	if [ -n "$ifname" ]; then
		logger -t "netifd-mtwifi" "add $ifname to vifidx $name"
		wireless_add_vif "$name" "$ifname"
	fi
}

mtwifi_vif_sta_config() {
	local name="$1"
	local ifname=""
	local disabled=""

	json_select config
	json_get_var disabled disabled
	json_select ..

	[ "$disabled" = "1" ] && return

	json_get_var ifname $MTWIFI_CFG_IFNAME_KEY

	if [ -n "$ifname" ]; then
		logger -t "netifd-mtwifi" "add $ifname to vifidx $name"
		wireless_add_vif "$name" "$ifname"
	fi
}

mtwifi_vif_ap_set_data() {
	local ifname=""
	local disabled=""

	json_select config
	json_get_var disabled disabled
	json_select ..

	[ "$disabled" = "1" ] && return 0

	if [ $AP_IDX -le $MTWIFI_MAX_AP_IDX ]; then
		ifname="${MTWIFI_AP_IF_PREFIX}${AP_IDX}"
		AP_IDX=$((AP_IDX + 1))
	else
		MTWIFI_VIF_LIMIT_ERROR=1
		return 1
	fi

	[ -n "$ifname" ] && json_add_string "$MTWIFI_CFG_IFNAME_KEY" "$ifname"
}

mtwifi_vif_sta_set_data() {
	local ifname=""
	local disabled=""

	json_select config
	json_get_var disabled disabled
	json_select ..

	[ "$disabled" = "1" ] && return 0

	if [ $APCLI_IDX -le $MTWIFI_MAX_APCLI_IDX ]; then
		ifname="${MTWIFI_APCLI_IF_PREFIX}${APCLI_IDX}"
		APCLI_IDX=$((APCLI_IDX + 1))
	else
		MTWIFI_VIF_LIMIT_ERROR=1
		return 1
	fi

	[ -n "$ifname" ] && json_add_string "$MTWIFI_CFG_IFNAME_KEY" "$ifname"
}

drv_mtwifi_setup() {
	ubus -t 120 wait_for network.interface.lan

	local dev="$1"

	json_add_string device "$dev"

	mtwifi_lock

	logger -t "netifd-mtwifi" "up: $dev"

	MTWIFI_AP_IF_PREFIX="$(l1util get $dev ext_ifname)"
	MTWIFI_APCLI_IF_PREFIX="$(l1util get $dev apcli_ifname)"

	MTWIFI_VIF_LIMIT_ERROR=0

	AP_IDX=0
	for_each_interface ap mtwifi_vif_ap_set_data

	APCLI_IDX=0
	for_each_interface sta mtwifi_vif_sta_set_data

	if [ "$MTWIFI_VIF_LIMIT_ERROR" = 1 ]; then
		logger -t mtwifi "Too many active virtual interfaces on $1"
		wireless_setup_failed MTWIFI_VIF_LIMIT
		mtwifi_unlock
		return 1
	fi

	if ! json_dump | /sbin/mtwifi_cfg setup; then
		logger -t "netifd-mtwifi" "mtwifi_cfg setup failed for $dev"
		wireless_setup_failed MTWIFI_CFG_FAILED
		mtwifi_unlock
		return 1
	fi

	for_each_interface ap mtwifi_vif_ap_config
	for_each_interface sta mtwifi_vif_sta_config

	wireless_set_up

	mtwifi_unlock
	[ -x /sbin/smp.sh ] && SMP_FORCE=1 /sbin/smp.sh >/dev/null 2>&1 || true
}

drv_mtwifi_teardown() {
	local dev="$1"

	mtwifi_lock

	logger -t "netifd-mtwifi" "down: $dev"

	/sbin/mtwifi_cfg down "$dev"

	mtwifi_unlock
}

add_driver mtwifi
