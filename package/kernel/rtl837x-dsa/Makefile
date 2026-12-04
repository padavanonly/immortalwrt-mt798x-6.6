# SPDX-License-Identifier: GPL-2.0-only

include $(TOPDIR)/rules.mk
include $(INCLUDE_DIR)/kernel.mk

PKG_NAME:=rtl837x-dsa
PKG_VERSION:=0.3.0
PKG_RELEASE:=2

PKG_LICENSE:=GPL-2.0-only
PKG_MAINTAINER:=StarField Xu <air_jinkela@163.com>

PKG_BUILD_PARALLEL:=1
PKG_EXTMOD_SUBDIRS:=src

include $(INCLUDE_DIR)/package.mk

define KernelPackage/rtl8372n-dsa
  SUBMENU:=Network Devices
  TITLE:=Realtek RTL8372N/RTL8373 DSA switch driver (Linux 6.6 + 802.1Q PPE)
  DEPENDS:=+kmod-dsa +kmod-phylink +kmod-sfp +kmod-regmap-core +kmod-hwmon-core
  CONFLICTS:=kmod-switch-rtl837x
  KCONFIG:= \
	CONFIG_NET_DSA_TAG_8021Q=y \
	CONFIG_NET_DSA_TAG_MXL862_8021Q=y \
	CONFIG_NET_DSA_TAG_RTL8_4=y
  FILES:=$(PKG_BUILD_DIR)/src/rtl8372n_dsa.ko
  AUTOLOAD:=$(call AutoLoad,42,rtl8372n_dsa,1)
endef

define KernelPackage/rtl8372n-dsa/description
  Linux DSA driver for Realtek RTL8372/RTL8372N/RTL8373 multi-gigabit switches
  from airjinkela/rtl837x-dsa-driver (v0.3.0) with Linux 6.6 compatibility,
  default DSA_TAG_PROTO_MXL862_8021Q for MediaTek PPE HNAT hardware offload,
  per-port link-gated MIB polling (500ms SFP+ polling), TM1 thermal hwmon,
  and serialized MDB updates on TP-Link TL-7DR7299 v1.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)/src
	$(CP) ./src/* $(PKG_BUILD_DIR)/src/
	$(Build/Patch)
endef

define Build/Compile
	+$(KERNEL_MAKE) $(PKG_JOBS) \
		M="$(PKG_BUILD_DIR)/src" \
		CONFIG_RTL8372N_DSA=m \
		modules
endef

$(eval $(call KernelPackage,rtl8372n-dsa))
