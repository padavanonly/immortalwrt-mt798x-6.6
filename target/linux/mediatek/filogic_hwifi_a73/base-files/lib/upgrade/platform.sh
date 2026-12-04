REQUIRE_IMAGE_METADATA=1
RAMFS_COPY_BIN='fitblk blkid dmsetup'

platform_do_upgrade() {
	local board=$(board_name)

	case "$board" in
	mediatek,mt7988a-rfb)
		[ -e /dev/dm-0 ] && dmsetup remove_all
		[ -e /dev/fit0 ] && fitblk /dev/fit0
		[ -e /dev/fitrw ] && fitblk /dev/fitrw
		export_fitblk_bootdev
		case "$CI_METHOD" in
		emmc)
			mmc_do_upgrade "$1"
			;;
		default)
			default_do_upgrade "$1"
			;;
		ubi)
			CI_KERNPART="firmware"
			ubi_do_upgrade "$1"
			;;
		*)
			if grep \"rootfs_data\" /proc/mtd; then
				default_do_upgrade "$1"
			fi
			;;
		esac
		;;
	bananapi,bpi-r4|\
	bananapi,bpi-r4-poe|\
	bananapi,bpi-r4-pro|\
	mediatek,mt7988a-rfb|\
	tplink,tl-7dr7230-rev1.0-sp2|\
	tplink,tl-7dr7299-v1|\
	tplink,tl-7dr7299-v1-dsa)
		fit_do_upgrade "$1"
		;;
	arcadyan,mozart|\
	smartrg,sdg-8733|\
	smartrg,sdg-8733a|\
	smartrg,sdg-8734)
		CI_KERNPART="kernel"
		CI_ROOTPART="rootfs"
		emmc_do_upgrade "$1"
		;;
	*)
		nand_do_upgrade "$1"
		;;
	esac
}

PART_NAME=firmware

platform_check_image() {
	local board=$(board_name)
	local magic="$(get_magic_long "$1")"

	[ "$#" -gt 1 ] && return 1

	case "$board" in
	mediatek,mt7988a-rfb|\
	bananapi,bpi-r4|\
	bananapi,bpi-r4-poe|\
	bananapi,bpi-r4-pro|\
	tplink,tl-7dr7230-rev1.0-sp2|\
	tplink,tl-7dr7299-v1|\
	tplink,tl-7dr7299-v1-dsa)
		[ "$(identify_magic_long "$magic")" != "fit" ] && {
			echo "Invalid image type."
			return 1
		}

		return 0
		;;

	*)
		nand_do_platform_check "$board" "$1"
		return $?
		;;
	esac

	return 0
}

platform_copy_config() {
	case "$(board_name)" in
	mediatek,mt7988a-rfb|\
	bananapi,bpi-r4|\
	bananapi,bpi-r4-poe|\
	bananapi,bpi-r4-pro)
		if [ "$CI_METHOD" = "emmc" ]; then
			emmc_copy_config
		fi
		;;
	arcadyan,mozart|\
	smartrg,sdg-8733|\
	smartrg,sdg-8733a|\
	smartrg,sdg-8734)
		emmc_copy_config
		;;
	esac
}

_qmodem_soft_reboot_dev() {
	local cfg="$1"
	local soft_reboot state at_port i resp
	local sent=0

	config_get soft_reboot "$cfg" soft_reboot
	[ "$soft_reboot" = "1" ] || return 0
	config_get state "$cfg" state
	[ "$state" = "disabled" ] && return 0
	config_get at_port "$cfg" at_port
	[ -n "$at_port" ] && [ -c "$at_port" ] || return 0

	for i in 1 2 3; do
		resp="$(tom_modem -d "$at_port" -o a -c "AT+CFUN=1,1" 2>/dev/null)"
		sent=1
		echo "$resp" | grep -qi "ok" && break
		sleep 1
	done
	[ "$sent" = "1" ] && sleep 1
}

qmodem_pre_upgrade_soft_reboot() {
	local qmodem_cfg="${QMODEM_CONFIG_FILE:-/etc/config/qmodem}"
	[ -f "$qmodem_cfg" ] || return 0
	command -v tom_modem >/dev/null 2>&1 || return 0

	config_load qmodem
	config_foreach _qmodem_soft_reboot_dev modem-device
}

platform_pre_upgrade() {
	local board=$(board_name)
	local dev

	ifconfig rax0 down 2>/dev/null || true
	ifconfig rai0 down 2>/dev/null || true
	ifconfig ra0 down 2>/dev/null || true

	if [ -w /sys/kernel/debug/hnat/hook_toggle ]; then
		echo 0 > /sys/kernel/debug/hnat/hook_toggle 2>/dev/null || true
	fi

	for dev in hnat eth2 eth1 eth0 br-lan; do
		ip link set dev "$dev" down 2>/dev/null || ifconfig "$dev" down 2>/dev/null || true
	done

	qmodem_pre_upgrade_soft_reboot 2>/dev/null || true
	rmmod xhci-mtk-hcd 2>/dev/null || true

	case "$board" in
	*)
		;;
	esac
}
