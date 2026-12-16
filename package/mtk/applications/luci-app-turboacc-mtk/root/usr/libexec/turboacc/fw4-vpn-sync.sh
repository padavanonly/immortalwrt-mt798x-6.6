#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Re-attach active overlay/VPN tunnels after firewall4 reloads flowtable inet fw4 ft.

[ -x /etc/hotplug.d/net/40-turboacc-vpn-flowtable ] && \
	/etc/hotplug.d/net/40-turboacc-vpn-flowtable sync >/dev/null 2>&1 || true

exit 0
