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
	config_add_boolean mu_beamformer dbdc_main whnat dfs mlo_managed
	config_add_string country twt
}

drv_mtwifi_init_iface_config() {
	config_add_string 'ssid:string' macfilter bssid kicklow assocthres 'macaddr:macaddr' mcast_rate mlo_group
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
	local netifd_name=""
	local disabled=""

	json_select config
	json_get_var disabled disabled
	json_select ..

	[ "$disabled" = "1" ] && return

	json_get_var ifname $MTWIFI_CFG_IFNAME_KEY
	json_get_var netifd_name mtwifi_netifd_name
	[ -n "$netifd_name" ] || netifd_name="$name"

	if [ -n "$ifname" ]; then
		logger -t "netifd-mtwifi" "add $ifname to vifidx $netifd_name"
		wireless_add_vif "$netifd_name" "$ifname" || MTWIFI_NOTIFY_ERROR=1
	fi
}

mtwifi_vif_sta_config() {
	local name="$1"
	local ifname=""
	local netifd_name=""
	local disabled=""

	json_select config
	json_get_var disabled disabled
	json_select ..

	[ "$disabled" = "1" ] && return

	json_get_var ifname $MTWIFI_CFG_IFNAME_KEY
	json_get_var netifd_name mtwifi_netifd_name
	[ -n "$netifd_name" ] || netifd_name="$name"

	if [ -n "$ifname" ]; then
		logger -t "netifd-mtwifi" "add $ifname to vifidx $netifd_name"
		wireless_add_vif "$netifd_name" "$ifname" || MTWIFI_NOTIFY_ERROR=1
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

mtwifi_prepare_vifs() {
	local dev="$1"
	local configured_dev=""
	json_get_var configured_dev device
	[ "$configured_dev" = "$dev" ] || json_add_string device "$dev"

	MTWIFI_AP_IF_PREFIX="$(l1util get "$dev" ext_ifname)"
	MTWIFI_APCLI_IF_PREFIX="$(l1util get "$dev" apcli_ifname)"
	MTWIFI_VIF_LIMIT_ERROR=0

	AP_IDX=0
	for_each_interface ap mtwifi_vif_ap_set_data

	APCLI_IDX=0
	for_each_interface sta mtwifi_vif_sta_set_data

	if [ "$MTWIFI_VIF_LIMIT_ERROR" = 1 ]; then
		json_add_boolean mtwifi_prepare_failed 1
		return 1
	fi
	return 0
}

mtwifi_check_snapshot_trigger() {
	local mlo_group=""

	json_select config
	json_get_var mlo_group mlo_group
	json_select ..
	if [ -n "$mlo_group" ]; then
		MTWIFI_SNAPSHOT_REQUIRED=1
	fi
}

mtwifi_snapshot_required() {
	local managed=""
	MTWIFI_SNAPSHOT_REQUIRED=0
	json_select config
	json_get_var managed mlo_managed
	json_select ..
	[ "$managed" = "1" ] && MTWIFI_SNAPSHOT_REQUIRED=1
	for_each_interface "" mtwifi_check_snapshot_trigger
	[ "$MTWIFI_SNAPSHOT_REQUIRED" = 1 ]
}

mtwifi_prepare_snapshot_peers() {
	local peers peer peer_dev
	local version generation complete instance
	local epoch_generation="" epoch_instance=""

	if json_is_a mtwifi_epoch object; then
		json_select mtwifi_epoch
		json_get_var epoch_instance instance
		json_get_var epoch_generation generation
		json_select ..
	fi

	if ! json_is_a mtwifi_snapshot object; then
		if mtwifi_snapshot_required; then
			logger -t "netifd-mtwifi" "MLO config for $1 has no same-chip snapshot"
			return 1
		fi
		return 0
	fi

	json_select mtwifi_snapshot
	json_get_vars version generation complete instance
	if [ "$version" != 1 ] || [ "$complete" != 1 ] ||
	   [ "$generation" != "$epoch_generation" ] || [ "$instance" != "$epoch_instance" ]; then
		json_select ..
		logger -t "netifd-mtwifi" "stale or incomplete MLO snapshot for $1"
		return 1
	fi

	if ! json_select members; then
		json_select ..
		logger -t "netifd-mtwifi" "MLO snapshot for $1 has no member list"
		return 1
	fi
	json_get_keys peers
	for peer in $peers; do
		json_select "$peer"
		json_get_var peer_dev device
		if [ -z "$peer_dev" ] || ! mtwifi_prepare_vifs "$peer_dev"; then
			json_select ..
			json_select ..
			json_select ..
			logger -t "netifd-mtwifi" "invalid MLO peer snapshot for $1"
			return 1
		fi
		json_select ..
	done
	json_select ..
	json_select ..
	return 0
}

drv_mtwifi_setup() {
	ubus -t 120 wait_for network.interface.lan

	local dev="$1"

	if ! mtwifi_lock; then
		logger -t "netifd-mtwifi" "unable to lock setup for $dev"
		wireless_setup_failed MTWIFI_LOCK_FAILED
		return 1
	fi

	logger -t "netifd-mtwifi" "up: $dev"
	if ! mtwifi_prepare_vifs "$dev"; then
		logger -t mtwifi "Too many active virtual interfaces on $dev"
		wireless_setup_failed MTWIFI_VIF_LIMIT
		mtwifi_unlock
		return 1
	fi

	if ! mtwifi_prepare_snapshot_peers "$dev"; then
		wireless_setup_failed MTWIFI_SNAPSHOT_STALE
		mtwifi_unlock
		return 1
	fi

	if ! json_dump | /sbin/mtwifi_cfg setup; then
		logger -t "netifd-mtwifi" "mtwifi_cfg setup failed for $dev"
		wireless_setup_failed MTWIFI_CFG_FAILED
		mtwifi_unlock
		return 1
	fi

	MTWIFI_NOTIFY_ERROR=0
	for_each_interface ap mtwifi_vif_ap_config
	for_each_interface sta mtwifi_vif_sta_config
	if [ "$MTWIFI_NOTIFY_ERROR" = 1 ]; then
		logger -t "netifd-mtwifi" "failed to register VIFs for $dev"
		wireless_setup_failed MTWIFI_VIF_NOTIFY_FAILED
		mtwifi_unlock
		return 1
	fi

	if ! wireless_set_up; then
		wireless_setup_failed MTWIFI_SET_UP_FAILED
		mtwifi_unlock
		return 1
	fi

	mtwifi_unlock
	[ -x /sbin/smp.sh ] && SMP_FORCE=1 /sbin/smp.sh >/dev/null 2>&1 || true
}

drv_mtwifi_teardown() {
	local dev="$1"
	local instance=""
	local generation=""
	local epoch=""

	if json_is_a mtwifi_epoch object; then
		json_select mtwifi_epoch
		json_get_vars instance generation
		json_select ..
	fi
	[ -n "$instance" ] && [ -n "$generation" ] && epoch="${instance}:${generation}"

	if ! mtwifi_lock; then
		logger -t "netifd-mtwifi" "unable to lock teardown for $dev"
		return 1
	fi

	logger -t "netifd-mtwifi" "down: $dev"

	if ! /sbin/mtwifi_cfg down "$dev" "$epoch"; then
		logger -t "netifd-mtwifi" "mtwifi_cfg down failed for $dev"
		mtwifi_unlock
		return 1
	fi

	mtwifi_unlock
}

add_driver mtwifi
