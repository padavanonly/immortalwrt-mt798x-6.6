# SPDX-License-Identifier: GPL-2.0-only

include $(TOPDIR)/rules.mk

PKG_NAME:=crash-diag
PKG_VERSION:=1.0
PKG_RELEASE:=5
PKG_LICENSE:=GPL-2.0-only
PKG_BUILD_DEPENDS:=PACKAGE_luci-base:luci-base/host

include $(INCLUDE_DIR)/package.mk

define Package/crash-diag
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=Serial-less kernel crash diagnostics (pstore + netconsole)
  DEPENDS:=+kmod-netconsole +@KERNEL_DEBUG_KERNEL +@KERNEL_SOFTLOCKUP_DETECTOR +@KERNEL_HARDLOCKUP_DETECTOR +@KERNEL_DETECT_HUNG_TASK +@KERNEL_WQ_WATCHDOG
endef

define Package/crash-diag/description
  Serial-less kernel crash diagnostics for routers without a console UART.
  Enables softlockup/hung-task/oops panic sysctls, archives pstore ramoops
  crash logs on boot (preventing bootloader pstore recovery loops), and provides
  safe unicast netconsole setup via /usr/sbin/netconsole-ctl.
endef

define Package/crash-diag/conffiles
/etc/config/netconsole
endef

define Package/luci-app-crash-diag
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI support for Kernel Crash Diagnostics
  DEPENDS:=+crash-diag +luci-base +jshn
  PKGARCH:=all
endef

define Package/luci-app-crash-diag/description
  LuCI web interface for configuring netconsole, inspecting kernel watchdog
  sysctls and pstore state, and viewing or downloading archived crash logs.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
	:
endef

define Package/crash-diag/install
	$(INSTALL_DIR) $(1)/etc/sysctl.d $(1)/etc/init.d $(1)/etc/config $(1)/usr/sbin
	$(INSTALL_DATA) ./files/etc/sysctl.d/15-crash-diag.conf $(1)/etc/sysctl.d/15-crash-diag.conf
	$(INSTALL_BIN) ./files/etc/init.d/pstore_archive $(1)/etc/init.d/pstore_archive
	$(INSTALL_CONF) ./files/etc/config/netconsole $(1)/etc/config/netconsole
	$(INSTALL_BIN) ./files/etc/init.d/netconsole $(1)/etc/init.d/netconsole
	$(INSTALL_BIN) ./files/usr/sbin/netconsole-ctl $(1)/usr/sbin/netconsole-ctl
endef

define Package/luci-app-crash-diag/install
	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/etc/uci-defaults/99-crash-diag-luci $(1)/etc/uci-defaults/99-crash-diag-luci
	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./files/usr/libexec/rpcd/crash-diag $(1)/usr/libexec/rpcd/crash-diag
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/luci-app-crash-diag.json $(1)/usr/share/rpcd/acl.d/luci-app-crash-diag.json
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./files/usr/share/luci/menu.d/luci-app-crash-diag.json $(1)/usr/share/luci/menu.d/luci-app-crash-diag.json
	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/system
	$(INSTALL_DATA) ./files/www/luci-static/resources/view/system/crash-diag.js $(1)/www/luci-static/resources/view/system/crash-diag.js
	if [ -x "$(STAGING_DIR_HOSTPKG)/bin/po2lmo" ]; then \
		$(INSTALL_DIR) $(1)/usr/lib/lua/luci/i18n; \
		$(STAGING_DIR_HOSTPKG)/bin/po2lmo ./po/zh_Hans/crash-diag.po $(1)/usr/lib/lua/luci/i18n/crash-diag.zh-cn.lmo; \
	fi
endef

$(eval $(call BuildPackage,crash-diag))
$(eval $(call BuildPackage,luci-app-crash-diag))
