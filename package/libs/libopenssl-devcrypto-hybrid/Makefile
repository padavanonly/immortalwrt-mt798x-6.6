include $(TOPDIR)/rules.mk

PKG_NAME:=libopenssl-devcrypto-hybrid
PKG_VERSION:=1.0.0
PKG_RELEASE:=5

PKG_LICENSE:=Apache-2.0
PKG_BUILD_DEPENDS:=openssl cryptodev-linux
PKG_CONFIG_DEPENDS:=CONFIG_OPENSSL_KTLS_DEFAULT_ON

include $(INCLUDE_DIR)/package.mk
include $(INCLUDE_DIR)/openssl-module.mk

define Package/libopenssl-devcrypto-hybrid
  SECTION:=libs
  CATEGORY:=Libraries
  SUBMENU:=SSL
  TITLE:=/dev/crypto hybrid engine (8K dynamic threshold + pthread_atfork)
  DEFAULT:=n
  DEPENDS:=libopenssl +libopenssl-conf +kmod-cryptodev @OPENSSL_ENGINE @!OPENSSL_ENGINE_BUILTIN
  CONFLICTS:=libopenssl-devcrypto
endef

define Package/libopenssl-devcrypto-hybrid/description
  Standalone OpenSSL 3.x /dev/crypto engine with dynamic per-call payload
  thresholding (ARM64 CE below threshold, EIP-197 HW at or above threshold),
  pthread_atfork session safety, and optional KTLS system_default config.
endef

define Package/libopenssl-devcrypto-hybrid/config
	source "$(SOURCE)/Config.in"
endef

define Package/libopenssl-devcrypto-hybrid/conffiles
/etc/ssl/modules.cnf.d/devcrypto.cnf
$(if $(CONFIG_OPENSSL_KTLS_DEFAULT_ON),/etc/ssl/modules.cnf.d/ktls.cnf)
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	$(CP) ./src/* $(PKG_BUILD_DIR)/
endef

define Build/Configure
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_CPPFLAGS) -fPIC -shared \
		-Wall -Werror -DOPENSSL_SUPPRESS_DEPRECATED \
		-o $(PKG_BUILD_DIR)/devcrypto.so \
		$(PKG_BUILD_DIR)/e_devcrypto_hybrid.c \
		$(TARGET_LDFLAGS) -lcrypto -lpthread
endef

define Package/libopenssl-devcrypto-hybrid/install
	$(INSTALL_DIR) $(1)/usr/lib/$(ENGINES_DIR)
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/devcrypto.so $(1)/usr/lib/$(ENGINES_DIR)/devcrypto.so
	$(INSTALL_DIR) $(1)/etc/ssl/modules.cnf.d
	$(INSTALL_DATA) ./files/devcrypto.cnf $(1)/etc/ssl/modules.cnf.d/devcrypto.cnf
ifeq ($(CONFIG_OPENSSL_KTLS_DEFAULT_ON),y)
	$(INSTALL_DATA) ./files/ktls.cnf $(1)/etc/ssl/modules.cnf.d/ktls.cnf
endif
endef

define Package/libopenssl-devcrypto-hybrid/postinst
#!/bin/sh
OPENSSL_UCI="$${IPKG_INSTROOT}/etc/config/openssl"

[ -z "$${IPKG_INSTROOT}" ] \
	&& uci -q get openssl.devcrypto >/dev/null \
	&& exit 0

cat << EOF >> "$${OPENSSL_UCI}"

config engine 'devcrypto'
	option enabled '1'
EOF

[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/openssl reload
exit 0
endef

define Package/libopenssl-devcrypto-hybrid/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
uci -q delete openssl.devcrypto && uci commit openssl
/etc/init.d/openssl reload
exit 0
endef

$(eval $(call BuildPackage,libopenssl-devcrypto-hybrid))
