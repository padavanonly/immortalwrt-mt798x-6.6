# SPDX-License-Identifier: GPL-2.0-or-later
#
# Copyright (C) 2025 MediaTek Inc. All Rights Reserved.
# Author: Ren-Ting Wang <ren-ting.wang@mediatek.com>
#

NPU_PKGS+= \
	npu-rebb-fw \
	npu-rebb-mod-fw

define Package/npu-rebb-fw
  TITLE:=MediaTek Network Processor Unit ReBB Firmware
  SECTION:=firmware
  CATEGORY:=Firmware
  DEFAULT:=y if MTK_NPU_REBB_SUPPORT && !TARGET_mediatek_filogic_hwifi_a73
  DEPENDS:=@MTK_NPU_REBB_SUPPORT
  CONFLICTS:=npu-rebb-mod-fw
  PROVIDES:=npu-rebb-firmware
endef

define Package/npu-rebb-fw/description
  Support for MediaTek Network Process Unit ReBB firmware.
  The firmware offload and accerlerate APMCU's tunnel protocols traffic.
  Available offload tunnel include L2oGRE, L2TP, PPTP. In addition, the
  firmware also has the capabilities to offload network operations such
  as multicast, L4S etc.
endef

define Package/npu-rebb-fw/install
	$(INSTALL_DIR) $(1)/lib/firmware/mediatek
	$(CP) \
		./firmware/rebb/mt7988_mgmt/tops-mgmt.img \
		./firmware/rebb/mt7988_offload/tops-offload.img \
		$(1)/lib/firmware/mediatek
endef

define Package/npu-rebb-mod-fw
  TITLE:=MediaTek NPU ReBB Firmware (MT7988 Code-Cave Mod)
  SECTION:=firmware
  CATEGORY:=Firmware
  DEFAULT:=y if MTK_NPU_REBB_SUPPORT && TARGET_mediatek_filogic_hwifi_a73
  DEPENDS:=@MTK_NPU_REBB_SUPPORT @TARGET_mediatek_filogic_hwifi_a73
  CONFLICTS:=npu-rebb-fw
  PROVIDES:=npu-rebb-firmware
endef

define Package/npu-rebb-mod-fw/description
  Builds MT7988 NPU ReBB firmware with Clang-21 Xtensa stateless code caves
  in L2SRAM (MISC cmd 0x80..0x82 diagnostics and MMIO/bus visibility probe)
  on top of read-only stock tops-mgmt.img and tops-offload.img assets.
endef

NPU_MOD_PYTHON := $(or $(wildcard /usr/bin/python3),python3)

define Package/npu-rebb-mod-fw/install
	$(INSTALL_DIR) $(1)/lib/firmware/mediatek
	$(NPU_MOD_PYTHON) -B "$(TOPDIR)/tools/npu-fw-mod/build_mod_fw.py" \
		--role mgmt \
		--in-fw "./firmware/rebb/mt7988_mgmt/tops-mgmt.img" \
		--out-fw "$(1)/lib/firmware/mediatek/tops-mgmt.img"
	$(NPU_MOD_PYTHON) -B "$(TOPDIR)/tools/npu-fw-mod/build_mod_fw.py" \
		--role offload \
		--in-fw "./firmware/rebb/mt7988_offload/tops-offload.img" \
		--out-fw "$(1)/lib/firmware/mediatek/tops-offload.img"
endef
