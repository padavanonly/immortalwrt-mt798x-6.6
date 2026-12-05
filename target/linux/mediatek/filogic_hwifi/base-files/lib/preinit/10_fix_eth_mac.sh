. /lib/functions/system.sh

preinit_set_mac_address() {
	local base_mac gmac2_mac rest o123 o4 o5 b0 b4 dev

	case $(board_name) in
	acer,predator-w6|\
	acer,predator-w6d)
		wan_mac=$(mmc_get_mac_ascii u-boot-env WANMAC)
		lan_mac=$(mmc_get_mac_ascii u-boot-env LANMAC)
		ip link set dev lan1 address "$lan_mac"
		ip link set dev lan2 address "$lan_mac"
		ip link set dev lan3 address "$lan_mac"
		ip link set dev game address "$lan_mac"
		ip link set dev eth1 address "$wan_mac"
		;;
	acer,vero-w6m)
		wan_mac=$(mmc_get_mac_ascii u-boot-env WANMAC)
		lan_mac=$(mmc_get_mac_ascii u-boot-env LANMAC)
		ip link set dev lan1 address "$lan_mac"
		ip link set dev lan2 address "$lan_mac"
		ip link set dev lan3 address "$lan_mac"
		ip link set dev internet address "$wan_mac"
		;;
	asus,tuf-ax4200|\
	asus,tuf-ax6000)
		CI_UBIPART="UBI_DEV"
		addr=$(mtd_get_mac_binary_ubi "Factory" 0x4)
		ip link set dev eth0 address "$addr"
		ip link set dev eth1 address "$addr"
		;;
	mercusys,mr90x-v1|\
	tplink,re6000xd)
		addr=$(get_mac_binary "/tmp/tp_data/default-mac" 0)
		ip link set dev eth1 address "$(macaddr_add $addr 1)"
		;;
	tplink,tl-7dr7299-v1|\
	tplink,tl-7dr7299-v1-dsa)
		base_mac=$(get_mac_label)
		[ -n "$base_mac" ] || [ ! -r /sys/class/net/eth0/address ] || read -r base_mac < /sys/class/net/eth0/address
		[ -n "$base_mac" ] || base_mac=$(mtd_get_mac_binary "Factory" 0x1e001c)
		base_mac=$(macaddr_canonicalize "$base_mac")
		case "$base_mac" in
		""|00:00:00:00:00:00|ff:ff:ff:ff:ff:ff)
			;;
		*)
			b0=$(( 0x${base_mac%%:*} ))
			rest="${base_mac#*:}"
			if [ "$b0" -lt 128 ]; then
				gmac2_mac=$(printf "%02x:%s" $(( ((b0 & 0xfe) | 0x02) ^ 0x80 )) "$rest")
			elif [ "$b0" -lt 192 ]; then
				gmac2_mac=$(printf "%02x:%s" $(( ((b0 & 0xfe) | 0x02) ^ 0x40 )) "$rest")
			elif [ $(( b0 & 0x02 )) -eq 0 ]; then
				o5="${rest##*:}"
				o4="${rest%:*}"
				o123="${o4%:*}"
				o4="${o4##*:}"
				b4=$(( 0x$o4 ))
				gmac2_mac=$(printf "%02x:%s:%02x:%s" $(( (b0 & 0xfe) | 0x02 )) "$o123" $(( b4 ^ 0x80 )) "$o5")
			else
				gmac2_mac=$(printf "%02x:%s" $(( ((b0 & 0xfe) | 0x02) ^ 0x40 )) "$rest")
			fi
			for dev in eth2 lan3 lan4 lan5 lan6 lan7; do
				if [ -d "/sys/class/net/$dev" ]; then
					ip link set dev "$dev" address "$gmac2_mac"
				fi
			done
			;;
		esac
		;;
	*)
		;;
	esac
}

boot_hook_add preinit_main preinit_set_mac_address
