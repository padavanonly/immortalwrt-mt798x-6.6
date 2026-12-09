# SPDX-License-Identifier: GPL-2.0-or-later
#
# Copyright (C) 2025 MediaTek Inc. All Rights Reserved.
# Author: Ren-Ting Wang <ren-ting.wang@mediatek.com>
#
include $(TOPDIR)/rules.mk
include $(INCLUDE_DIR)/kernel.mk

PKG_NAME:=mtk_npu
PKG_RELEASE:=1
PKG_FILE_DEPENDS:=$(CURDIR)/src/ \
	$(if $(CONFIG_PACKAGE_npu-rebb-mod-fw),$(TOPDIR)/tools/npu-fw-mod/)
PKG_CONFIG_DEPENDS:= \
	CONFIG_MTK_NPU_SUPPORT \
	CONFIG_MTK_NPU_REBB_SUPPORT \
	CONFIG_MTK_NPU_SECURE_FW \
	CONFIG_MTK_NPU_THERMAL \
	CONFIG_MTK_NPU_MEM_TEST \
	CONFIG_MTK_NPU_LOGGER \
	CONFIG_MTK_NPU_LOGGER_FW_DEFAULT_RUNNING \
	CONFIG_MTK_NPU_STATISTIC \
	CONFIG_MTK_NPU_GRE \
	CONFIG_MTK_NPU_GRETAP \
	CONFIG_MTK_NPU_PPP \
	CONFIG_MTK_NPU_L2TP \
	CONFIG_MTK_NPU_L2TP_V2 \
	CONFIG_MTK_NPU_PPTP \
	CONFIG_MTK_NPU_VXLAN \
	CONFIG_MTK_NPU_ADPT_FWD \
	CONFIG_MTK_NPU_L4S \
	CONFIG_MTK_NPU_RATE_LIMIT \
	CONFIG_NPU_TNL_NUM \
	CONFIG_IPV6 \
	CONFIG_PACKAGE_npu-rebb-mod-fw

include $(INCLUDE_DIR)/package.mk
include $(INCLUDE_DIR)/package-defaults.mk

NPU_KERNEL_PKGS:=
NPU_PKGS:=

include npu.mk
include $(filter-out npu.mk,$(wildcard *.mk))

EXTRA_CFLAGS+= \
	$(patsubst CONFIG_%, -DCONFIG_%=1, $(patsubst %=m,%,$(filter %=m,$(EXTRA_KCONFIG)))) \
	$(patsubst CONFIG_%, -DCONFIG_%=1, $(patsubst %=y,%,$(filter %=y,$(EXTRA_KCONFIG))))

EXTRA_CFLAGS+= \
	-Wall -Werror

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	$(CP) ./src/* $(PKG_BUILD_DIR)/
	$(Build/Patch)
endef

define Build/InstallDev
	$(INSTALL_DIR) $(1)/usr/include/npu
	$(CP) $(PKG_BUILD_DIR)/inc/* $(1)/usr/include/npu/
	$(CP) $(PKG_BUILD_DIR)/protocol/inc/* $(1)/usr/include/npu/
	$(CP) $(PKG_BUILD_DIR)/npu-dpdk/inc/* $(1)/usr/include/npu/
	$(CP) $(PKG_BUILD_DIR)/npu-flow/inc/* $(1)/usr/include/npu/
	$(CP) $(PKG_BUILD_DIR)/npu-nf_hnat/inc/* $(1)/usr/include/npu/
	$(CP) $(PKG_BUILD_DIR)/npu-mcast/inc/* $(1)/usr/include/npu/
endef

define Build/Compile
	$(MAKE) -C "$(LINUX_DIR)" \
		$(KERNEL_MAKE_FLAGS) \
		M="$(PKG_BUILD_DIR)" \
		EXTRA_CFLAGS="$(EXTRA_CFLAGS)" \
		$(EXTRA_KCONFIG) \
		modules
endef

$(foreach KERNEL_PKG,$(NPU_KERNEL_PKGS),$(eval $(call KernelPackage,$(KERNEL_PKG))))
$(foreach PKG,$(NPU_PKGS),$(eval $(call BuildPackage,$(PKG))))
