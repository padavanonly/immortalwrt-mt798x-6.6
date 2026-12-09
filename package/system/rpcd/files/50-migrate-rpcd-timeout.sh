#!/bin/sh

[ "$(uci -q get rpcd.@rpcd[0].timeout)" = "30" ] || exit 0

uci set rpcd.@rpcd[0].timeout='180'
uci commit rpcd

exit 0
