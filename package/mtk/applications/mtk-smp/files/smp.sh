#!/bin/sh

OPTIMIZED_FOR="$1"
CPU_LIST=`cat /proc/interrupts | sed -n '1p'`
NUM_OF_CPU=0; for i in $CPU_LIST; do NUM_OF_CPU=`expr $NUM_OF_CPU + 1`; done;
DEFAULT_RPS=0

. /lib/functions.sh

# $1: CPU#
# $2: irq list for added.
CPU_AFFINITY_ADD()
{
	eval oval=\$CPU${1}_AFFINITY
	eval CPU${1}_AFFINITY=\"\$CPU${1}_AFFINITY $2\"
}

# $1: CPU#
# $2: Interface name for added.
CPU_RPS_ADD()
{
	eval oval=\$CPU${1}_RPS
	eval CPU${1}_RPS=\"\$CPU${1}_RPS $2\"
	dbg2 "CPU${1}_RPS=\"\$CPU${1}_RPS $2\""
}

detect_soc_family()
{
	compat=""
	if [ -r /proc/device-tree/compatible ]; then
		compat=$(tr '\000' ' ' < /proc/device-tree/compatible 2>/dev/null)
	fi
	board=$(board_name)
	case "$compat $board" in
	*mt7987*)
		echo "mt7987"
		;;
	*mt7988*|*7988*)
		echo "mt7988"
		;;
	*mt7986*|*7986*)
		echo "mt7986"
		;;
	*mt7981*|*7981*)
		echo "mt7981"
		;;
	*)
		echo "$board"
		;;
	esac
}

MT7987_whnat()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	# Physical GICv3 SPI/IRQ numbers on MT7987A
	eth_tx=229
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=204
	wifi1_irq=237
	wifi2_irq=
	wifi3_irq=
	crypto_r0=246
	crypto_r1=247
	crypto_r2=248
	crypto_r3=249

	dbg "[MT7987_whnat]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx0 $crypto_r0"
		CPU1_AFFINITY="$usb_irq $eth_rx1 $crypto_r1"
		CPU2_AFFINITY="$eth_tx $eth_rx2 $crypto_r2"
		CPU3_AFFINITY="$wifi1_irq $eth_rx3 $crypto_r3"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2 $ethif3"
		CPU2_RPS="$ethif1 $ethif2 $ethif3"
		CPU3_RPS="$ethif1 $ethif2 $ethif3"
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_rx0 $crypto_r0"
		CPU1_AFFINITY="$usb_irq $eth_rx1 $crypto_r1"
		CPU2_AFFINITY="$eth_tx $eth_rx2 $crypto_r2"
		CPU3_AFFINITY="$wifi1_irq $eth_rx3 $crypto_r3"

		CPU0_RPS="                $wifi1 $wifi1_apcli0 $wifi1_vifs"
		CPU1_RPS="$ethif1 $ethif2 $ethif3"
		CPU2_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi1_apcli0 $wifi1_vifs"
		CPU3_RPS="$ethif1 $ethif2 $ethif3"
	else
		CPU0_AFFINITY="$eth_rx0 $crypto_r0"
		CPU1_AFFINITY="$usb_irq $eth_rx1 $crypto_r1"
		CPU2_AFFINITY="$eth_tx $eth_rx2 $crypto_r2"
		CPU3_AFFINITY="$wifi1_irq $eth_rx3 $crypto_r3"

		CPU0_RPS="                $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
		CPU1_RPS="$ethif1 $ethif2 $ethif3"
		CPU2_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
		CPU3_RPS="$ethif1 $ethif2 $ethif3"
	fi
}

MT7990_whnat()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231

	#Ethernet RSS feature enables 4 Rx rings
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq="204 205"
	crypto_global=245
	crypto_r0=246
	crypto_r1=247
	crypto_r2=248
	crypto_r3=249
	if [ -d "/proc/warp_ctrl/warp0" ]; then
		wifi1_irq=237
		wifi2_irq=238
		wifi3_irq=302
	else
		wifi1_irq=237
		wifi2_irq=238
		wifi3_irq=302
	fi
	wo1_irq=243
	wo2_irq=244
	wo3_irq=304
	npu_tdma=228
	npu_mbox=312
	npu_wdt=313
	has_wifi2_irq=""
	has_wifi3_irq=""
	[ -n "$wifi2_irq" ] && has_wifi2_irq="$(get_virtual_irq "$wifi2_irq")"
	[ -n "$wifi3_irq" ] && has_wifi3_irq="$(get_virtual_irq "$wifi3_irq")"

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7990_whnat]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$wifi1_irq $eth_rx0 $crypto_global $crypto_r0"
		CPU1_AFFINITY="$wifi2_irq $eth_rx1 $crypto_r1"
		CPU2_AFFINITY="$eth_tx $eth_fe3 $eth_rx2 $crypto_r2"
		CPU3_AFFINITY="$eth_rx3 $usb_irq $crypto_r3 $npu_tdma $npu_mbox $npu_wdt"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2 $ethif3"
		CPU2_RPS="$ethif1 $ethif2 $ethif3"
		CPU3_RPS="$ethif1 $ethif2 $ethif3"
	elif [ "$num_of_wifi" = "1" ]; then
		if [ -z "$has_wifi2_irq" ] && [ -z "$has_wifi3_irq" ]; then
			CPU0_AFFINITY="$wo1_irq $eth_rx0 $crypto_global $crypto_r0"
			CPU1_AFFINITY="$wifi1_irq $eth_rx1 $crypto_r1"
			CPU2_AFFINITY="$eth_tx $eth_fe3 $eth_rx2 $crypto_r2 $npu_tdma $npu_mbox $npu_wdt"
			CPU3_AFFINITY="$eth_rx3 $usb_irq $crypto_r3"

			CPU0_RPS="                $wifi1 $wifi1_apcli0 $wifi1_vifs"
			CPU1_RPS="$ethif1 $ethif2 $ethif3"
			CPU2_RPS="$ethif1 $ethif2 $ethif3"
			CPU3_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi1_apcli0 $wifi1_vifs"
		else
			CPU0_AFFINITY="$wifi1_irq $eth_rx0 $crypto_global $crypto_r0"
			CPU1_AFFINITY="$wifi2_irq $eth_rx1 $crypto_r1"
			CPU2_AFFINITY="$eth_tx $eth_fe3 $wo2_irq $eth_rx2 $crypto_r2"
			CPU3_AFFINITY="$wo1_irq $eth_rx3 $usb_irq $crypto_r3 $npu_tdma $npu_mbox $npu_wdt"

			CPU0_RPS="                $wifi1 $wifi1_apcli0 $wifi1_vifs"
			CPU1_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi1_apcli0 $wifi1_vifs"
			CPU2_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi1_apcli0 $wifi1_vifs"
			CPU3_RPS="$ethif1 $ethif2 $ethif3"
		fi
	elif [ "$num_of_wifi" = "2" ]; then
		if [ -z "$has_wifi2_irq" ] && [ -z "$has_wifi3_irq" ]; then
			CPU0_AFFINITY="$wo1_irq $eth_rx0 $crypto_global $crypto_r0"
			CPU1_AFFINITY="$wifi1_irq $eth_rx1 $crypto_r1"
			CPU2_AFFINITY="$eth_tx $eth_fe3 $eth_rx2 $crypto_r2 $npu_tdma $npu_mbox $npu_wdt"
			CPU3_AFFINITY="$eth_rx3 $usb_irq $crypto_r3"

			CPU0_RPS="                $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
			CPU1_RPS="$ethif1 $ethif2 $ethif3"
			CPU2_RPS="$ethif1 $ethif2 $ethif3"
			CPU3_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
		else
			CPU0_AFFINITY="$wifi1_irq $eth_rx0 $crypto_global $crypto_r0"
			CPU1_AFFINITY="$wifi2_irq $eth_rx1 $crypto_r1"
			CPU2_AFFINITY="$eth_tx $eth_fe3 $wo2_irq $eth_rx2 $crypto_r2"
			CPU3_AFFINITY="$wo1_irq $eth_rx3 $usb_irq $crypto_r3 $npu_tdma $npu_mbox $npu_wdt"

			CPU0_RPS="                $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
			CPU1_RPS="$ethif1 $ethif2 $ethif3  $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
			CPU2_RPS="$ethif1 $ethif2 $ethif3 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs"
			CPU3_RPS="$ethif1 $ethif2 $ethif3"
		fi
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$wifi1_irq $wo2_irq $eth_rx0 $crypto_global $crypto_r0"
		CPU1_AFFINITY="$wifi2_irq $wo3_irq $eth_rx1 $crypto_r1"
		CPU2_AFFINITY="$PCIe0 $wifi3_irq $eth_fe3 $eth_rx2 $crypto_r2"
		CPU3_AFFINITY="$eth_tx $wo1_irq $eth_rx3 $usb_irq $crypto_r3 $npu_tdma $npu_mbox $npu_wdt"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2 $wifi3 $wifi3_apcli0 $wifi3_vifs $ethif3"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0 $wifi1_vifs $wifi2_vifs $ethif3"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0 $wifi1_vifs $wifi2_vifs $wifi3_vifs $ethif3"
	else
		dbg "MT7990_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7986_whnat()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=205
	if [ -d "/proc/warp_ctrl/warp0" ]; then
		wifi1_irq=237
		wifi2_irq=237
		wifi3_irq=
	else
        	wifi1_irq=245
        	wifi2_irq=245
        	wifi3_irq=
	fi

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7986_whnat]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx0"
		CPU1_AFFINITY="$eth_tx $eth_rx1 $usb_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2"
		CPU2_RPS="$ethif1 $ethif2"
		CPU3_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_rx0"
		CPU1_AFFINITY="$eth_tx $eth_rx1 $usb_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3 $wifi1_irq"

		CPU0_RPS="                $wifi1 $wifi1_apcli0"
		CPU1_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
		CPU3_RPS="$ethif1 $ethif2 "
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_rx0"
		CPU1_AFFINITY="$eth_tx $eth_rx1 $usb_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3 $wifi1_irq $wifi2_irq"

		CPU0_RPS="                $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU1_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU3_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0"
		CPU1_AFFINITY="$eth_rx1 $usb_irq $wifi1_irq $wifi2_irq"
		CPU2_AFFINITY="$PCIe0 $eth_rx2 $wifi3_irq"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2                                           $wifi3 $wifi3_apcli0"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
	else
		dbg "MT7986_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7986()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=205
	wifi1_irq=245
	wifi2_irq=
	wifi3_irq=

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7986]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx0"
		CPU1_AFFINITY="$eth_tx $eth_rx1 $usb_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2"
		CPU2_RPS="$ethif1 $ethif2"
		CPU3_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0"
		CPU1_AFFINITY="$eth_rx1 $usb_irq $wifi1_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS=""
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0"
		CPU1_AFFINITY="$eth_rx1 $usb_irq $wifi1_irq"
		CPU2_AFFINITY="$PCIe0 $eth_rx2 $wifi2_irq"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2 $wifi2 $wifi2_apcli0"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $wifi3_irq"
		CPU1_AFFINITY="$PCIe0 $eth_rx1 $usb_irq $wifi2_irq $wifi1_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS=""
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
	else
		dbg "MT7986_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7986_dbdc1()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=205
	# WARP OFF -> wifi irq change from 237 to 245
	wifi1_irq=245
	wifi2_irq=245
	wifi3_irq=

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7986_dbdc1]"
	if [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0"
		CPU1_AFFINITY="$eth_rx1 $usb_irq $wifi1_irq $wifi2_irq"
		CPU2_AFFINITY="$eth_rx2"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS=""
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0"
		CPU1_AFFINITY="$eth_rx1 $usb_irq $wifi1_irq $wifi2_irq"
		CPU2_AFFINITY="$PCIe0 $eth_rx2 $wifi3_irq"
		CPU3_AFFINITY="$eth_rx3"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2 $wifi3 $wifi3_apcli0"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU3_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
	else
		dbg "MT7986_dbdc1 with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7981_whnat()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=205
	if [ -d "/proc/warp_ctrl/warp0" ]; then
		wifi1_irq=237
		wifi2_irq=237
		wifi3_irq=
	else
		wifi1_irq=245
		wifi2_irq=245
		wifi3_irq=
	fi

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7981_whnat]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$eth_tx $eth_rx1 $eth_rx3 $usb_irq"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$eth_rx1 $eth_rx3 $usb_irq $wifi1_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
		CPU1_RPS="                $wifi1 $wifi1_apcli0"
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$eth_rx1 $eth_rx3 $usb_irq $wifi1_irq $wifi2_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU1_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$PCIe0 $eth_rx1 $eth_rx3 $usb_irq $wifi1_irq $wifi2_irq $wifi3_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
		CPU1_RPS="                $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
	else
		dbg "MT7981_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7981()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=205
	wifi1_irq=245
	wifi2_irq=
	wifi3_irq=

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7981]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$eth_tx $eth_rx1 $eth_rx3 $usb_irq"

		CPU0_RPS=""
		CPU1_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$eth_rx1 $eth_rx3 $usb_irq $wifi1_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi1_apcli0"
		CPU1_RPS="                $wifi1 $wifi1_apcli0"
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$PCIe0 $eth_rx1 $eth_rx3 $usb_irq $wifi1_irq $wifi2_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU1_RPS="                $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2 $wifi3_irq"
		CPU1_AFFINITY="$PCIe0 $eth_rx1 $eth_rx3 $usb_irq $wifi2_irq $wifi1_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
		CPU1_RPS="                $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
	else
		dbg "MT7981_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7981_dbdc1()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=
	eth_tx=229
	eth_fe3=231
	eth_rx0=221
	eth_rx1=222
	eth_rx2=223
	eth_rx3=224
	usb_irq=205
	# WARP OFF -> wifi irq change from 237 to 245
	wifi1_irq=245
	wifi2_irq=245
	wifi3_irq=

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7981_dbdc1]"
	if [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$eth_rx1 $eth_rx3 $usb_irq $wifi1_irq $wifi2_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
		CPU1_RPS="                $wifi1 $wifi2 $wifi1_apcli0 $wifi2_apcli0"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $eth_rx0 $eth_rx2"
		CPU1_AFFINITY="$PCIe0 $eth_rx1 $eth_rx3 $usb_irq $wifi1_irq $wifi2_irq $wifi3_irq"

		CPU0_RPS="$ethif1 $ethif2 $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
		CPU1_RPS="                $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
	else
		dbg "MT7981_dbdc1 with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7622_whnat()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=228
	PCIe1=229
	eth_rx1=223
	eth_tx=224
	eth_rx0=225
	wifi1_irq=211
	wifi2_irq=214
	wifi3_irq=215

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7622_whnat]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx"
		CPU1_AFFINITY="$eth_rx0"

		CPU0_RPS=""
		CPU1_RPS=""
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0"
		CPU1_AFFINITY="$wifi1_irq $PCIe0 $PCIe1 $wifi2_irq $wifi3_irq"

		CPU0_RPS=""
		CPU1_RPS=""
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0 $wifi1_irq"
		CPU1_AFFINITY="$PCIe0 $PCIe1 $wifi2_irq"

		CPU0_RPS="$wifi2"
		CPU1_RPS=""
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0 $PCIe1 $wifi3_irq"
		CPU1_AFFINITY="$PCIe0 $wifi2_irq $wifi1_irq"

		CPU0_RPS=""
		CPU1_RPS=""
	else
		dbg "MT7622_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7622()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=228
	PCIe1=229
	eth_rx1=223
	eth_tx=224
	eth_rx0=225
	wifi1_irq=211
	wifi2_irq=214
	wifi3_irq=215

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7622]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx"
		CPU1_AFFINITY="$eth_rx0"

		CPU0_RPS=""
		CPU1_RPS=""
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0"
		CPU1_AFFINITY="$wifi1_irq"

		CPU0_RPS=""
		CPU1_RPS=""
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0"
		CPU1_AFFINITY="$wifi1_irq"

		CPU0_RPS="$ethif1 $wifi1 $wifi2"
		CPU1_RPS="$ethif1 "
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0 $PCIe1 $wifi3_irq"
		CPU1_AFFINITY="$PCIe0 $wifi2_irq $wifi1_irq"

		CPU0_RPS=""
		CPU1_RPS=""
	else
		dbg "MT7622_whnat with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7622_dbdc1()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	PCIe0=228
	PCIe1=229
	eth_rx1=223
	eth_tx=224
	eth_rx0=225
	wifi1_irq=211
	wifi2_irq=214

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7622_dbdc1]"
	if [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0"
		CPU1_AFFINITY="$wifi1_irq"

		CPU0_RPS="$wifi1 $wifi3"
		CPU1_RPS=""
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_rx1 $eth_tx $eth_rx0"
		CPU1_AFFINITY="$PCIe0 $wifi2_irq $wifi1_irq"

		CPU0_RPS=""
		CPU1_RPS=""
	else
		dbg "MT7622_dbdc1 with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

MT7623()
{
	num_of_wifi=$1
	storage=$2
	DEFAULT_RPS=0

	#Physical IRQ# setting
	eth_rx1=200
	eth_tx=199
	eth_rx0=198
	PCIe0=193
	PCIe1=194
	PCIe2=195
	SDXC=40
	USB_P0=196
	USB_P1=197

	# Please update the CPU binding in each cases.
	# CPU#_AFFINITY="add binding irq number here"
	# CPU#_RPS="add binding interface name here"
	dbg "[MT7623]"
	if [ "$num_of_wifi" = "0" ]; then
		CPU0_AFFINITY="$eth_tx"
		CPU1_AFFINITY="$eth_rx1 $eth_rx0"
		CPU2_AFFINITY="$PCIe2 $USB_P1"
		CPU3_AFFINITY="$PCIe1 $SDXC $USB_P0"

		CPU0_RPS="$ethif1 $ethif2"
		CPU1_RPS="$ethif1 $ethif2"
		CPU2_RPS="$ethif1 $ethif2"
		CPU3_RPS="$ethif1 $ethif2"
	elif [ "$num_of_wifi" = "1" ]; then
		CPU0_AFFINITY="$eth_tx"
		CPU1_AFFINITY="$eth_rx1 $eth_rx0"
		CPU2_AFFINITY="$PCIe0 $PCIe2"
		CPU3_AFFINITY="$PCIe1 $SDXC $USB_P0 $USB_P1"

		CPU0_RPS="$ethif1 $ethif2 $wifi1"
		CPU1_RPS="                $wifi1"
		CPU2_RPS="$ethif1 $ethif2"
		CPU3_RPS=""
	elif [ "$num_of_wifi" = "2" ]; then
		CPU0_AFFINITY="$eth_tx"
		CPU1_AFFINITY="$eth_rx1 $eth_rx0"
		CPU2_AFFINITY="$PCIe0 $USB_P0 $USB_P1"
		CPU3_AFFINITY="$PCIe1 $SDXC"

		CPU0_RPS="$ethif1 $ethif2 $wifi2"
		CPU1_RPS="$ethif1 $ethif2"
		CPU2_RPS="$ethif1 $ethif2 $wifi1 $wifi2"
		CPU3_RPS="$ethif1 $ethif2 $wifi1"
	elif [ "$num_of_wifi" = "3" ]; then
		CPU0_AFFINITY="$eth_tx $PCIe0"
		CPU1_AFFINITY="$eth_rx1 $eth_rx0"
		CPU2_AFFINITY="$PCIe2 "
		CPU3_AFFINITY="$PCIe1 $SDXC $USB_P0 $USB_P1"

		CPU0_RPS="$ethif1 $ethif2 $wifi1               $wifi1_apcli0"
		CPU1_RPS="                $wifi1 $wifi2 $wifi3 $wifi1_apcli0 $wifi2_apcli0 $wifi3_apcli0"
		CPU2_RPS="$ethif1 $ethif2        $wifi2                      $wifi2_apcli0"
		CPU3_RPS="$ethif1 $ethif2               $wifi3                             $wifi3_apcli0"
	else
		dbg "MT7623 with $NUM_OF_WIFI Wi-Fi bands is not support"
	fi
}

# $1: The prefix of vifs
# $2: The number of vifs
gen_vifs_to_rps_if()
{
	if [ $# -lt 2 ]; then
		dbg "gen_vifs_to_rps_if requires 2 parameters"
		return
	fi

	vif=$1
	total=$2
	#dbg "gen_vifs_to_rps_if $vif $total"
	i=0
	while [ "$i" -lt "$total" ]; do
		eval prefix=\$$vif
		eval $vif$i=$prefix$i

		RPS_IF_LIST="$RPS_IF_LIST $prefix$i"

		dbg2 "\$$vif$i=$prefix$i"

		i=`expr $i + 1`
	done
}

get_eth_if_name()
{
	ethif1="eth0"
	ethif2="eth1"
	ethif3="eth2"
	dbg2 "# Ethernet interface list"
	dbg2 "\$ethif1=$ethif1\n\$ethif2=$ethif2"
	RPS_IF_LIST="$RPS_IF_LIST $ethif1 $ethif2 $ethif3"
	if [ -d /sys/class/net/hnat ]; then
		dbg2 "\$ethif4=hnat"
		RPS_IF_LIST="$RPS_IF_LIST hnat"
	fi
}

# Try to get Wi-Fi interface name from l1profile
get_wifi_if_name()
{
	l1dat_exist=`l1dat 2>/dev/null`
	if [ -z "$l1dat_exist" ]; then
		dbg "Layer 1 profile does not exist."
		dbg "Please check l1dat "

		wifi1="ra0"
		wifi1_prefix="ra"
		wifi1_apcli="apcli"
		wifi1_wds="wds"
		wifi1_mesh="mesh"
		wifi2="rai0"
		wifi2_prefix="rai"
		wifi2_apcli="apclii"
		wifi2_wds="wdsi"
		wifi2_mesh="meshi"
		wifi3="rae0"
		wifi3_prefix="rae"
		wifi3_apcli="apclie"
		wifi3_wds="wdse"
		wifi3_mesh="meshe"

	else
		#wifi_if1s=`l1dat idx2if 1`
		#wifi_if2s=`l1dat idx2if 2`
		#wifi_if3s=`l1dat idx2if 3`
		soc=$(detect_soc_family)
		case "$soc" in
		mt7987|mt7988|*7988*)
			wifi_if1s=$(l1dat zone2if dev00 2>/dev/null)
			wifi_if2s=$(l1dat zone2if dev01 2>/dev/null)
			wifi_if3s=$(l1dat zone2if dev02 2>/dev/null)
			if [ -z "$wifi_if1s" ] && [ -z "$wifi_if2s" ]; then
				wifi_if1s=$(l1dat zone2if dev1 2>/dev/null)
				wifi_if2s=$(l1dat zone2if dev2 2>/dev/null)
				wifi_if3s=$(l1dat zone2if dev3 2>/dev/null)
			fi
			;;
		*)
			wifi_if1s=$(l1dat zone2if dev1 2>/dev/null)
			wifi_if2s=$(l1dat zone2if dev2 2>/dev/null)
			wifi_if3s=$(l1dat zone2if dev3 2>/dev/null)
			if [ -z "$wifi_if1s" ] && [ -z "$wifi_if2s" ]; then
				wifi_if1s=$(l1dat zone2if dev00 2>/dev/null)
				wifi_if2s=$(l1dat zone2if dev01 2>/dev/null)
				wifi_if3s=$(l1dat zone2if dev02 2>/dev/null)
			fi
			;;
		esac
	
		wifi1=`echo $wifi_if1s | awk '{print $1}'`
		wifi1_prefix=`echo $wifi_if1s | awk '{print $2}'`
		wifi1_apcli=`echo $wifi_if1s | awk '{print $3}'`
		wifi1_wds=`echo $wifi_if1s | awk '{print $4}'`
		wifi1_mesh=`echo $wifi_if1s | awk '{print $5}'`
	
		wifi2=`echo $wifi_if2s | awk '{print $1}'`
		wifi2_prefix=`echo $wifi_if2s | awk '{print $2}'`
		wifi2_apcli=`echo $wifi_if2s | awk '{print $3}'`
		wifi2_wds=`echo $wifi_if2s | awk '{print $4}'`
		wifi2_mesh=`echo $wifi_if2s | awk '{print $5}'`
	
		wifi3=`echo $wifi_if3s | awk '{print $1}'`
		wifi3_prefix=`echo $wifi_if3s | awk '{print $2}'`
		wifi3_apcli=`echo $wifi_if3s | awk '{print $3}'`
		wifi3_wds=`echo $wifi_if3s | awk '{print $4}'`
		wifi3_mesh=`echo $wifi_if3s | awk '{print $5}'`

		# idx = 0 : not a DBDC interface
		# idx = 1 : main(physical) interface of 1st Wi-Fi band
		# idx > 1 : virtual interface of other Wi-Fi band
		# idx = "": Wi-Fi interface does not exist in l1profile
		wifi1_dbdc_idx=`l1dat if2dbdcidx $wifi1`
		wifi2_dbdc_idx=`l1dat if2dbdcidx $wifi2`
		wifi3_dbdc_idx=`l1dat if2dbdcidx $wifi3`
	fi

	dbg2 "# Wi-Fi interface list"
	dbg2 "\$wifi1=$wifi1"
	dbg2 "\$wifi2=$wifi2"
	dbg2 "\$wifi3=$wifi3"

	RPS_IF_LIST="$RPS_IF_LIST $wifi1 $wifi2 $wifi3"

	wifi1_vifs=""
	wifi2_vifs=""
	wifi3_vifs=""
	for _idx in 1 2 3; do
		eval _pfx=\$wifi${_idx}_prefix
		eval _base=\$wifi${_idx}
		[ -n "$_pfx" ] || continue
		for _vdev in /sys/class/net/${_pfx}[1-9]*; do
			[ -d "$_vdev" ] || continue
			_vname="${_vdev##*/}"
			[ "$_vname" = "$_base" ] && continue
			eval wifi${_idx}_vifs=\"\$wifi${_idx}_vifs \$_vname\"
			RPS_IF_LIST="$RPS_IF_LIST $_vname"
		done
	done

	gen_vifs_to_rps_if "wifi1_apcli" 1
	gen_vifs_to_rps_if "wifi2_apcli" 1
	gen_vifs_to_rps_if "wifi3_apcli" 1
	gen_vifs_to_rps_if "wifi1_mesh" 1
	gen_vifs_to_rps_if "wifi2_mesh" 1
	gen_vifs_to_rps_if "wifi3_mesh" 1
	gen_vifs_to_rps_if "wifi1_wds" 4
	gen_vifs_to_rps_if "wifi2_wds" 4
	gen_vifs_to_rps_if "wifi3_wds" 4

	scan_wifi_num
}

scan_wifi_num()
{
	NUM_OF_WIFI=0
	if [ -n "$wifi1" -a -d "/sys/class/net/$wifi1" ]; then
		NUM_OF_WIFI=`expr $NUM_OF_WIFI + 1`
	fi

	if [ -n "$wifi2" -a -d "/sys/class/net/$wifi2" ];then
		NUM_OF_WIFI=`expr $NUM_OF_WIFI + 1`
	fi

	if [ -n "$wifi3" -a -d "/sys/class/net/$wifi3" ];then
		NUM_OF_WIFI=`expr $NUM_OF_WIFI + 1`
	fi

	dbg "# NUM_OF_WIFI=$NUM_OF_WIFI band(s)"
}

get_wifi_num()
{
	echo $NUM_OF_WIFI
}

# $1: module name
# return value
#    1: if the module named $1 is built-in or inserted.
#    0: if the module exists but has not been inserted.
#   -1: if the module does not exist.
module_exist()
{
	mpath="/lib/modules/`uname -r`"
	retval=-1

	mod_in_lib=`find $mpath -name "$1".ko > /dev/null 2>&1`
	#echo "find $mpath -name "$1".ko" > /dev/console
	if [ ! -z $mod_in_lib ]; then
		retval=0
	fi

	# TODO find out a way in OpenWRT
	mod_builtin=`grep $1 $mpath/modules.builtin 2>/dev/null`
	if [ ! -z "$mod_builtin" ]; then
		retval=1
	fi

	mod_inserted=`lsmod | grep $1 2>/dev/null`
	if [ ! -z "$mod_inserted" ]; then
		retval=1
	fi

	echo $retval
}

setup_model()
{
	soc=$(detect_soc_family)
	num_of_wifi=$(get_wifi_num)
	mt_whnat_en=$(module_exist "mt_whnat")

	case "$soc" in
	mt7987)
		MT7987_whnat $num_of_wifi
		;;
	mt7988|*7988*)
		MT7990_whnat $num_of_wifi
		;;
	mt7986|*7986*)
		MT7986_whnat $num_of_wifi
		;;
	mt7981|*7981*)
		MT7981_whnat $num_of_wifi
		;;
	*)
		if [ "$NUM_OF_CPU" = "4" ]; then
			dbg "setup_model:MT7623 wifi#=$num_of_wifi"
			MT7623 $num_of_wifi
		elif [ "$NUM_OF_CPU" = "2" ]; then
			if [ "$mt_whnat_en" = "1" ];then
				MT7622_whnat $num_of_wifi
			else
				if [ "$wifi1_dbdc_idx" = "1" ]; then
					MT7622_dbdc1 $num_of_wifi
				else
					MT7622 $num_of_wifi
				fi
			fi
		fi
		MT7990_whnat $num_of_wifi
		;;
	esac
}

get_virtual_irq()
{
	PHY_POS=`expr $NUM_OF_CPU + 3` #physical irq # position in /proc/interrups may vary with the number of CPU up
	target_phy_irq=$1
	awk '$1 ~ /^[0-9]+:$/ && $0 ~ /GICv[23]/' /proc/interrupts | sed 's/:/ /g' | while read line
	do
		set -- $line
		phy_irq=$(eval "echo \$$PHY_POS")
		if [ "$phy_irq" = "$target_phy_irq" ]; then
			echo $1
			return
		fi
	done
}

# Improve SW path peak throughput by disabling the GRO fraglist feature.
disable_gro_fraglist()
{
	for iface in /sys/class/net/*; do
		[ -e "$iface" ] || continue
		iface=$(basename "$iface")
		if ethtool -k "$iface" 2>/dev/null | grep -q "rx-gro-list: on"; then
			ethtool -K "$iface" rx-gro-list off 2>/dev/null || true
		fi
	done
}

set_rps_cpu_bitmap()
{
	dbg2 "# Scan binding interfaces of each cpu"
	# suppose the value of interface_var is null or hex
	num=0
	while [ "$num" -lt "$NUM_OF_CPU" ];do
		cpu_bit=$((2 ** $num))
		eval rps_list=\$CPU${num}_RPS
		dbg2 "# CPU$num: rps_list=$rps_list"
		for i in $rps_list; do
			var=${VAR_PREFIX}_${i//-/_}
			eval ifval=\$$var
			dbg2 "[var val before] \$$var=$ifval"
			if [ -z "$ifval" ]; then
				eval $var=$cpu_bit
			else
				eval $var=`expr $ifval + $cpu_bit`
			fi
			eval ifval=\$$var
			dbg2 "[rps val after]$i=$ifval"
		done
		num=`expr $num + 1`
	done
}

# $1: The default rps value. If rps of the interface is not setup, set $1 to it
set_rps_cpus()
{
	dbg2 "# Setup rps of the interfaces, $RPS_IF_LIST."
	sysctl -qw net.core.rps_sock_flow_entries=32768 >/dev/null 2>&1 || true
	ps_mode="$(uci -q get network.@globals[0].packet_steering 2>/dev/null)"
	[ -n "$ps_mode" ] || ps_mode="2"
	all_cpu_mask="$(printf '%x' $(((1 << NUM_OF_CPU) - 1)))"
	is_mt7988=0
	grep -q 'mediatek,mt7988' /proc/device-tree/compatible 2>/dev/null && is_mt7988=1
	for i in $RPS_IF_LIST; do
		var=${VAR_PREFIX}_${i//-/_}
		eval cpu_map=\$$var
		if [ "$i" = "hnat" ]; then
			cpu_map="0"
		elif [ -z "$cpu_map" ]; then
			for _idx in 1 2 3; do
				eval _pfx=\$wifi${_idx}_prefix
				eval _base=\$wifi${_idx}
				[ -n "$_pfx" ] && [ -n "$_base" ] || continue
				case "$i" in
					${_pfx}[1-9]*)
						eval cpu_map=\$${VAR_PREFIX}_${_base//-/_}
						break
						;;
				esac
			done
		fi
		drv=""
		if [ -L "/sys/class/net/$i/device/driver" ]; then
			drv="$(readlink "/sys/class/net/$i/device/driver" 2>/dev/null)"
			drv="${drv##*/}"
		elif [ -r "/sys/class/net/$i/device/uevent" ]; then
			drv="$(awk -F= '/^DRIVER=/{print $2; exit}' "/sys/class/net/$i/device/uevent" 2>/dev/null)"
		fi
		rx_qcnt=0
		for qdir in "/sys/class/net/$i/queues"/rx-*; do
			[ -d "$qdir" ] && rx_qcnt=$((rx_qcnt + 1))
		done
		for qdir in "/sys/class/net/$i/queues"/rx-*; do
			[ -d "$qdir" ] || continue
			rps_node="$qdir/rps_cpus"
			flow_node="$qdir/rps_flow_cnt"
			[ -w "$rps_node" ] || continue
			if [ "$is_mt7988" = "1" ] && [ "$i" = "eth2" ]; then
				dbg "echo 0 > $rps_node"
				echo "0" > "$rps_node" 2>/dev/null || true
				[ -w "$flow_node" ] && echo 0 > "$flow_node" 2>/dev/null || true
				continue
			fi
			if [ "$ps_mode" = "0" ] || { [ "$drv" = "mtk_soc_eth" ] && [ "$rx_qcnt" -ge 2 ]; }; then
				dbg "echo 0 > $rps_node"
				echo "0" > "$rps_node" 2>/dev/null || true
				[ -w "$flow_node" ] && echo 0 > "$flow_node" 2>/dev/null || true
			elif [ "$ps_mode" = "2" ]; then
				if [ -n "$cpu_map" ]; then
					target_mask="$(printf '%x' "$cpu_map")"
				else
					target_mask="$all_cpu_mask"
				fi
				dbg "echo $target_mask > $rps_node"
				echo "$target_mask" > "$rps_node" 2>/dev/null || true
				if [ "$target_mask" = "0" ]; then
					[ -w "$flow_node" ] && echo 0 > "$flow_node" 2>/dev/null || true
				else
					[ -w "$flow_node" ] && echo 4096 > "$flow_node" 2>/dev/null || true
				fi
			elif [ -n "$cpu_map" ]; then
				cpu_map_hex=`printf '%x' $cpu_map`
				dbg "echo $cpu_map_hex > $rps_node"
				echo "$cpu_map_hex" > "$rps_node" 2>/dev/null || true
				if [ "$cpu_map_hex" = "0" ]; then
					[ -w "$flow_node" ] && echo 0 > "$flow_node" 2>/dev/null || true
				else
					[ -w "$flow_node" ] && echo 4096 > "$flow_node" 2>/dev/null || true
				fi
			elif [ -n "$1" ]; then
				dbg "echo $1 > $rps_node"
				echo "$1" > "$rps_node" 2>/dev/null || true
			fi
		done
	done
}

set_smp_affinity()
{
	dbg2 "# Setup affinity of each physical irq."
	num=0
	while [ "$num" -lt "$NUM_OF_CPU" ];do
		eval smp_list=\$CPU${num}_AFFINITY
		for i in $smp_list; do
			cpu_bit=$((2 ** $num))
			virq=$(get_virtual_irq $i)
			dbg2 "irq p2v $i --> $virq"
			if [ -n "$virq" ]; then
				dbg "echo $cpu_bit > /proc/irq/$virq/smp_affinity"
				echo $cpu_bit > /proc/irq/$virq/smp_affinity
			fi
		done
		num=`expr $num + 1`
	done
}

if [ "$1" = "dbg" ]; then
	DBG=1
elif [ "$1" = "dbg2" ]; then
	DBG=2
else
	DBG=0
fi

# Usage: dbg "the output string"
dbg()
{
	if [ "$DBG" -ge "1" ]; then
		echo -e $1
	fi
}

# Usage: dbg2 "the output string"
dbg2()
{
	if [ "$DBG" -ge "2" ]; then
		echo -e $1
	fi
}

#NUM_OF_CPU=2	#7622
#NUM_OF_CPU=4	#7623
SMP_LOCK_DIR="/tmp/run/mtk-smp.lock"
SMP_LOCK_FILE="/tmp/run/mtk-smp.flock"
SMP_STAMP_FILE="/tmp/run/mtk-smp.stamp"
_now_s=""
_has_smp_lock=0
if [ -z "$1" ] && mkdir -p /tmp/run 2>/dev/null; then
	if command -v flock >/dev/null 2>&1; then
		exec 9>"$SMP_LOCK_FILE" && flock -w 10 9 || exit 0
		_has_smp_lock=1
	else
		_try=0
		while ! mkdir "$SMP_LOCK_DIR" 2>/dev/null; do
			_oldpid=""
			_lock_ts=""
			_cur_ts=""
			[ -r "$SMP_LOCK_DIR/pid" ] && read -r _oldpid < "$SMP_LOCK_DIR/pid" 2>/dev/null
			if [ -n "$_oldpid" ] && ! kill -0 "$_oldpid" 2>/dev/null; then
				rm -f "$SMP_LOCK_DIR/pid" "$SMP_LOCK_DIR/ts" 2>/dev/null || true
				rmdir "$SMP_LOCK_DIR" 2>/dev/null || true
				continue
			fi
			[ -r "$SMP_LOCK_DIR/ts" ] && read -r _lock_ts < "$SMP_LOCK_DIR/ts" 2>/dev/null
			_cur_ts="$(awk -F. '{print $1; exit}' /proc/uptime 2>/dev/null)"
			case "$_lock_ts:$_cur_ts" in
				[0-9]*:[0-9]*)
					if [ $((_cur_ts - _lock_ts)) -gt 10 ]; then
						rm -f "$SMP_LOCK_DIR/pid" "$SMP_LOCK_DIR/ts" 2>/dev/null || true
						rmdir "$SMP_LOCK_DIR" 2>/dev/null || true
						continue
					fi
					;;
			esac
			_try=$((_try + 1))
			[ "$_try" -ge 40 ] && exit 0
			usleep 50000 2>/dev/null || sleep 1
		done
		printf '%s\n' "$$" > "$SMP_LOCK_DIR/pid" 2>/dev/null || true
		awk -F. '{print $1; exit}' /proc/uptime > "$SMP_LOCK_DIR/ts" 2>/dev/null || true
		_has_smp_lock=1
		trap 'rm -f "$SMP_LOCK_DIR/pid" "$SMP_LOCK_DIR/ts" 2>/dev/null || true; rmdir "$SMP_LOCK_DIR" 2>/dev/null || true' EXIT INT TERM
	fi
	_now_s="$(awk -F. '{print $1; exit}' /proc/uptime 2>/dev/null)"
	_last_s=""
	[ -r "$SMP_STAMP_FILE" ] && _last_s="$(cat "$SMP_STAMP_FILE" 2>/dev/null)"
	case "$_now_s:$_last_s" in
		[0-9]*:[0-9]*)
			if [ "${SMP_FORCE:-0}" != "1" ] && [ $((_now_s - _last_s)) -lt 2 ]; then
				dbg "# debounced duplicate smp.sh call (${_now_s}s)"
				exit 0
			fi
			;;
	esac
fi
dbg "# RPS and AFFINITY Setting"
dbg "# NUM_OF_CPU=$NUM_OF_CPU"
VAR_PREFIX="autogen"
#IRQ_LIST=""	# setup by every model
RPS_IF_LIST=""	# setup by getEthIfName/getWiFiIfName/every model
get_eth_if_name
get_wifi_if_name	# It will add all wifi interfaces into $RPS_IF_LIST
dbg2 "# default RPS_IF_LIST=$RPS_IF_LIST"
setup_model
set_rps_cpu_bitmap
set_rps_cpus $DEFAULT_RPS
set_smp_affinity
disable_gro_fraglist
if [ -n "$_now_s" ] && [ "$_has_smp_lock" = "1" ]; then
	awk -F. '{print $1; exit}' /proc/uptime > "$SMP_STAMP_FILE" 2>/dev/null || true
fi
#end of file
