# MD32 FW 25062302 synced from mtk-openwrt-feeds (41b43ea7493)
Package/airoha-en8811h-firmware = $(call Package/firmware-default,Airoha EN8811H 2.5G Ethernet PHY firmware,,LICENSE.airoha)
define Package/airoha-en8811h-firmware/install
	$(INSTALL_DIR) $(1)/lib/firmware/airoha
	$(CP) \
		./files/airoha/EthMD32.dm.bin \
		./files/airoha/EthMD32.DSP.bin \
		$(1)/lib/firmware/airoha
ifneq ($(filter y,$(CONFIG_TARGET_mediatek_filogic) $(CONFIG_TARGET_mediatek_filogic_mtwifi) $(CONFIG_TARGET_mediatek_filogic_hwifi) $(CONFIG_TARGET_mediatek_filogic_hwifi_a73) $(CONFIG_TARGET_mediatek_filogic_a73)),)
	$(INSTALL_DIR) $(STAGING_DIR_IMAGE)
	cat \
		./files/airoha/EthMD32.dm.bin \
		./files/airoha/EthMD32.DSP.bin \
		> $(STAGING_DIR_IMAGE)/EthMD32.bin
endif
endef

$(eval $(call BuildPackage,airoha-en8811h-firmware))
