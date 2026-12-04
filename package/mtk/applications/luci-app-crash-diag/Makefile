# SPDX-License-Identifier: GPL-2.0-only

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-crash-diag
PKG_VERSION:=1.0
PKG_RELEASE:=6
PKG_LICENSE:=GPL-2.0-only

LUCI_TITLE:=LuCI support for Kernel Crash Diagnostics
LUCI_DESCRIPTION:=Serial-less kernel crash diagnostics (pstore + netconsole) and LuCI web interface for configuring netconsole, inspecting kernel watchdog sysctls and pstore state, and viewing or downloading archived crash logs.
LUCI_DEPENDS:=+luci-base +rpcd +jshn +kmod-netconsole +@KERNEL_DEBUG_KERNEL +@KERNEL_SOFTLOCKUP_DETECTOR +@KERNEL_HARDLOCKUP_DETECTOR +@KERNEL_DETECT_HUNG_TASK +@KERNEL_WQ_WATCHDOG
LUCI_PKGARCH:=all
PKG_PROVIDES:=crash-diag

define Package/$(PKG_NAME)/conffiles
/etc/config/netconsole
endef

define Build/Prepare/$(PKG_NAME)
	chmod 0755 $(PKG_BUILD_DIR)/root/etc/init.d/pstore_archive
	chmod 0755 $(PKG_BUILD_DIR)/root/etc/init.d/netconsole
	chmod 0755 $(PKG_BUILD_DIR)/root/etc/uci-defaults/99-crash-diag-luci
	chmod 0755 $(PKG_BUILD_DIR)/root/usr/sbin/netconsole-ctl
	chmod 0755 $(PKG_BUILD_DIR)/root/usr/libexec/rpcd/crash-diag
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
