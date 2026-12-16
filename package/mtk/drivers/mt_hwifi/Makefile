# All rights reserved.
#
# This is free software, licensed under the GNU General Public License v2.
# See /LICENSE for more information.

# The order-only guard is not fail-closed under make -i. Refuse it before rules.mk
# and package.mk can alter MAKEFLAGS or any package recipe can run.
ifneq ($(origin MAKEFLAGS),file)
  $(error Vendor Wi-Fi guarded packages reject explicit MAKEFLAGS overrides)
endif
ifneq ($(flavor MAKEFLAGS),recursive)
  $(error Vendor Wi-Fi guarded packages reject immediate MAKEFLAGS assignments)
endif
ifneq ($(findstring i,$(filter-out --% %=%,$(firstword $(MAKEFLAGS)))),)
  $(error Vendor Wi-Fi guarded packages refuse make -i/--ignore-errors)
endif
ifneq ($(filter --ignore-errors,$(MAKEFLAGS)),)
  $(error Vendor Wi-Fi guarded packages refuse make -i/--ignore-errors)
endif
ifneq ($(origin CURDIR),file)
  $(error mt_hwifi requires CURDIR from GNU make)
endif
ifneq ($(origin USE_SOURCE_DIR),undefined)
  $(error mt_hwifi rejects USE_SOURCE_DIR before package.mk expansion)
endif
ifneq ($(origin USE_GIT_TREE),undefined)
  $(error mt_hwifi rejects USE_GIT_TREE before package.mk expansion)
endif
ifneq ($(origin USE_GIT_SRC_CHECKOUT),undefined)
  $(error mt_hwifi rejects USE_GIT_SRC_CHECKOUT before package.mk expansion)
endif
ifneq ($(origin KERNEL_BUILD_DIR),undefined)
  ifneq ($(origin KERNEL_BUILD_DIR),file)
    $(error Vendor Wi-Fi guarded packages require KERNEL_BUILD_DIR from the package build rules)
  endif
endif
ifneq ($(origin BUILD_DIR_BASE),undefined)
  $(error Vendor Wi-Fi guarded packages reject BUILD_DIR_BASE overrides)
endif
ifneq ($(origin BUILD_DIR),undefined)
  $(error Vendor Wi-Fi guarded packages reject BUILD_DIR overrides)
endif
ifneq ($(origin PKG_NAME),undefined)
  $(error mt_hwifi rejects PKG_NAME overrides before package includes)
endif
ifneq ($(origin PKG_BUILD_DIR),undefined)
  $(error mt_hwifi rejects PKG_BUILD_DIR overrides before package includes)
endif
ifneq ($(origin WIFI_DRIVER_NAME),undefined)
  $(error mt_hwifi rejects WIFI_DRIVER_NAME before package includes)
endif

include $(TOPDIR)/rules.mk
include $(INCLUDE_DIR)/kernel.mk

PKG_NAME:=mt_hwifi
WIFI_DRIVER_NAME:=mt_hwifi
ifneq ($(origin PKG_NAME),file)
  $(error mt_hwifi rejects command-line/environment identity override)
endif
ifneq ($(origin WIFI_DRIVER_NAME),file)
  $(error mt_hwifi rejects command-line/environment WIFI_DRIVER_NAME)
endif
P4REV:=
PKG_VERSION:=TEST
PKG_RELEASE:=23
PKG_SOURCE_URL:=
PKG_BUILD_DIR:=$(KERNEL_BUILD_DIR)/$(WIFI_DRIVER_NAME)
PKG_EXTMOD_SUBDIRS:=wlan_hwifi
ifneq ($(origin PKG_BUILD_DIR),file)
  $(error mt_hwifi rejects command-line/environment build path override)
endif
PKG_KCONFIG:= \
	SUPPORT_OPENWRT \
	CCN34_SPLIT_MAC_SUPPORT \
        CCN67_SPLIT_MAC_SUPPORT \

PKG_CONFIG_DEPENDS:=$(patsubst %,CONFIG_MTK_WIFI7_%,$(sort $(PKG_KCONFIG))) \
	CONFIG_MTK_HWIFI_MEM_SHRINK \
	CONFIG_MTK_HWIFI_TESTMODE_FW \
	CONFIG_MTK_HWIFI_FW_PATH_BE3600 \
	CONFIG_MTK_HWIFI_FW_PATH_BE5040 \
	CONFIG_MTK_HWIFI_FW_PATH_BE7200 \
	CONFIG_MTK_HWIFI_FW_PATH_BE14000 \
	CONFIG_MTK_HWIFI_FW_PATH_BE19000 \
	CONFIG_MTK_WIFI7_SKU_TYPE \
	CONFIG_MTK_WIFI7_FW_LOG_TYPE \
	CONFIG_MTK_WIFI7_2ADIE_TRIBAND \
	CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be5040 \
	CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be7200 \
	CONFIG_PACKAGE_kmod-mt_wifi7-mt7990-be19000 \
	CONFIG_PACKAGE_kmod-mt7990 \
	CONFIG_PACKAGE_kmod-mt7990_dbg \
	CONFIG_PACKAGE_kmod-mt7992 \
	CONFIG_PACKAGE_kmod-mt7992_dbg \
	CONFIG_PACKAGE_kmod-mtk_wed \
	CONFIG_PACKAGE_kmod-en_npu \
	CONFIG_PACKAGE_kmod-mtk_pci \
	CONFIG_PACKAGE_kmod-connac_if

PKG_BUILD_PARALLEL:=1

MTK_DEFAULT_EEPROM := $(CURDIR)/files/eeprom-default/bin/MT7991_MT7976_EEPROM_BE5040_iPAiLNA.bin
MTK_DEFAULT_EEPROM_SHA256 := a500477cbe4a9dc6f3b4d672d58871859af0219d215670a8c7bbdcbf7072287b
PKG_FILE_DEPENDS += $(MTK_DEFAULT_EEPROM)
$(foreach _fwcfg,$(CONFIG_MTK_HWIFI_FW_PATH_BE3600) $(CONFIG_MTK_HWIFI_FW_PATH_BE5040) $(CONFIG_MTK_HWIFI_FW_PATH_BE7200) $(CONFIG_MTK_HWIFI_FW_PATH_BE14000) $(CONFIG_MTK_HWIFI_FW_PATH_BE19000),$(if $(call qstrip,$(_fwcfg)),$(eval PKG_FILE_DEPENDS += $(wildcard $(CURDIR)/files/$(call qstrip,$(_fwcfg))/*))))
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)),)
PKG_FILE_DEPENDS += $(wildcard $(CURDIR)/files/$(patsubst BE14000-%,BE19000-%,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)))/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
endif

# Pinned SHA-256 digests for closed-source firmware blobs
MTK_FW_SHA256.bin/mt7990/rebb/2adie_triband/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := 7e6b13707cd07ccbf4decae0162b7a5b363863a5dc94267972da0d81ea7a047a
MTK_FW_SHA256.bin/mt7990/rebb/2adie_triband/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 46a56a5df3096716174dbb7b8593491715f4864eefa24ff1831e16f468c144a0
MTK_FW_SHA256.bin/mt7990/rebb/2adie_triband/WIFI_RAM_CODE_MT7990_1_1.bin := 54765e25dfca5bd9517c667056d3e3779db9e039e9835088a1778b59c1566315
MTK_FW_SHA256.bin/mt7990/rebb/2adie_triband/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin := d59639cbee56bbccb0d51063d78524e787af3d2a2aa36a7841af5ee1e8b3efe6
MTK_FW_SHA256.bin/mt7990/rebb/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := 9544275aa78584c579db5ce01844aad5b2a5aa71b37c18a1e22045a8a0eebf88
MTK_FW_SHA256.bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin := 0838733461116014f38384b7f8c4796d94b4d13a9318f97b02c910bfcedc9880
MTK_FW_SHA256.bin/mt7990/rebb/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 44987a30377681b9c8dae98473d50c83b79fbe4be9889fc452fe0a0648688149
MTK_FW_SHA256.bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1.bin := a6e2fab41c67d952c4391cb960c022a1b6fc8f095932e27ef7debcb004cf7a0c
MTK_FW_SHA256.bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin := 941de68048eacfab194452d908e9fdeded7e98621fcce100506e6a130b033bbc
MTK_FW_SHA256.bin/mt7990/rebb/ccn34/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := b6c56b5ac06737c88a24791bf9e44245a06be1d101b18bd72fc5a73632822ce1
MTK_FW_SHA256.bin/mt7990/rebb/ccn34/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 321947e8fa73fad757ebd94657189a522c0d3150fc67a7e32f2128aee4f18ab9
MTK_FW_SHA256.bin/mt7990/rebb/ccn34/WIFI_RAM_CODE_MT7990_1_1.bin := ef0643e74bde2873f562b85897b6679e6efc3229e9b326606638cf610938311a
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := 126b54dbb7718f93a78a7fbd1a7d20329c7196d6ed3715d332bad12d1141ecbf
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_1_1_hdr_casan.bin := 1e2723072ae5a108c33e0449594a841e903844846052f4c7e26929626bcaa1d7
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_2_1_hdr.bin := 56f47bd2611fdf0df243078852067789c92bb10adac55cf3cfa011c5239b2601
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_2_1_hdr_casan.bin := 9f2730a65ff1e4291684e4cd7c9cb68e980c6abba47534d1a099c6de0b613ffb
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_3_1_hdr.bin := 7c98f4ff119847b766f9df5bd26999115e7a4ab254ff9d9de5c54c0b7612bcc3
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_3_1_hdr_casan.bin := 48632de0785846cd6093531ca043c15c7e27cb3562d64d1b5283e14b30d34839
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin := 9cf69342437b04239299e65572772043313b6661023d8438f60c85dfe6cf40cd
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin := 71b800bacbc26cfcf4059b1075e16a3893a2fe05c88afc8f40dcfd51a1cd7397
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin := 54aa6e8671a5264a839edecf0815a127052457ff55be9eeb82adda85482c9608
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := fccef3e2f5ac6f69f490dc8827bb7a864fcfa05f4b5e2caa48faac3abb8eab02
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_1_1_casan.bin := e83953cc295bcbf5a435c84ead748ca1651e029f74a5b8721be3a4f0e77071ad
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_2_1.bin := 01acc66a260e7747040fa06b1c27789e2684bbcc58d2a856a94b8ef3880f3cdd
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_2_1_casan.bin := bcac74fee3685b3b19af1f1cc5f08738f3d609f998b4b09de9603e8c4517d57b
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_3_1.bin := 2518e77f438ba5f42c33ed0234cb661fa298b1b52f7f7686f91e5041dab63563
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_3_1_casan.bin := 3956b3ed9f87f4a634b179f000e7bc1d8021b16956514e7e3883cbf89a0d5a93
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := 67eb5c16c2d085dabb09f2bc743d6c2c264b2b7d805fa118acf916dcf597ec16
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_1_1_casan.bin := dc5296f2c0cedc56c71fb4c148e3faf315d0be9c791f682da52220bf9b4e61c4
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_2_1.bin := afe1e367e125d295a8c6421d2f25ce291b45a54121fb5e0e661bb4bd362cfe79
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_2_1_casan.bin := 9ea4ea6272cfdc3e564c5326d3fc38a56b0cb80be38c7e54876ed59c1fc61cb9
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_3_1.bin := 55995686a7871f93415defcab8a3f8f76c8fc33607e14ae74d796a8472b31fa1
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_3_1_casan.bin := 67f1a8c90480cf86a4b8ea6129cbe7dacc9ef4e63db4685547b280ddf5e75cc1
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1.bin := c86ed001b4d8388249ffe49ed26214ad9090e5891abf3845539dae1a7f0bf35e
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin := 649073d5869f47e7321506d55ef21563e7772803cdc85d5b0e88c54592952610
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1_casan.bin := 9b6ca57d9d9f18ac8718d86d794dbf5010375ae724e3909bc0efd3ebf0431c82
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1.bin := e2faae19de81ce3f1a6237b7c1bdf9b51455b42ed2b0222a432ddcb904782b13
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1_TESTMODE.bin := fb55f7534236e0d413da0bf70baabd19debbfb257baa3845ac6b50ee47765d9f
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1_casan.bin := 7b686c3d53222227b9372bdda68f36d2df697bf940525fde2f8f986475872561
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1.bin := f06207ff396aacbde316ec33541ac890d271f5bde360b0a262f6df4ebcb8c542
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1_TESTMODE.bin := 5622042baaa4de40f6c2bee29710f048216675bfc8b87b5372c99f17ae95ef51
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1_casan.bin := 63e82c2762d32b6b46b248585732069123ea60d7377a25ef7fbe0eb15721ff3f
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1.bin := 8eb30d0084e9e57a3c7ac79a9d851a260a5da0fdc0697e28851c2b1fa25feee1
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1_TESTMODE.bin := d696d6ec7b0677bdf4aef0e2be8eb390a596281100996e00827e5df89c792896
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_5_1.bin := f90534b02323d6fad2b0bc4b5f0e95b82f7cdaeab074dc815f93361bedaee86c
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_5_1_TESTMODE.bin := d72bea608c061aaba91236a6c728c2f590ce2769f99bfd4e0a74ba7a72cd44e8
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_6_1.bin := 34ece139c3153d305f7bdc648d465a126dba3c808d654d8545a8a487178f1ef6
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_6_1_TESTMODE.bin := 9b10c154257103acb376336b3b79244bd9e65593d17956ac1840e1235e36bb8b
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_1_1.bin := f64a4ef1de69e94f17eddb117679d16fa8411a4ab7e60e82ae88fea6264b44f2
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_2_1.bin := 6c2cb6ab9a9ca3f5ebbc86cac24df8a152d598902d91f35059383d8b680d3d2e
MTK_FW_SHA256.bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_3_1.bin := 4eb7967b4af04536159d386db7ea8f0b1294c96f31472cf2025e0538c3317973
MTK_FW_SHA256.bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin := 7e21d7e08b39e4aa0559a6c3478c7d3525528c8e7e97754ee9a3696390995bff
MTK_FW_SHA256.bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin := dc6eae447e1d0d7978f3595e367b7403906cdba18f550267098bb4bf6c8be238
MTK_FW_SHA256.bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin := 69a05f9895e8fbfd147a8cc31684863180a1542e5b5a2055fec913bfbfb64eca
MTK_FW_SHA256.bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_4_1.bin := fe332b0d3fc9c3d25440ecc940cc4983d80c1c9be9aa8530a7af79ff463e4200
MTK_FW_SHA256.bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_5_1.bin := b6fdd39ec7aa04501bce48d04653a49c8c6d3e174b1d12e10987bf52a7a84799
MTK_FW_SHA256.bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_6_1.bin := 62f8ca28ae9447eb46a930d856f30ab5c635a210ff65caebda4bb2587fa719df
MTK_FW_SHA256.files/BE14000-20251226/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := 5ded932b4786e238de97749bedf905540a1c882965a65c41b0262ed437d0c937
MTK_FW_SHA256.files/BE14000-20251226/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 971e049308162f4c461b6436518b8cf33a10615f69614eb575dd8957121394c9
MTK_FW_SHA256.files/BE14000-20251226/WIFI_RAM_CODE_MT7990_1_1.bin := 09aeba7ddc3d17d4313e2bac526b403d53e744b1a871ad1df64c4e6e16162cf0
MTK_FW_SHA256.files/BE14000-20251226/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin := c514699033a44caa2be803f699b959ad7253bbcc86492a9b61b0d44cf3070832
MTK_FW_SHA256.files/BE14000-20260311/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := 14220455d9975e0ee901f4c905bf0eb2aeaf767c6f5443169a551af44c22e72b
MTK_FW_SHA256.files/BE14000-20260311/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := b54558552ee4d70794c6772e90cfdcce9d77c9feaaf5ab83e215151c8595e07d
MTK_FW_SHA256.files/BE14000-20260311/WIFI_RAM_CODE_MT7990_1_1.bin := b41bcbdd69306885c0d94783e0fe25956137489970ef958198d6eec5ef274d72
MTK_FW_SHA256.files/BE14000-20260311/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin := b229353cf258df94bb33e184474190553774559c7981941a5a32ac57ef482120
MTK_FW_SHA256.files/BE14000-20261209/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := 12ca9046b6afa250c6c765be1ac4c1a4e161e892a64d01b85712bea7016a51ed
MTK_FW_SHA256.files/BE14000-20261209/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 68917ec811d4636ea3ebefff2655545b6cc60cd8b87a25397088bcc2a2611b8c
MTK_FW_SHA256.files/BE14000-20261209/WIFI_RAM_CODE_MT7990_1_1.bin := 59ce3f1e94b30310f02a4718ff7a0c9be9ea63192b06262af281a3223abe8f3a
MTK_FW_SHA256.files/BE19000-20251226/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := fc8c6b1a40495e3b1c9f52a6bc8e343672fb1412c8bc7886ee4ef57c84c870a0
MTK_FW_SHA256.files/BE19000-20251226/WIFI_MT7990_PHY_RAM_CODE_1_1.bin := c4222701bfd1fc8078c15a3abaf9ee8a154cf32ed96d9ae51c6d35addc0c89f6
MTK_FW_SHA256.files/BE19000-20251226/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 0aa6257534d4d5ce6c3290eeb6483f7d31b3cfa967b11ef4362d5de7c4909b5c
MTK_FW_SHA256.files/BE19000-20251226/WIFI_RAM_CODE_MT7990_1_1.bin := e3521dddd3d2919b621f6925a637fea8653bc88962892c7c29062ae3115d9112
MTK_FW_SHA256.files/BE19000-20251226/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin := da40413e75e50002c54088f423e770dea46026a97118856183858fb81eb01a9c
MTK_FW_SHA256.files/BE19000-20260311/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := b0e5d7794d5101268a6d4bcba31bef8d8b908104ec4d7bec439b95d5fb888f3f
MTK_FW_SHA256.files/BE19000-20260311/WIFI_MT7990_PHY_RAM_CODE_1_1.bin := c2d9e048cc1ce29d472f5bb342445a41bdb2d11c5c904bc904a498ae60ece3f7
MTK_FW_SHA256.files/BE19000-20260311/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 9df39dc262aec716594d2a46a3b6d6da58afbb85a015c2f94bf467db7a764d12
MTK_FW_SHA256.files/BE19000-20260311/WIFI_RAM_CODE_MT7990_1_1.bin := ba5b800e560a7940f1c51db0f99ab4dc249389f6e1a9e4e863f62ff28cc5ff50
MTK_FW_SHA256.files/BE19000-20260311/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin := 21e5f84ee2d410505851727d041e4932846d174ff130fd0ffd4f8894e6a7efa0
MTK_FW_SHA256.files/BE19000-20261209/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin := 12ca9046b6afa250c6c765be1ac4c1a4e161e892a64d01b85712bea7016a51ed
MTK_FW_SHA256.files/BE19000-20261209/WIFI_MT7990_PHY_RAM_CODE_1_1.bin := bd12f941e61130ff657f5b74cce8e0ce47484f501fd7547d1a18b14bbf0230e6
MTK_FW_SHA256.files/BE19000-20261209/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin := 488a44c82e580085ad4e7858d19b43b5a66dc24003352c3a00eab6ad0ee5db21
MTK_FW_SHA256.files/BE19000-20261209/WIFI_RAM_CODE_MT7990_1_1.bin := a259a7110f7ec7cf94b4159349b755db9b4676da96faa439142089dcb4373784
MTK_FW_SHA256.files/BE3600-20251226/WIFI_MT7993_PATCH_MCU_1_1_hdr.bin := afa99e14b06fe08c74a1c17335d83b1df1c9bf4aef0d3d6789a5e0f0994b29f3
MTK_FW_SHA256.files/BE3600-20251226/WIFI_RAM_CODE_MT7993_1_1.bin := f0b4c58a8ce32db78a2a320874d328d0667b6ecd2b294f63ac090bfa6bb72957
MTK_FW_SHA256.files/BE3600-20251226/WIFI_RAM_CODE_MT7993_1_1_TESTMODE.bin := 058fad9c20c4dfd62d363fa47a3771324d398afe61bc16dadffc25282ab59360
MTK_FW_SHA256.files/BE3600-20260311/WIFI_MT7993_PATCH_MCU_1_1_hdr.bin := e3ca02567e703a224719dd80c8f1d0c47642d4bede0c4501249ccf7b7602d973
MTK_FW_SHA256.files/BE3600-20260311/WIFI_RAM_CODE_MT7993_1_1.bin := b35b8c0737b55bd176a7e0142ec902c6edcfee1731b9ae6b2b7ecb557c2637c3
MTK_FW_SHA256.files/BE3600-20260311/WIFI_RAM_CODE_MT7993_1_1_TESTMODE.bin := 79b11c6e94e017ac72c4ac152e003af35af195c86b0e9a21a15c73767438f0dd
MTK_FW_SHA256.files/BE5040-20250423/MT7991_MT7976_EEPROM_BE5040_iPAiLNA.bin := d524a4fd42dc942cae178d465073238f035e89998494c1012218c03662f5dcbd
MTK_FW_SHA256.files/BE5040-20250423/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := 84204b95bebb7b2bcf6d50b186c86eadf4d7ac526caab96221471aab246a019a
MTK_FW_SHA256.files/BE5040-20250423/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := a319d96b1369e8cb1465395551156d57354e3a28aa22f105e69066a5fb7892c8
MTK_FW_SHA256.files/BE5040-20250423/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := 7419de677419f80a0fe0cc8ab26d15ddeeac983f61f5a40c97255ef4e65de84f
MTK_FW_SHA256.files/BE5040-20250423/WIFI_RAM_CODE_MT7992_1_1.bin := 7019ea63fb5836691727ef0a91b65c552b856c8fce308ddd49be21c1ea77694e
MTK_FW_SHA256.files/BE5040-20250423/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin := f17f3775bfc2f21bf13dd656ef0ee55cb0b50dd39c7a99b49d40aa7b09770556
MTK_FW_SHA256.files/BE5040-20251225/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := 6a46b94552add454dbd154fa4945423bacb9fe7d15ff8ee1ee317d83124f14f8
MTK_FW_SHA256.files/BE5040-20251225/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := 11955086388408562f6470f9dcfdfdb0c2e19257c1b3b01c7b912f7651b1a3f1
MTK_FW_SHA256.files/BE5040-20251225/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := e35b0721c17372801ca8625cd32270b45b525c6a314f0d8dae72afabbb5a9a25
MTK_FW_SHA256.files/BE5040-20251225/WIFI_RAM_CODE_MT7992_1_1.bin := fe85e2a203ca08997f40ee749213b20bdd8656f686a5ccc1a8846b2ec50cb6f5
MTK_FW_SHA256.files/BE5040-20251225/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin := 986f83378776bb2b313b4545ee0465bf7cf9ca9c1e78b55b2a728aa43a531a24
MTK_FW_SHA256.files/BE5040-20260310/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := 1577fb68e31bb6535ec7d5757fa07d0df5aa0c0024f6fa9d2da1423b3ca73248
MTK_FW_SHA256.files/BE5040-20260310/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := 43f2db9152dd9aaeb9c27848215445ee8a48978fb2d2f15b13a3af5ecb77e631
MTK_FW_SHA256.files/BE5040-20260310/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := 667a345e351d1a3c3d0d34989794aa8c615e478dc6b785a1fe5f9aee1f587c20
MTK_FW_SHA256.files/BE5040-20260310/WIFI_RAM_CODE_MT7992_1_1.bin := 74dc06194134a79e30d8ebd1d1fbe0a62f1deabda9efa592a4a0d32743811381
MTK_FW_SHA256.files/BE5040-20260310/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin := 6d941d8e40275bf45ea325013c12d4160f7572c5c2db27b6117d2997c941809b
MTK_FW_SHA256.files/BE5040-20261209/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := 40e6f96d56ae8335acf5c61a1ac5b12a13c5473916cac244e17b3278dc491a97
MTK_FW_SHA256.files/BE5040-20261209/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := 0c45ee6f5325c3dbef250fc3706c55876486b4167e4c2c5afe231b125c70a676
MTK_FW_SHA256.files/BE5040-20261209/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := 484522517631a7153c532351fdd7dd5177dd3cd6fc390de2f60ce8b662327428
MTK_FW_SHA256.files/BE5040-20261209/WIFI_RAM_CODE_MT7992_1_1.bin := d021c325587d90ed4054ff8b6ac1ce6664c482690d58ed9f3abf3bdac3a244b5
MTK_FW_SHA256.files/BE7200-20260310/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := 836ab41cb5c7266fc60e16c5312c9726a1bf3ab8e1cbd50fb8a8d340236b0e29
MTK_FW_SHA256.files/BE7200-20260310/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := 1a90a88c0da90dc8e4259472b91cb0e1cb37ba131652da0530c8af6fe7b1e540
MTK_FW_SHA256.files/BE7200-20260310/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := 5c982d6c7f7346096d165374ce70c21beb2fc1a7d97d7ae1b837dfbe887c3f78
MTK_FW_SHA256.files/BE7200-20260310/WIFI_RAM_CODE_MT7992_1_1.bin := 8df1e82b58a64df7c693af01849a1a961f9f8a34cd3273512b771c00b8f9293f
MTK_FW_SHA256.files/BE7200-20260310/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin := 78948516384dd4367236220e8f99a09bc0525321c589db794175895ba79e762d
MTK_FW_SHA256.files/BE7200-20261209/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin := e5f020fad39c273f3b5b6edaf1686493cf69ffffe28442245c3f9e4892e5936d
MTK_FW_SHA256.files/BE7200-20261209/WIFI_MT7992_PHY_RAM_CODE_1_1.bin := 10bc186b3d6c3a18410c8fb555a408c9cb189f989274683a8244c662e4f430ce
MTK_FW_SHA256.files/BE7200-20261209/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin := 251ec759afb974a33d00f27237d232b7dc056533d9d7a328eb9c2073abc153cd
MTK_FW_SHA256.files/BE7200-20261209/WIFI_RAM_CODE_MT7992_1_1.bin := 898ab29b465ccc4190a18c072f52929b8b5db45a53584bdec28a31886f13a046

# $(1)=src_path, $(2)=dst_path, $(3)=digest_key (verified when registered)
define mt_hwifi_install_fw
	test -f "$(1)" || { echo "missing firmware blob: $(1)" >&2; exit 1; }; \
	$(if $(strip $(MTK_FW_SHA256.$(3))),{ $(MKHASH) sha256 "$(1)" | grep -Fxq "$(strip $(MTK_FW_SHA256.$(3)))"; } || { echo "firmware SHA-256 mismatch for $(1) (expected $(strip $(MTK_FW_SHA256.$(3))))" >&2; exit 1; };,) \
	$(INSTALL_BIN) "$(1)" "$(2)" && \
	{ { $(MKHASH) sha256 "$(1)"; $(MKHASH) sha256 "$(2)"; } | uniq -d | grep -q .; } || { echo "installed firmware SHA-256 mismatch for $(2)" >&2; exit 1; };
endef

define mt_hwifi_install_fw_dir
	$(if $(filter y,$(CONFIG_MTK_HWIFI_TESTMODE_FW)),test -n "$(wildcard $(CURDIR)/files/$(1)/*_TESTMODE.bin)" || { echo "ERROR: $(1) does not provide *_TESTMODE.bin; select 20260310/20260311 firmware for TESTMODE" >&2; exit 1; };)
	$(foreach _fw,$(filter-out $(if $(filter y,$(CONFIG_MTK_HWIFI_TESTMODE_FW)),,%_TESTMODE.bin),$(foreach _cand,$(sort $(notdir $(wildcard $(CURDIR)/files/$(1)/*))),$(if $(findstring EEPROM,$(_cand)),,$(_cand)))),$(call mt_hwifi_install_fw,./files/$(1)/$(_fw),$(2)/$(_fw),files/$(1)/$(_fw)))
endef

include $(INCLUDE_DIR)/package.mk

define Build/Prepare
	$(call Build/Prepare/Default)
	test -f "$(MTK_DEFAULT_EEPROM)" || { echo "missing pinned default EEPROM: $(MTK_DEFAULT_EEPROM)" >&2; exit 1; }
	eeprom_digest="$$$$($(MKHASH) sha256 "$(MTK_DEFAULT_EEPROM)")" && test "$$$$eeprom_digest" = "$(MTK_DEFAULT_EEPROM_SHA256)" || { echo "pinned default EEPROM source hash mismatch or mkhash failed" >&2; exit 1; }
	$(INSTALL_DIR) "$(PKG_BUILD_DIR)/bin/mt7992/rebb"
	$(CP) "$(MTK_DEFAULT_EEPROM)" "$(PKG_BUILD_DIR)/bin/mt7992/rebb/MT7991_MT7976_EEPROM_BE5040_iPAiLNA.bin"
	eeprom_digest="$$$$($(MKHASH) sha256 "$(PKG_BUILD_DIR)/bin/mt7992/rebb/MT7991_MT7976_EEPROM_BE5040_iPAiLNA.bin")" && test "$$$$eeprom_digest" = "$(MTK_DEFAULT_EEPROM_SHA256)" || { echo "prepared default EEPROM hash mismatch or mkhash failed" >&2; exit 1; }
endef


# Validate the package source/build boundary before package.mk's prepared/clean rm -rf.
override VENDOR_WIFI_GUARD := $(TOPDIR)/package/mtk/drivers/vendor-wifi-guard.sh
override VENDOR_WIFI_SOURCE_DIR := $(CURDIR)/src
.PHONY: vendor-wifi-predelete-guard
vendor-wifi-predelete-guard:
	@$(VENDOR_WIFI_GUARD) "$(TOPDIR)" "$(VENDOR_WIFI_SOURCE_DIR)" "$(KERNEL_BUILD_DIR)" "$(PKG_BUILD_DIR)" "mt_hwifi" "$(if $(filter-out undefined,$(origin USE_SOURCE_DIR)),active,)" "$(if $(filter-out undefined,$(origin USE_GIT_TREE)),active,)" "$(if $(filter-out undefined,$(origin USE_GIT_SRC_CHECKOUT)),active,)"
STAMP_PREPARED_DEPENDS += | vendor-wifi-predelete-guard
force-clean-build: vendor-wifi-predelete-guard

TAR_CMD=$(HOST_TAR) -C $(1)/ $(TAR_OPTIONS)

define KernelPackage/mt_hwifi
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HW abstraction layer driver
	DEPENDS:=@(TARGET_mediatek_filogic_hwifi||TARGET_mediatek_filogic_hwifi_a73) kmod-mt_wifi7 +kmod-mt_wifi_cmn
	FILES:=$(PKG_BUILD_DIR)/wlan_hwifi/mtk_hwifi.ko
	AUTOLOAD:=$(call AutoLoad,62,mtk_hwifi)
	SUBMENU:=Drivers
	MENU:=1
endef

define KernelPackage/mt_hwifi/description
	Provide HW abstraction layer for CONNAC3/5 interface, mac80211 driver
endef

define KernelPackage/mt_hwifi/config
	source "$(SOURCE)/config.in"
endef

define KernelPackage/mtk_pci
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI PCI driver
	DEPENDS:=kmod-mt_hwifi +kmod-mt_wifi_cmn
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mtk_pci.ko
	AUTOLOAD:=$(call AutoLoad,63,mtk_pci)
	SUBMENU:=Drivers
endef

define KernelPackage/mtk_wed
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI WED driver
	DEPENDS:=kmod-mt_hwifi kmod-warp-hwifi kmod-mtk_pci
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mtk_wed.ko
	AUTOLOAD:=$(call AutoLoad,64,mtk_wed)
	SUBMENU:=Drivers
endef

define KernelPackage/en_npu
	CATEGORY:=MTK Properties
	TITLE:=AIROHA HWIFI NPU driver
	DEPENDS:=kmod-mt_hwifi kmod-warp-hwifi kmod-mtk_pci kmod-mtk_wed
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/en_npu.ko
	AUTOLOAD:=$(call AutoLoad,65,en_npu)
	SUBMENU:=Drivers
endef

define KernelPackage/connac_if
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI CONNAC3/5 interface layer driver
	DEPENDS:=kmod-mt_hwifi kmod-mt_wifi7
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/connac_if.ko
	AUTOLOAD:=$(call AutoLoad,63,connac_if)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7915_
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7915 driver
	DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_MT7915
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7915.ko \
	       $(PKG_BUILD_DIR)/wlan_hwifi/mt7915_dbg.ko
	AUTOLOAD:=$(call AutoLoad,66,mt7915)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7916_
        CATEGORY:=MTK Properties
        TITLE:=MediaTek HWIFI MT7916 driver
        DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_MT7916
        FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7916.ko
        AUTOLOAD:=$(call AutoLoad,66,mt7916)
        SUBMENU:=Drivers
endef

define KernelPackage/bellwether
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI Bellwether driver
	DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_BELLWETHER
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/bellwether.ko
	AUTOLOAD:=$(call AutoLoad,66,bellwether)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7990
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7990 driver
	DEPENDS:=kmod-mt_hwifi +kmod-mt_wifi_cmn
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7990.ko
	MODPARAMS.mt7990:=option_type=$(CONFIG_MTK_HWIFI_MT7990_OPTION_TYPE) \
			  rro_enable=$(CONFIG_MTK_HWIFI_MT7990_RRO_SUPPORT) \
			  intr_option_set=$(CONFIG_MTK_HWIFI_MT7990_INTR_OPTION_SET)
	AUTOLOAD:=$(call AutoLoad,66,mt7990)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7990/config
	if PACKAGE_kmod-mt7990

	config MTK_HWIFI_MT7990_RRO_SUPPORT
		string "HWIFI MT7990 RRO Support"
		default "N"
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_MT7990_OPTION_TYPE
		int "HWIFI MT7990 Option Type"
		default 2
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_MT7990_INTR_OPTION_SET
		int "HWIFI MT7990 Interrupt Option Set"
		default 0
		depends on PACKAGE_kmod-mt_hwifi

	endif #PACKAGE_kmod-mt7990#
endef

define KernelPackage/mt7990_dbg
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7990 Debug driver
	DEPENDS:=kmod-mt7990 kmod-mtk_pci
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7990_dbg.ko
	SUBMENU:=Drivers
endef

define KernelPackage/mt7991
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7991 driver
	DEPENDS:=kmod-mt_hwifi
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7991.ko
	AUTOLOAD:=$(call AutoLoad,66,mt7991)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7992
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7992 driver
	DEPENDS:=kmod-mt_hwifi +kmod-mt_wifi_cmn
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7992.ko
	MODPARAMS.mt7992:=option_type=$(CONFIG_MTK_HWIFI_MT7992_OPTION_TYPE) \
			  rro_mode=$(CONFIG_MTK_HWIFI_MT7992_RRO_MODE) \
			  intr_option_set=$(CONFIG_MTK_HWIFI_MT7992_INTR_OPTION_SET)
	AUTOLOAD:=$(call AutoLoad,66,mt7992)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7992/config
	if PACKAGE_kmod-mt7992

	config MTK_HWIFI_MT7992_RRO_MODE
		int "HWIFI MT7992 RRO Mode"
		default 5 if PACKAGE_kmod-mt_wifi7-mt7992-be5040
		default 4
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_MT7992_OPTION_TYPE
		int "HWIFI MT7992 Option Type"
		default 0
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_MT7992_INTR_OPTION_SET
		int "HWIFI MT7992 Interrupt Option Set"
		default 0
		depends on PACKAGE_kmod-mt_hwifi

	endif #PACKAGE_kmod-mt7992#
endef

define KernelPackage/mt7992_dbg
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7992 Debug driver
	DEPENDS:=kmod-mt7992 kmod-mtk_pci
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7992_dbg.ko
	SUBMENU:=Drivers
endef

define KernelPackage/mt799a
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT799A driver
	DEPENDS:=kmod-mt_hwifi
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt799a.ko
	AUTOLOAD:=$(call AutoLoad,66,mt799a)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7993
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7993 driver
	DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_MT7993
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7993.ko
	MODPARAMS.mt7993:=option_type=$(CONFIG_MTK_HWIFI_MT7993_OPTION_TYPE) \
			  rro_mode=$(CONFIG_MTK_HWIFI_MT7993_RRO_MODE) \
			  intr_option_set=$(CONFIG_MTK_HWIFI_MT7993_INTR_OPTION_SET)
	AUTOLOAD:=$(call AutoLoad,66,mt7993)
	SUBMENU:=Drivers
endef

define KernelPackage/mt7993/config
	if PACKAGE_kmod-mt7993

	config MTK_HWIFI_MT7993_RRO_MODE
		int "HWIFI MT7993 RRO Mode"
		default 5
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_MT7993_OPTION_TYPE
		int "HWIFI MT7993 Option Type"
		default 1
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_MT7993_INTR_OPTION_SET
		int "HWIFI MT7993 Interrupt Option Set"
		default 4
		depends on PACKAGE_kmod-mt_hwifi

	endif #PACKAGE_kmod-mt7993#
endef

define KernelPackage/mt7993_dbg
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT7993 Debug driver
	DEPENDS:=kmod-mt7993 kmod-mtk_pci @MTK_HWIFI_MT7993
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt7993_dbg.ko
	SUBMENU:=Drivers
endef

define KernelPackage/mt799b
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI MT799B driver
	DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_MT799B
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/mt799b.ko
	AUTOLOAD:=$(call AutoLoad,66,mt799b)
	SUBMENU:=Drivers
endef

define KernelPackage/blackhawk_a0
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI BLACKHAWK_A0 driver
	DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_BLACKHAWK_A0
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/blackhawk_a0.ko
	MODPARAMS.blackhawk_a0:=option_type=$(CONFIG_MTK_HWIFI_BLACKHAWK_A0_OPTION_TYPE) \
			  rro_mode=$(CONFIG_MTK_HWIFI_BLACKHAWK_A0_RRO_MODE) \
			  intr_option_set=$(CONFIG_MTK_HWIFI_BLACKHAWK_A0_INTR_OPTION_SET)
	AUTOLOAD:=$(call AutoLoad,66,blackhawk_a0)
	SUBMENU:=Drivers
endef

define KernelPackage/blackhawk_a0/config
	if PACKAGE_kmod-blackhawk_a0

	config MTK_HWIFI_BLACKHAWK_A0_RRO_MODE
		int "HWIFI BLACKHAWK_A0 RRO Mode"
		default 4
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_BLACKHAWK_A0_OPTION_TYPE
		int "HWIFI BLACKHAWK_A0 Option Type"
		default 0
		depends on PACKAGE_kmod-mt_hwifi

	config MTK_HWIFI_BLACKHAWK_A0_INTR_OPTION_SET
		int "HWIFI BLACKHAWK_A0 Interrupt Option Set"
		default 0
		depends on PACKAGE_kmod-mt_hwifi

	endif #PACKAGE_kmod-blackhawk_a0#
endef

define KernelPackage/blackhawk_a0_dbg
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI BLACKHAWK_A0 Debug driver
	DEPENDS:=kmod-blackhawk_a0 kmod-mtk_pci @MTK_HWIFI_BLACKHAWK_A0
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/blackhawk_a0_dbg.ko
	SUBMENU:=Drivers
endef

define KernelPackage/blackhawk_a0_pcie1
	CATEGORY:=MTK Properties
	TITLE:=MediaTek HWIFI BLACKHAWK_A0_PCIE1 driver
	DEPENDS:=kmod-mt_hwifi @MTK_HWIFI_BLACKHAWK_A0_PCIE1
	FILES+=$(PKG_BUILD_DIR)/wlan_hwifi/blackhawk_a0_pcie1.ko
	AUTOLOAD:=$(call AutoLoad,66,blackhawk_a0_pcie1)
	SUBMENU:=Drivers
endef


HWIFI_MT7992_ENABLE := $(or $(CONFIG_PACKAGE_kmod-mt7992),$(filter y,$(CONFIG_MTK_HWIFI_MT7992) $(CONFIG_MTK_WIFI7_CHIP_MT7992)))
HWIFI_MT7992_SKU := $(if $(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be5040),BE5040,$(if $(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be7200),BE7200,$(if $(CONFIG_MTK_WIFI7_SKU_TYPE),$(subst ",,$(strip $(CONFIG_MTK_WIFI7_SKU_TYPE))),$(if $(CONFIG_TARGET_mediatek_filogic_hwifi),BE5040,$(if $(CONFIG_TARGET_mediatek_filogic_hwifi_a73),BE7200,)))))
ifneq ($(and $(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be5040),$(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be7200)),)
  $(error mt_hwifi cannot build MT7992 BE5040 and BE7200 simultaneously in a single target build; select one MT7992 SKU per build)
endif
HWIFI_MT7992_IDX_LOG := $(or $(filter "idx_log",$(CONFIG_MTK_WIFI7_FW_LOG_TYPE)),$(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be5040),$(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be7200))

HWIFI_MT7990_ENABLE := $(or $(CONFIG_PACKAGE_kmod-mt7990),$(filter y,$(CONFIG_MTK_HWIFI_MT7990)))
HWIFI_MT7990_2ADIE_TRIBAND := $(or $(filter y,$(CONFIG_MTK_WIFI7_2ADIE_TRIBAND)),$(CONFIG_PACKAGE_kmod-mt_wifi7-mt7990-be19000))
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE19000)),)
ifneq ($(HWIFI_MT7990_2ADIE_TRIBAND),)
  $(error mt_hwifi rejects custom BE19000 firmware on 2-ADIE triband MT7990 targets; select BE14000 firmware instead)
endif
endif
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)),)
ifneq ($(HWIFI_MT7990_ENABLE),)
ifeq ($(HWIFI_MT7990_2ADIE_TRIBAND),)
  $(error mt_hwifi rejects custom BE14000 firmware on 3-ADIE MT7990 targets; select BE19000 firmware instead)
endif
endif
endif

MTK_HWIFI_C_FLAGS:=$(foreach c, $(PKG_KCONFIG),$(if $(CONFIG_MTK_WIFI7_$c),CONFIG_$(c)=$(CONFIG_MTK_WIFI7_$(c))))
ifeq ($(CONFIG_MTK_WIFI7_SUPPORT_OPENWRT),)
ifneq ($(filter y m,$(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be5040) $(CONFIG_PACKAGE_kmod-mt_wifi7-mt7992-be7200) $(CONFIG_PACKAGE_kmod-mt_wifi7-mt7990-be19000)),)
	MTK_HWIFI_C_FLAGS+=CONFIG_SUPPORT_OPENWRT=y
endif
endif

ifneq ($(or $(filter y,$(CONFIG_MTK_HWIFI_WED_SUPPORT)),$(CONFIG_PACKAGE_kmod-mtk_wed)),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_HIF_WED=m
else
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_HIF_WED=n
endif

ifneq ($(or $(filter y,$(CONFIG_EN_HWIFI_NPU_SUPPORT)),$(CONFIG_PACKAGE_kmod-en_npu)),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_HIF_NPU=m
else
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_HIF_NPU=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mtk_pci),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_HIF_PCI=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-connac_if),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_IF_CONNAC=n
endif

ifeq ($(CONFIG_MTK_HWIFI_MD_COEX_SUPPORT),y)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_MD_COEX_SUPPORT=y
endif

ifeq ($(CONFIG_MTK_HWIFI_SW_AMSDU),y)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_SW_AMSDU=y
endif

ifeq ($(CONFIG_MTK_HWIFI_FW_HDR_SUPPORT),y)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_FW_HDR_SUPPORT=y
endif

ifeq ($(CONFIG_MTK_HWIFI_RX_PROCESS_WORKQUEUE),y)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_RX_PROCESS_WORKQUEUE=y
endif

ifeq ($(CONFIG_MTK_HWIFI_MEM_SHRINK),y)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_MEM_SHRINK=y
else
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_MEM_SHRINK=n
endif

ifneq ($(CONFIG_PACKAGE_kmod-mt_wifi_cmn),)
MT_HWIFI_KCFLAGS += \
	-DMT_WIFI_COMMON_SUPPORT
endif

MT_HWIFI_KCFLAGS += $(if $(CONFIG_MTK_WIFI7_OSAL_SUPPORT), -DMT_WIFI_COMMON_SUPPORT -I$(STAGING_DIR)/usr/include/mt_wifi)

MT_HWIFI_KERNEL_KCFLAGS = $(call iremap,$(BUILD_DIR),$(notdir $(BUILD_DIR))) $(filter-out -fno-plt,$(call qstrip,$(CONFIG_EXTRA_OPTIMIZATION))) $(call qstrip,$(CONFIG_KERNEL_CFLAGS)) $(MT_HWIFI_KCFLAGS)

ifeq ($(CONFIG_PACKAGE_kmod-mt7915_),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7915=n
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7915_DBG=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7916_),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7916=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-bellwether),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_BELLWETHER=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7990),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7990=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7990_dbg),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7990_DBG=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7991),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7991=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7992),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7992=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7992_dbg),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7992_DBG=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt799a),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT799A=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7993),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7993=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt7993_dbg),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT7993_DBG=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-mt799b),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_MT799B=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-blackhawk_a0),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_BLACKHAWK_A0=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-blackhawk_a0_dbg),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_BLACKHAWK_A0_DBG=n
endif

ifeq ($(CONFIG_PACKAGE_kmod-blackhawk_a0_pcie1),)
	MTK_HWIFI_C_FLAGS+=CONFIG_HWIFI_CHIP_BLACKHAWK_A0_PCIE1=n
endif

define Build/Compile
	$(Build/Compile/mt7990)
	$(Build/Compile/mt7992)
	+$(MAKE) $(PKG_JOBS) -C "$(LINUX_DIR)" V=1 \
		$(KERNEL_MAKE_FLAGS) \
		M="$(PKG_BUILD_DIR)/wlan_hwifi" \
		LINUX_DIR="$(KERNEL_BUILD_DIR)" \
		$(MTK_HWIFI_C_FLAGS) \
		KCFLAGS="$(MT_HWIFI_KERNEL_KCFLAGS)" \
		modules
endef

define KernelPackage/mt_hwifi/install
	$(INSTALL_DIR) $(1)/lib/firmware/mediatek
ifeq ($(CONFIG_MTK_HWIFI_MT7915),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7915/rebb/7915_WACPU_RAM_CODE_release.bin $(1)/lib/firmware/mediatek/mt7915_wa.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7915/rebb/WIFI_RAM_CODE_7915_E2.bin $(1)/lib/firmware/mediatek/mt7915_wm.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7915/rebb/mt7915_patch_e2_hdr.bin $(1)/lib/firmware/mediatek/mt7915_rom_patch.bin
endif

ifeq ($(CONFIG_MTK_HWIFI_BELLWETHER),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/bellwether_WACPU_RAM_CODE_release.bin $(1)/lib/firmware/bellwether_WACPU_RAM_CODE_release.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/WIFI_RAM_CODE_bellwether.bin $(1)/lib/firmware/WIFI_RAM_CODE_bellwether.bin
#	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/mtbellwether_patch_e1_hdr.bin $(1)/lib/firmware/mediatek/bellwether_rom_patch.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/wf_rom.bin $(1)/lib/firmware/wf_rom.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/wf_rom_sram.bin $(1)/lib/firmware/wf_rom_sram.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/WIFI_RAM_CODE_bellwether_TESTMODE_MT7976.bin $(1)/lib/firmware/WIFI_RAM_CODE_bellwether_TESTMODE_MT7976.bin
ifeq ($(CONFIG_MTK_WIFI7_ADIE_MT7977),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/WIFI_RAM_CODE_bellwether_MT7977.bin $(1)/lib/firmware/WIFI_RAM_CODE_bellwether.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/wf_rom_7977.bin $(1)/lib/firmware/wf_rom.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/wf_rom_sram_7977.bin $(1)/lib/firmware/wf_rom_sram.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/WIFI_RAM_CODE_bellwether_TESTMODE_MT7977.bin $(1)/lib/firmware/WIFI_RAM_CODE_bellwether_TESTMODE_MT7977.bin
endif
ifeq ($(CONFIG_MTK_WIFI7_DUAL_ADIE_MT7977),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/WIFI_RAM_CODE_bellwether_MT7977D.bin $(1)/lib/firmware/WIFI_RAM_CODE_bellwether.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/wf_rom_7977D.bin $(1)/lib/firmware/wf_rom.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/wf_rom_sram_7977D.bin $(1)/lib/firmware/wf_rom_sram.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/bellwether/rebb/WIFI_RAM_CODE_bellwether_TESTMODE_MT7977D.bin $(1)/lib/firmware/WIFI_RAM_CODE_bellwether_TESTMODE_MT7977.bin
endif
endif

ifeq ($(CONFIG_MTK_HWIFI_MT7993),y)
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE3600)),)
	$(call mt_hwifi_install_fw_dir,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE3600)),$(1)/lib/firmware)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_MT7993_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7993_PATCH_MCU_1_1_hdr.bin,bin/mt7993/rebb/WIFI_MT7993_PATCH_MCU_1_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_RAM_CODE_MT7993_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7993_1_1.bin,bin/mt7993/rebb/WIFI_RAM_CODE_MT7993_1_1.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_RAM_CODE_MT7993_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7993_1_1_TESTMODE.bin,bin/mt7993/rebb/WIFI_RAM_CODE_MT7993_1_1_TESTMODE.bin)
endif
endif
ifneq ($(wildcard $(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_RAM_CODE_idxlog.bin),)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_RAM_CODE_idxlog.bin $(1)/lib/firmware/WIFI_RAM_CODE_idxlog.bin
endif
ifeq ($(CONFIG_MTK_WIFI7_FW_CASAN_SUPPORT),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_MT7993_PATCH_MCU_1_1_hdr_casan.bin $(1)/lib/firmware/WIFI_MT7993_PATCH_MCU_1_1_hdr.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_RAM_CODE_MT7993_1_1_casan.bin $(1)/lib/firmware/WIFI_RAM_CODE_MT7993_1_1.bin
endif
ifeq ($(CONFIG_MTK_WIFI7_FIPS_140_3_SELF_TEST),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/mt7993/rebb/WIFI_RAM_CODE_MT7993_1_1_fips.bin $(1)/lib/firmware/WIFI_RAM_CODE_MT7993_1_1.bin
endif
endif

ifeq ($(CONFIG_MTK_HWIFI_BLACKHAWK_A0),y)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/blackhawk/rebb/WIFI_BLACKHAWK_A0_PATCH_MCU_hdr.bin $(1)/lib/firmware/WIFI_BLACKHAWK_A0_PATCH_MCU_hdr.bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bin/blackhawk/rebb/WIFI_RAM_CODE_BLACKHAWK_A0.bin $(1)/lib/firmware/WIFI_RAM_CODE_BLACKHAWK_A0.bin
endif

endef

define KernelPackage/mt7990/install
	$(INSTALL_DIR) $(1)/lib/firmware
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE19000)),)
	$(call mt_hwifi_install_fw_dir,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE19000)),$(1)/lib/firmware)
else ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)),)
	$(call mt_hwifi_install_fw_dir,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)),$(1)/lib/firmware)
	$(call mt_hwifi_install_fw,$(CURDIR)/files/$(patsubst BE14000-%,BE19000-%,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)))/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,files/$(patsubst BE14000-%,BE19000-%,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE14000)))/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
else
ifeq ($(CONFIG_MTK_WIFI7_CCN34_SPLIT_MAC_SUPPORT),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/ccn34/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,bin/mt7990/rebb/ccn34/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/ccn34/WIFI_RAM_CODE_MT7990_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1.bin,bin/mt7990/rebb/ccn34/WIFI_RAM_CODE_MT7990_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/ccn34/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,bin/mt7990/rebb/ccn34/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin)
endif
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
else
ifneq ($(HWIFI_MT7990_2ADIE_TRIBAND),)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/2adie_triband/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,bin/mt7990/rebb/2adie_triband/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/2adie_triband/WIFI_RAM_CODE_MT7990_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1.bin,bin/mt7990/rebb/2adie_triband/WIFI_RAM_CODE_MT7990_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/2adie_triband/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,bin/mt7990/rebb/2adie_triband/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/2adie_triband/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,bin/mt7990/rebb/2adie_triband/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin)
endif
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
else ifeq ($(CONFIG_MTK_WIFI7_ADIE_TYPE),"MT7977")
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7977/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,bin/mt7990/rebb/uni_e2p_7977/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7977/WIFI_RAM_CODE_MT7990_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1.bin,bin/mt7990/rebb/uni_e2p_7977/WIFI_RAM_CODE_MT7990_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7977/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,bin/mt7990/rebb/uni_e2p_7977/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7977/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,bin/mt7990/rebb/uni_e2p_7977/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin)
endif
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
else ifeq ($(CONFIG_MTK_WIFI7_ADIE_TYPE),"MT7979")
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/pre8_7979/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,bin/mt7990/rebb/pre8_7979/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/pre8_7979/WIFI_RAM_CODE_MT7990_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1.bin,bin/mt7990/rebb/pre8_7979/WIFI_RAM_CODE_MT7990_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/pre8_7979/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,bin/mt7990/rebb/pre8_7979/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/pre8_7979/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,bin/mt7990/rebb/pre8_7979/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin)
endif
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
else ifeq ($(CONFIG_MTK_WIFI7_ADIE_TYPE),"MT7777")
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7777/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,bin/mt7990/rebb/uni_e2p_7777/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7777/WIFI_RAM_CODE_MT7990_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1.bin,bin/mt7990/rebb/uni_e2p_7777/WIFI_RAM_CODE_MT7990_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7777/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,bin/mt7990/rebb/uni_e2p_7777/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/uni_e2p_7777/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,bin/mt7990/rebb/uni_e2p_7777/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin)
endif
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1.bin,bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin,bin/mt7990/rebb/WIFI_MT7990_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin,bin/mt7990/rebb/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.bin)
endif
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7990_PHY_RAM_CODE_1_1.bin,bin/mt7990/rebb/WIFI_MT7990_PHY_RAM_CODE_1_1.bin)
endif
endif
endif
endef

define KernelPackage/mt7992/install
	$(INSTALL_DIR) $(1)/lib/firmware
ifeq ($(HWIFI_MT7992_SKU),BE5040)
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE5040)),)
	$(call mt_hwifi_install_fw_dir,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE5040)),$(1)/lib/firmware)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_2_1.bin,$(1)/lib/firmware/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_2_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_2_1.bin,$(1)/lib/firmware/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_2_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_2_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_2_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1_TESTMODE.bin)
endif
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_2_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_2_1.bin)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1.bin)
endif
ifeq ($(CONFIG_MTK_WIFI7_FW_CASAN_SUPPORT),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1_casan.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_2_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_2_1_casan.bin,$(1)/lib/firmware/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_2_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_2_1_casan.bin,$(1)/lib/firmware/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_2_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_2_1_hdr_casan.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_2_1_hdr_casan.bin)
endif
endif

else ifeq ($(HWIFI_MT7992_SKU),BE6500)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_3_1.bin,$(1)/lib/firmware/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_3_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_3_1.bin,$(1)/lib/firmware/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_3_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_3_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_3_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1_TESTMODE.bin)
endif
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_3_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_3_1.bin)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1.bin)
endif
ifeq ($(CONFIG_MTK_WIFI7_FW_CASAN_SUPPORT),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1_casan.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_3_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_3_1_casan.bin,$(1)/lib/firmware/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_3_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_3_1_casan.bin,$(1)/lib/firmware/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_3_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_3_1_hdr_casan.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_3_1_hdr_casan.bin)
endif

else ifeq ($(HWIFI_MT7992_SKU),BE3600SDB)
ifeq ($(CONFIG_MTK_WIFI7_CCN34_SPLIT_MAC_SUPPORT),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_4_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_4_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_4_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_4_1.bin,bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_4_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_5_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_5_1.bin,bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_5_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_6_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_6_1.bin,bin/mt7992/rebb/ccn34/WIFI_RAM_CODE_MT7992_6_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin,bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin,bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin,bin/mt7992/rebb/ccn34/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_4_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_5_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_5_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_5_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_6_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_6_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_6_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_4_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_5_1_hdr.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_6_1_hdr.bin)
endif
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1_TESTMODE.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_4_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_4_1_TESTMODE.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_5_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_5_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_5_1_TESTMODE.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_6_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_6_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_6_1_TESTMODE.bin)
endif

else
ifneq ($(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE7200)),)
	$(call mt_hwifi_install_fw_dir,$(call qstrip,$(CONFIG_MTK_HWIFI_FW_PATH_BE7200)),$(1)/lib/firmware)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,$(1)/lib/firmware/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_1_1.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin)
ifeq ($(CONFIG_MTK_HWIFI_TESTMODE_FW),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.bin)
endif
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_idx_1_1.bin)
else
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1.bin)
endif
ifeq ($(CONFIG_MTK_WIFI7_FW_CASAN_SUPPORT),y)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1_casan.bin,$(1)/lib/firmware/WIFI_RAM_CODE_MT7992_1_1.bin,bin/mt7992/rebb/WIFI_RAM_CODE_MT7992_1_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_1_1_casan.bin,$(1)/lib/firmware/WIFI_MT7992_WACPU_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_WACPU_RAM_CODE_1_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_1_1_casan.bin,$(1)/lib/firmware/WIFI_MT7992_PHY_RAM_CODE_1_1.bin,bin/mt7992/rebb/WIFI_MT7992_PHY_RAM_CODE_1_1_casan.bin)
	$(call mt_hwifi_install_fw,$(PKG_BUILD_DIR)/bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_1_1_hdr_casan.bin,$(1)/lib/firmware/WIFI_MT7992_PATCH_MCU_1_1_hdr.bin,bin/mt7992/rebb/WIFI_MT7992_PATCH_MCU_1_1_hdr_casan.bin)
endif
endif
endif
endef

define Build/Compile/mt7992
#Copy Kite FW header for differnet SKUs
ifneq ($(HWIFI_MT7992_ENABLE),)
ifneq ($(filter $(HWIFI_MT7992_SKU),BE7200 AX6000),)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr.h
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_1_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
else
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
endif
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_TESTMODE_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1.h
endif

ifeq ($(HWIFI_MT7992_SKU),BE5040)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_2_1_hdr_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr.h
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_2_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
else
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_2_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
endif
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_2_1_TESTMODE_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_2_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1.h
endif

ifeq ($(HWIFI_MT7992_SKU),BE6500)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_3_1_hdr_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr.h
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_3_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
else
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_3_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
endif
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_3_1_TESTMODE_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_3_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1.h
endif

ifeq ($(HWIFI_MT7992_SKU),BE3600SDB)
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_4_1_TESTMODE_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_5_1_TESTMODE_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_6_1_TESTMODE_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_TESTMODE_sdb.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_TESTMODE.h
ifeq ($(CONFIG_MTK_WIFI7_CCN34_SPLIT_MAC_SUPPORT),y)
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_4_1_hdr_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_5_1_hdr_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_6_1_hdr_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr_sdb_ccn34.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr.h
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_4_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_5_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_6_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1_sdb_ccn34.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1.h
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_4_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_5_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_6_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_1_1_sdb_ccn34.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
else
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_4_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_5_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_6_1_ccn34.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_sdb_ccn34.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
endif
else
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_4_1_hdr_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_5_1_hdr_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_6_1_hdr_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr_sdb.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_PATCH_MCU_1_1_hdr.h
ifneq ($(HWIFI_MT7992_IDX_LOG),)
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_4_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_5_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_6_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_idx_1_1_sdb.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
else
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_4_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_5_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_6_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1_sdb.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7992_1_1.h
endif
endif
	cat $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_4_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_5_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_6_1_.h \
		$(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1_sdb.h > $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7992_WACPU_RAM_CODE_1_1.h
endif
endif
endef

define Build/Compile/mt7990
#Copy Eagle FW header for differnet SKUs
ifneq ($(HWIFI_MT7990_ENABLE),)
ifneq ($(HWIFI_MT7990_2ADIE_TRIBAND),)
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_PATCH_MCU_1_1_hdr_2adie.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_PATCH_MCU_1_1_hdr.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_WACPU_RAM_CODE_1_1_2adie.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_WACPU_RAM_CODE_1_1.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1_2adie.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1_TESTMODE_2adie.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.h
else
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_PATCH_MCU_1_1_hdr_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_PATCH_MCU_1_1_hdr.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_WACPU_RAM_CODE_1_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_MT7990_WACPU_RAM_CODE_1_1.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1.h
	cp -rf $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1_TESTMODE_.h $(PKG_BUILD_DIR)/mt_wifi/include/hw_ctrl/mcu_hdr/WIFI_RAM_CODE_MT7990_1_1_TESTMODE.h
endif
endif
endef

$(eval $(call KernelPackage,mt_hwifi))
$(eval $(call KernelPackage,mtk_pci))
$(eval $(call KernelPackage,mtk_wed))
$(eval $(call KernelPackage,en_npu))
$(eval $(call KernelPackage,connac_if))
$(eval $(call KernelPackage,mt7915_))
$(eval $(call KernelPackage,mt7916_))
$(eval $(call KernelPackage,bellwether))
$(eval $(call KernelPackage,mt7990))
$(eval $(call KernelPackage,mt7990_dbg))
$(eval $(call KernelPackage,mt7991))
$(eval $(call KernelPackage,mt7992))
$(eval $(call KernelPackage,mt7992_dbg))
$(eval $(call KernelPackage,mt799a))
$(eval $(call KernelPackage,mt7993))
$(eval $(call KernelPackage,mt7993_dbg))
$(eval $(call KernelPackage,mt799b))
$(eval $(call KernelPackage,blackhawk_a0))
$(eval $(call KernelPackage,blackhawk_a0_dbg))
$(eval $(call KernelPackage,blackhawk_a0_pcie1))
