#!/bin/sh
# Copyright (C) 2023 Siriling <siriling@qq.com>

# Script directory
SCRIPT_DIR="${MODEM_SHARE_DIR:-/usr/share/modem}"

# Runtime directory and retry tuning
MODEM_RUNDIR="${MODEM_RUNDIR:-/var/run/modem}"
MODEM_POLL_INTERVAL="${MODEM_POLL_INTERVAL:-5}"
MODEM_FAIL_THRESHOLD="${MODEM_FAIL_THRESHOLD:-3}"
MODEM_BACKOFF_MAX="${MODEM_BACKOFF_MAX:-30}"
MODEM_MAX_LOOPS="${MODEM_MAX_LOOPS:-0}"
MODEM_FW_INIT="${MODEM_FW_INIT:-/etc/init.d/firewall}"

# Source utility helpers
. "${SCRIPT_DIR}/modem_debug.sh"

# Reset network interface
# $1: AT serial port
# $4: Connection definition
# $5: Modem index
reset_network_interface()
{
    local at_port="$1"
    local define_connect="$2"
    local modem_no="$3"

    local interface_name="wwan_5g_${modem_no}"
    local interface_name_ipv6="wwan6_5g_${modem_no}"

    # Get IPv4 address
    local at_command="AT+CGPADDR=${define_connect}"
    local ipv4=$(at ${at_port} ${at_command} | grep "+CGPADDR: " | sed -n '1p' | awk -F',' '{print $2}' | sed 's/"//g')
    # Output log
    # echo "[$(date +"%Y-%m-%d %H:%M:%S")] Get Modem new IPv4 address : ${ipv4}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"

    # Get DNS address
    local dns=$(fibocom_get_dns ${at_port} ${define_connect})
    local ipv4_dns1=$(echo "${dns}" | jq -r '.dns.ipv4_dns1')
    local ipv4_dns2=$(echo "${dns}" | jq -r '.dns.ipv4_dns2')
    # Output log
    echo "[$(date +"%Y-%m-%d %H:%M:%S")] Get Modem IPv4 DNS1: ${ipv4_dns1}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    echo "[$(date +"%Y-%m-%d %H:%M:%S")] Get Modem IPv4 DNS2: ${ipv4_dns2}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    
    # Compare IPv4 address in network interface
    local ipv4_config=$(uci -q get network.${interface_name}.ipaddr)
    if [ "$ipv4_config" == "$ipv4" ]; then
        # Output log
        echo "[$(date +"%Y-%m-%d %H:%M:%S")] IPv4 address is the same as in the network interface, skip" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    else
        # Output log
        echo "[$(date +"%Y-%m-%d %H:%M:%S")] Reset network interface ${interface_name}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"

        # Set static address without mutating wired wan/wan6 metrics
        uci set network.${interface_name}.proto='static'
        uci set network.${interface_name}.ipaddr="${ipv4}"
        uci set network.${interface_name}.netmask='255.255.255.0'
        uci set network.${interface_name}.gateway="${ipv4%.*}.1"
        uci set network.${interface_name}.peerdns='0'
        uci set network.${interface_name}.metric='1'
        uci -q get "network.${interface_name_ipv6}" >/dev/null 2>&1 && uci set "network.${interface_name_ipv6}.metric=1"
        uci -q del network.${interface_name}.dns
        uci add_list network.${interface_name}.dns="${ipv4_dns1}"
        uci add_list network.${interface_name}.dns="${ipv4_dns2}"
        uci commit network
        service network reload

        # Output log
        echo "[$(date +"%Y-%m-%d %H:%M:%S")] Reset network interface successful" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    fi
}

# GobiNet dialing
# $1: AT serial port
# $2: Manufacturer
# $3: Connection definition
gobinet_dial()
{
    local at_port="$1"
    local manufacturer="$2"
    local define_connect="$3"

    # Activate
    local at_command="AT+CGACT=1,${define_connect}"
    # Print log
    dial_log "${at_command}" "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"

    at "${at_port}" "${at_command}"

    # Dial
    local at_command
    if [ "$manufacturer" = "quectel" ]; then
        # Quectel does not use this branch
        at_command='ATI'
    elif [ "$manufacturer" = "fibocom" ]; then
        at_command='AT$QCRMCALL=1,3'
    elif [ "$manufacturer" = "meig" ]; then
        at_command="AT$QCRMCALL=1,1,${define_connect},2,1"
    else
        at_command='ATI'
    fi

    # Print log
    dial_log "${at_command}" "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"

    at "${at_port}" "${at_command}"
}

# ECM dialing
# $1: AT serial port
# $2: Manufacturer
# $3: Connection definition
ecm_dial()
{
    local at_port="$1"
    local manufacturer="$2"
    local define_connect="$3"

    # Activate
    # local at_command="AT+CGACT=1,${define_connect}"
    # # Print log
    # dial_log "${at_command}" "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"

    # at "${at_port}" "${at_command}"

    # Dial
    local at_command
    if [ "$manufacturer" = "quectel" ]; then
        at_command="AT+QNETDEVCTL=${define_connect},3,1"
    elif [ "$manufacturer" = "fibocom" ]; then
        at_command="AT+GTRNDIS=1,${define_connect}"
    elif [ "$manufacturer" = "meig" ]; then
        at_command="AT^NDISDUP=${define_connect},1"
    elif [ "$manufacturer" = "huawei" ]; then
        at_command="AT^NDISDUP=${define_connect},1"
    elif [ "$manufacturer" = "tdtech" ]; then
        at_command="AT^NDISDUP=${define_connect},1"
    else
        at_command='ATI'
    fi

    # Print log
    dial_log "${at_command}" "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"

    at "${at_port}" "${at_command}"

    sleep 2s
}

# RNDIS dialing
# $1: AT serial port
# $2: Manufacturer
# $3: Platform
# $4: Connection definition
# $5: Modem index
rndis_dial()
{
    local at_port="$1"
    local manufacturer="$2"
    local platform="$3"
    local define_connect="$4"
    local modem_no="$5"

    # Manual dialing (Fibocom FM350-GL)
    if [ "$manufacturer" = "fibocom" ] && [ "$platform" = "mediatek" ]; then
        sleep 3s
	local at_command="AT+COPS?"
        isp=$(at ${at_port} ${at_command} | grep "+COPS" | awk -F'"' '{print $2}' | tr -d '\r\n' | xargs)
        if [[ "$isp" == "4E2D56FD8054901A" ]]; then
        isp="CHN-UNICOM"
        fi

	if [[ "$isp" == "CHN-CMCC" || "$isp" == "CMCC" || "$isp" == "46000" || "$isp" == "CHINA MOBILE" ]]; then
    	at_command="AT+CGDCONT=${define_connect},\"IPV4V6\",\"cbnet\""
    	at "$at_port" "$at_command"
	echo "matching ISP: [$isp]" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
	elif [[ "$isp" == "CHN-UNICOM" || "$isp" == "UNICOM" || "$isp" == "46001" ]]; then
    	at_command="AT+CGDCONT=${define_connect},\"IPV4V6\",\"3gnet\""
    	at "$at_port" "$at_command"
	echo "matching ISP: [$isp]" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
	elif [[ "$isp" == "CHN-CT" || "$isp" == "CT" || "$isp" == "46011"  || "$isp" == "CHINA TELECOM" ]]; then
    	at_command="AT+CGDCONT=${define_connect},\"IPV4V6\",\"ctnet\""
    	at "$at_port" "$at_command"
	echo "matching ISP: [$isp]" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
	else
    	echo "No matching ISP: [$isp]" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
	at_command="AT+CGDCONT=${define_connect},\"IPV4V6\",\"cbnet\""
        at "$at_port" "$at_command"
        echo "matching ISP: [$isp]" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
	fi
	local at_command="AT+CGACT=1,${define_connect}"
        # Print log
        dial_log "${at_command}" "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
        # Activate and dial
	sleep 3s
        at "${at_port}" "${at_command}"
    else
        # Dial
        ecm_dial "${at_port}" "${manufacturer}" "${define_connect}"
    fi
}

# Modem Manager dialing
# $1: Interface name
# $2: Connection definition
modemmanager_dial()
{
    local interface_name="$1"
    local define_connect="$2"

    # # Activate
    # local at_command="AT+CGACT=1,${define_connect}"
    # # Print log
    # dial_log "${at_command}" "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    # at "${at_port}" "${at_command}"

    # Bring up network interface
    ifup "${interface_name}";
}

# Check connectivity according to PDP type
check_modem_connectivity()
{
    local ifdev="$1"
    local pdp_type="$2"

    case "$pdp_type" in
        ipv4)
            ping -c 2 -w 5 -I "$ifdev" 223.5.5.5 >/dev/null 2>&1
            return $?
            ;;
        ipv6)
            ping -6 -c 2 -w 5 -I "$ifdev" 2400:3200::1 >/dev/null 2>&1 && return 0
            ping6 -c 2 -w 5 -I "$ifdev" 2400:3200::1 >/dev/null 2>&1
            return $?
            ;;
        *)
            ping -c 2 -w 5 -I "$ifdev" 223.5.5.5 >/dev/null 2>&1 && return 0
            ping -6 -c 2 -w 5 -I "$ifdev" 2400:3200::1 >/dev/null 2>&1 && return 0
            ping6 -c 2 -w 5 -I "$ifdev" 2400:3200::1 >/dev/null 2>&1
            return $?
            ;;
    esac
}

# Query netifd interface health by PDP address family
netifd_iface_has_v4()
{
    local iface="$1" status
    [ -n "$iface" ] || return 1
    status=$(ubus call "network.interface.${iface}" status 2>/dev/null) || return 1
    [ -n "$status" ] || return 1
    printf '%s\n' "$status" | jq -e '
        (.up == true) and
        ([."ipv4-address"[]?.address? | select(type == "string" and . != "" and . != "0.0.0.0")] | length > 0) and
        ([.route[]? | select((.target? == "0.0.0.0") and ((.mask? // -1) == 0))] | length > 0)
    ' >/dev/null 2>&1
}

netifd_iface_has_v6()
{
    local iface="$1" status
    [ -n "$iface" ] || return 1
    status=$(ubus call "network.interface.${iface}" status 2>/dev/null) || return 1
    [ -n "$status" ] || return 1
    printf '%s\n' "$status" | jq -e '
        (.up == true) and
        ((
            ([."ipv6-address"[]?.address? | select(type == "string" and . != "" and (startswith("fe80:") | not) and . != "::")] | length) +
            ([."ipv6-prefix-assignment"[]?.address? | select(type == "string" and . != "")] | length) +
            ([."ipv6-prefix"[]?.address? | select(type == "string" and . != "")] | length)
        ) > 0) and
        ([.route[]? | select((.target? == "::") and ((.mask? // -1) == 0))] | length > 0)
    ' >/dev/null 2>&1
}

check_session_family_ok()
{
    local family="$1" mode="$2" iface_v4="$3" iface_v6="$4"
    case "$family" in
        ipv4)
            netifd_iface_has_v4 "$iface_v4" && return 0
            [ "$mode" = "modemmanager" ] && netifd_iface_has_v4 "${iface_v4}_4" && return 0
            return 1
            ;;
        ipv6)
            if [ "$mode" = "modemmanager" ]; then
                netifd_iface_has_v6 "$iface_v4" && return 0
                netifd_iface_has_v6 "${iface_v4}_6" && return 0
                return 1
            fi
            netifd_iface_has_v6 "$iface_v6"
            return $?
            ;;
    esac
    return 1
}

query_modem_cgpaddr()
{
    local at_port="$1" define_connect="$2" family="$3"
    at "$at_port" "AT+CGPADDR=${define_connect}" | awk -v fam="$family" '
        /\+CGPADDR:[ \t]*/ {
            line = $0
            sub(/^.*\+CGPADDR:[ \t]*/, "", line)
            n = split(line, f, ",")
            for (i = 2; i <= n; i++) {
                v = f[i]
                gsub(/["\r \t]/, "", v)
                if (fam == "ipv4" && v ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/) {
                    print v
                    exit
                }
                if (fam == "ipv6") {
                    if (index(v, ":") > 0 && v ~ /^[0-9A-Fa-f:.]+$/) {
                        z = v
                        gsub(/[:0.]/, "", z)
                        if (z != "") {
                            print v
                            exit
                        }
                    } else {
                        m = split(v, o, ".")
                        if (m == 16) {
                            valid16 = 1
                            nonzero = 0
                            for (j = 1; j <= 16; j++) {
                                if (!(o[j] ~ /^[0-9]+$/) || o[j] + 0 < 0 || o[j] + 0 > 255) {
                                    valid16 = 0
                                    break
                                }
                                if (o[j] + 0 != 0) nonzero = 1
                            }
                            if (valid16 && nonzero) {
                                printf "%x:%x:%x:%x:%x:%x:%x:%x\n",
                                    o[1]*256+o[2], o[3]*256+o[4],
                                    o[5]*256+o[6], o[7]*256+o[8],
                                    o[9]*256+o[10], o[11]*256+o[12],
                                    o[13]*256+o[14], o[15]*256+o[16]
                                exit
                            }
                        }
                    }
                }
            }
        }'
}

run_modem_dial()
{
    local mode="$1" at_port="$2" manufacturer="$3" platform="$4" define_connect="$5" modem_no="$6" interface_name="$7"
    echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem dial" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    case "$mode" in
        "gobinet") gobinet_dial "${at_port}" "${manufacturer}" "${define_connect}" ;;
        "ecm") ecm_dial "${at_port}" "${manufacturer}" "${define_connect}" ;;
        "rndis") rndis_dial "${at_port}" "${manufacturer}" "${platform}" "${define_connect}" "${modem_no}" ;;
        "modemmanager") modemmanager_dial "${interface_name}" "${define_connect}" ;;
        *) ecm_dial "${at_port}" "${manufacturer}" "${define_connect}" ;;
    esac
}

# Check modem network connection
# $1: Config ID
# $2: Modem index
# $3: Dial mode
modem_network_task()
{
    local config_id="$1"
    local modem_no="$2"
    local mode="$3"

    # Get AT port, manufacturer, platform, connection definition, interface name
    local at_port=$(uci -q get modem.modem${modem_no}.at_port)
    local manufacturer=$(uci -q get modem.modem${modem_no}.manufacturer)
    local platform=$(uci -q get modem.modem${modem_no}.platform)
    local define_connect=$(uci -q get modem.modem${modem_no}.define_connect)
    local interface_name="wwan_5g_${modem_no}"
    local interface_name_ipv6="wwan6_5g_${modem_no}"
    local interface_network=$(uci -q get modem.modem${modem_no}.network_interface)
    # Re-fetch AT port if not acquired (avoid dialing during recognition)
    while [ -z "$manufacturer" ] || [ "$manufacturer" = "unknown" ]; do
        at_port=$(uci -q get modem.modem${modem_no}.at_port)
        manufacturer=$(uci -q get modem.modem${modem_no}.manufacturer)
        platform=$(uci -q get modem.modem${modem_no}.platform)
        define_connect=$(uci -q get modem.modem${modem_no}.define_connect)
        sleep 1s
    done

    # IPv4/IPv6 caches and retry backoff state
    local ipv4_cache="" ipv6_cache=""
    local fail_count=0 side_fail_v4=0 side_fail_v6=0
    local backoff="$MODEM_POLL_INTERVAL" sleep_sec="$MODEM_POLL_INTERVAL" loops=0

    # Output log
    echo "[$(date +"%Y-%m-%d %H:%M:%S")] Start network task" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
    while true; do
        sleep_sec="$MODEM_POLL_INTERVAL"

        # Global
        local enable_dial=$(uci -q get modem.@global[0].enable_dial)
        if [ "$enable_dial" != "1" ]; then
            echo "[$(date +"%Y-%m-%d %H:%M:%S")] The dialing configuration has been disabled, this network task quit" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
            break
        fi
        # Per-modem
        enable=$(uci -q get modem.${config_id}.enable)
        if [ "$enable" != "1" ]; then
            echo "[$(date +"%Y-%m-%d %H:%M:%S")] The modem has disabled dialing, this network task quit" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
            break
        fi

        # Network connection check
        local pdp_type=$(uci -q get modem.${config_id}.pdp_type)
        pdp_type="$(printf '%s' "${pdp_type:-ipv4v6}" | tr 'A-Z' 'a-z')"
        case "$pdp_type" in
            ipv4|ipv6|ipv4v6) ;;
            *) pdp_type="ipv4v6" ;;
        esac

        if check_modem_connectivity "$interface_network" "$pdp_type"; then
            fail_count=0
            side_fail_v4=0
            side_fail_v6=0
            backoff="$MODEM_POLL_INTERVAL"
        else
            echo "[$(date +"%Y-%m-%d %H:%M:%S")] ping failed (${pdp_type})" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
            local sess_v4_ok=0 sess_v6_ok=0 need_full_recover=0 recover_v4_only=0 recover_v6_only=0

            case "$pdp_type" in
                ipv6)
                    if check_session_family_ok "ipv6" "$mode" "$interface_name" "$interface_name_ipv6"; then
                        sess_v6_ok=1
                    fi
                    ;;
                ipv4)
                    if check_session_family_ok "ipv4" "$mode" "$interface_name" "$interface_name_ipv6"; then
                        sess_v4_ok=1
                    fi
                    ;;
                ipv4v6)
                    check_session_family_ok "ipv4" "$mode" "$interface_name" "$interface_name_ipv6" && sess_v4_ok=1
                    check_session_family_ok "ipv6" "$mode" "$interface_name" "$interface_name_ipv6" && sess_v6_ok=1
                    ;;
            esac

            if { [ "$pdp_type" = "ipv6" ] && [ "$sess_v6_ok" -eq 1 ]; } || \
               { [ "$pdp_type" = "ipv4" ] && [ "$sess_v4_ok" -eq 1 ]; } || \
               { [ "$pdp_type" = "ipv4v6" ] && [ "$sess_v4_ok" -eq 1 ] && [ "$sess_v6_ok" -eq 1 ]; }; then
                echo "[$(date +"%Y-%m-%d %H:%M:%S")] Probe target unreachable while ${pdp_type} netifd session is healthy; skip redial" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                fail_count=0
                side_fail_v4=0
                side_fail_v6=0
                backoff="$MODEM_POLL_INTERVAL"
            elif [ "$pdp_type" = "ipv4v6" ] && [ "$sess_v4_ok" -ne "$sess_v6_ok" ]; then
                fail_count=0
                if [ "$sess_v4_ok" -eq 0 ]; then
                    side_fail_v4=$((side_fail_v4 + 1))
                    side_fail_v6=0
                    if [ "$side_fail_v4" -ge "$MODEM_FAIL_THRESHOLD" ]; then
                        recover_v4_only=1
                    fi
                else
                    side_fail_v6=$((side_fail_v6 + 1))
                    side_fail_v4=0
                    if [ "$side_fail_v6" -ge "$MODEM_FAIL_THRESHOLD" ]; then
                        recover_v6_only=1
                    fi
                fi
            else
                side_fail_v4=0
                side_fail_v6=0
                fail_count=$((fail_count + 1))
                if [ "$fail_count" -ge "$MODEM_FAIL_THRESHOLD" ]; then
                    need_full_recover=1
                fi
            fi

            if [ "$recover_v4_only" -eq 1 ]; then
                echo "[$(date +"%Y-%m-%d %H:%M:%S")] Dual-stack IPv4 side lost while IPv6 healthy; recovering ${interface_name}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                if [ "$mode" = "modemmanager" ]; then
                    modemmanager_dial "${interface_name}" "${define_connect}"
                else
                    local ipv4=$(query_modem_cgpaddr "${at_port}" "${define_connect}" "ipv4")
                    if [ -n "$ipv4" ]; then
                        case "$ipv4" in
                            *"0.0.0.0"*) ;;
                            *)
                                ipv4_cache="${ipv4}"
                                if [ "$manufacturer" = "fibocom" ] && [ "$platform" = "mediatek" ]; then
                                    reset_network_interface "${at_port}" "${define_connect}" "${modem_no}"
                                fi
                                ;;
                        esac
                    fi
                    ifup "${interface_name}"
                    "${MODEM_FW_INIT}" reload
                fi
                sleep_sec="$backoff"
                backoff=$((backoff * 2))
                [ "$backoff" -gt "$MODEM_BACKOFF_MAX" ] && backoff="$MODEM_BACKOFF_MAX"
            elif [ "$recover_v6_only" -eq 1 ]; then
                echo "[$(date +"%Y-%m-%d %H:%M:%S")] Dual-stack IPv6 side lost while IPv4 healthy; recovering ${interface_name_ipv6}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                if [ "$mode" = "modemmanager" ]; then
                    modemmanager_dial "${interface_name}" "${define_connect}"
                else
                    ifup "${interface_name_ipv6}"
                    "${MODEM_FW_INIT}" reload
                fi
                sleep_sec="$backoff"
                backoff=$((backoff * 2))
                [ "$backoff" -gt "$MODEM_BACKOFF_MAX" ] && backoff="$MODEM_BACKOFF_MAX"
            elif [ "$need_full_recover" -eq 1 ]; then
                if [ "$mode" = "modemmanager" ]; then
                    echo "[$(date +"%Y-%m-%d %H:%M:%S")] ModemManager ${pdp_type} session lost (${fail_count} checks); bringing up ${interface_name}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                    modemmanager_dial "${interface_name}" "${define_connect}"
                    "${MODEM_FW_INIT}" reload
                elif [ "$pdp_type" = "ipv6" ]; then
                    local ipv6=$(query_modem_cgpaddr "${at_port}" "${define_connect}" "ipv6")
                    if [ -z "$ipv6" ]; then
                        echo "[$(date +"%Y-%m-%d %H:%M:%S")] Unable to get IPv6 PDP address (${fail_count} checks)" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                        echo "[$(date +"%Y-%m-%d %H:%M:%S")] Redefine connect to ${define_connect}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                        service modem reload
                        run_modem_dial "${mode}" "${at_port}" "${manufacturer}" "${platform}" "${define_connect}" "${modem_no}" "${interface_name}"
                        ifup "${interface_name_ipv6}"
                        "${MODEM_FW_INIT}" reload
                    else
                        [ -n "$ipv6_cache" ] && [ "$ipv6" != "$ipv6_cache" ] && \
                            echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} IPv6 address has changed" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                        ipv6_cache="${ipv6}"
                        echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} current IPv6 address : ${ipv6}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                        ifup "${interface_name_ipv6}"
                        "${MODEM_FW_INIT}" reload
                    fi
                else
                    local ipv4=$(query_modem_cgpaddr "${at_port}" "${define_connect}" "ipv4")
                    local ipv6="" ipv4_valid=1
                    if [ -z "$ipv4" ]; then
                        ipv4_valid=0
                    else
                        case "$ipv4" in
                            *"0.0.0.0"*) ipv4_valid=0 ;;
                        esac
                    fi
                    [ "$pdp_type" = "ipv4v6" ] && ipv6=$(query_modem_cgpaddr "${at_port}" "${define_connect}" "ipv6")
                    if [ "$ipv4_valid" -eq 0 ] && { [ "$pdp_type" != "ipv4v6" ] || [ -z "$ipv6" ]; }; then
                        if [ -z "$ipv4" ]; then
                            echo "[$(date +"%Y-%m-%d %H:%M:%S")] Unable to get IPv4 address (${fail_count} checks)" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                            echo "[$(date +"%Y-%m-%d %H:%M:%S")] Redefine connect to ${define_connect}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                            service modem reload
                            run_modem_dial "${mode}" "${at_port}" "${manufacturer}" "${platform}" "${define_connect}" "${modem_no}" "${interface_name}"
                        else
                            echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} current IPv4 address : ${ipv4}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                            run_modem_dial "${mode}" "${at_port}" "${manufacturer}" "${platform}" "${define_connect}" "${modem_no}" "${interface_name}"
                        fi
                        ifup "${interface_name}"
                        [ "$pdp_type" = "ipv4v6" ] && ifup "${interface_name_ipv6}"
                        "${MODEM_FW_INIT}" reload
                    elif [ "$ipv4_valid" -eq 0 ] && [ -n "$ipv6" ]; then
                        [ -n "$ipv6_cache" ] && [ "$ipv6" != "$ipv6_cache" ] && \
                            echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} IPv6 address has changed" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                        ipv6_cache="${ipv6}"
                        echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} current IPv6 address : ${ipv6}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                        ifup "${interface_name}"
                        ifup "${interface_name_ipv6}"
                        "${MODEM_FW_INIT}" reload
                    else
                        local v6_changed=0
                        if [ "$pdp_type" = "ipv4v6" ] && [ -n "$ipv6" ] && [ "$ipv6" != "$ipv6_cache" ]; then
                            v6_changed=1
                        fi
                        if [ "$ipv4" != "$ipv4_cache" ] || [ "$v6_changed" -eq 1 ] || [ "$fail_count" -ge "$MODEM_FAIL_THRESHOLD" ]; then
                            [ -n "$ipv4_cache" ] && [ "$ipv4" != "$ipv4_cache" ] && \
                                echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} IPv4 address has changed" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                            echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} current IPv4 address : ${ipv4}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                            ipv4_cache="${ipv4}"
                            if [ "$pdp_type" = "ipv4v6" ] && [ -n "$ipv6" ]; then
                                [ -n "$ipv6_cache" ] && [ "$ipv6" != "$ipv6_cache" ] && \
                                    echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} IPv6 address has changed" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                                ipv6_cache="${ipv6}"
                                echo "[$(date +"%Y-%m-%d %H:%M:%S")] Modem${modem_no} current IPv6 address : ${ipv6}" >> "${MODEM_RUNDIR}/modem${modem_no}_dial.cache"
                            fi
                            if [ "$manufacturer" = "fibocom" ] && [ "$platform" = "mediatek" ]; then
                                reset_network_interface "${at_port}" "${define_connect}" "${modem_no}"
                            fi
                            ifup "${interface_name}"
                            [ "$pdp_type" = "ipv4v6" ] && ifup "${interface_name_ipv6}"
                            "${MODEM_FW_INIT}" reload
                        fi
                    fi
                fi
                sleep_sec="$backoff"
                backoff=$((backoff * 2))
                [ "$backoff" -gt "$MODEM_BACKOFF_MAX" ] && backoff="$MODEM_BACKOFF_MAX"
            fi
        fi

        sleep "${sleep_sec}s"
        loops=$((loops + 1))
        if [ "$MODEM_MAX_LOOPS" -gt 0 ] 2>/dev/null && [ "$loops" -ge "$MODEM_MAX_LOOPS" ]; then
            break
        fi
    done
}

modem_network_task "$1" "$2" "$3"
