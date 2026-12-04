# SPDX-License-Identifier: GPL-2.0

include $(TOPDIR)/rules.mk

PKG_NAME:=as21xxx-firmware
PKG_VERSION:=2026.01.21
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0

include $(INCLUDE_DIR)/package.mk

define Package/as21xxx-firmware
  SECTION:=firmware
  CATEGORY:=Firmware
  TITLE:=Aeonsemi AS21xxx / Airoha AN8831X PHY firmware
  PKGARCH:=all
endef

define Package/as21xxx-firmware/description
  Firmware package for Aeonsemi AS21xxx and Airoha AN8831X 10G Ethernet PHYs.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
endef

define Package/as21xxx-firmware/install
	$(INSTALL_DIR) $(1)/lib/firmware
	$(INSTALL_DATA) \
		./firmware/as21x1x_fw.bin \
		$(1)/lib/firmware/as21x1x_fw.bin
endef

$(eval $(call BuildPackage,as21xxx-firmware))
