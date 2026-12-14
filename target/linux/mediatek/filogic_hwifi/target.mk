ARCH:=aarch64
SUBTARGET:=filogic_hwifi
BOARDNAME:=Filogic 8x0 (Vendor Wi-Fi 7 / hwifi)
CPU_TYPE:=cortex-a53
ARCH_PACKAGES:=aarch64_cortex-a53
CFLAGS:=-Os -pipe -march=armv8-a+crypto+crc -mtune=cortex-a53 -mno-outline-atomics
DEFAULT_PACKAGES += fitblk kmod-crypto-hw-safexcel kmod-crypto-user kmod-cryptodev libopenssl-devcrypto kmod-mediatek_hnat wireless-regdb uboot-envtools kmod-mt798x-2p5g-phy mtkhqos_util autocore-arm luci-app-crash-diag luci-i18n-crash-diag-zh-cn mtk-smp switch regs mii_mgr zram-swap htop tcpdump nano ndisc6 rdisc6 pciutils usbutils coremark jq bc kmod-tun kmod-tls kmod-crypto-chacha20poly1305 luci-proto-wireguard luci-proto-vxlan 464xlat ds-lite 6in4 6rd 6to4 libopenssl-legacy luci-app-upnp luci-i18n-upnp-zh-cn miniupnpd-nftables kmod-cfg80211 iw wget-ssl luci-app-ttyd curl ip-full ss ubi-utils xxd coreutils-stat coreutils-timeout
KERNELNAME:=Image dtbs

define Target/Description
	Build firmware images for MediaTek Filogic boards with Vendor Wi-Fi 7 (hwifi) drivers (Cortex-A53 baseline).
endef
