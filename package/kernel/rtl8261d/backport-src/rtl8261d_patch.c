// SPDX-License-Identifier: GPL-2.0-only
/*
 * Embedded 5-table DSP patch RAM loader and failure unwind for RTL8261C/CE/D
 */
#include "rtl8261d.h"
#include "rtl8261x_patchs.h"

struct rtl8261x_reg_pair {
	u16 addr;
	u16 val;
};

static int rtl8261x_write_ext(struct phy_device *phydev, u16 addr, u16 val)
{
	int ret;

	ret = phy_write_mmd(phydev, MDIO_MMD_VEND2, RTL8261X_EXT_ADDR_REG, addr);
	if (ret < 0)
		return ret;

	return phy_write_mmd(phydev, MDIO_MMD_VEND2, RTL8261X_EXT_DATA_REG, val);
}

static int rtl8261x_read_ext(struct phy_device *phydev, u16 addr)
{
	int ret;

	ret = phy_write_mmd(phydev, MDIO_MMD_VEND2, RTL8261X_EXT_ADDR_REG, addr);
	if (ret < 0)
		return ret;

	return phy_read_mmd(phydev, MDIO_MMD_VEND2, RTL8261X_EXT_DATA_REG);
}

static int rtl8261x_apply_patch_table(struct phy_device *phydev,
				      const struct patch_16_16_16 *tbl,
				      size_t count)
{
	size_t i;
	int ret;

	for (i = 0; i < count; i++) {
		ret = phy_write_mmd(phydev, tbl[i].devad, tbl[i].reg, tbl[i].val);
		if (ret < 0)
			return ret;
	}

	return 0;
}

void rtl8261x_unwind_patch_mode(struct phy_device *phydev,
				bool patch_lock_set,
				bool patch_mode_entered,
				bool patch_ram_dirty)
{
	int uret;

	if (patch_lock_set) {
		uret = phy_clear_bits_mmd(phydev, MDIO_MMD_VEND2,
					  RTL8261X_VND2_PATCH_CTRL, 0x0001);
		if (uret < 0)
			return;

		uret = rtl8261x_write_ext(phydev, RTL8261X_PATCH_SETUP_ADDR, 0x0000);
		if (uret < 0)
			return;
	}

	if (patch_mode_entered) {
		uret = phy_clear_bits_mmd(phydev, MDIO_MMD_VEND2,
					  RTL8261X_VND2_PATCH_MODE_CTRL, 0x0090);
		if (uret < 0)
			return;
	}

	if (patch_ram_dirty)
		(void)phy_write_mmd(phydev, MDIO_MMD_VEND2,
				    RTL8261X_OCP_BASE_MII, 0x9200);
}

int rtl8261x_load_embedded_patch(struct phy_device *phydev)
{
	static const struct rtl8261x_reg_pair tail_pairs[] = {
		{ 0x8173, 0x8620 },
		{ 0x8175, 0x8671 },
		{ 0x8370, 0x8671 },
		{ 0x8372, 0x86C8 },
		{ 0x8401, 0x86C8 },
		{ 0x8403, 0x86DA },
		{ 0x0000, 0x0000 },
	};
	bool patch_mode_entered = false;
	bool patch_lock_set = false;
	bool patch_ram_dirty = false;
	int val = 0, ret;
	u32 phy_id;
	size_t i;

	ret = phy_read_mmd_poll_timeout(phydev, MDIO_MMD_VEND2,
					RTL8261X_PHY_STATE_REG, val,
					(val & 0x0003) == 0x0003,
					1000, 100000, false);
	if (ret < 0)
		return ret;

	ret = phy_read_mmd(phydev, MDIO_MMD_PMAPMD, MDIO_DEVID1);
	if (ret < 0)
		return ret;
	phy_id = (u32)ret << 16;

	ret = phy_read_mmd(phydev, MDIO_MMD_PMAPMD, MDIO_DEVID2);
	if (ret < 0)
		return ret;
	phy_id |= (u32)ret;

	if (phy_id != RTL_8261C_CG && phy_id != RTL_8261CE_CG) {
		phydev_err(phydev, "Unexpected C45 PHY ID 0x%08x, skipping embedded patch\n",
			   phy_id);
		return -ENODEV;
	}

	ret = rtl8261x_read_ext(phydev, RTL8261X_PATCH_MARK_ADDR);
	if (ret < 0)
		return ret;
	if (ret == RTL8261X_PATCH_MARK_VAL) {
		phydev_info(phydev, "RTL8261x DSP patch RAM already patched (0x%04x), skipping\n",
			    ret);
		return 0;
	}

	/* Pre-patch reset matching vendor initialization sequence */
	ret = phy_write_mmd(phydev, MDIO_MMD_VEND2, RTL8261X_OCP_BASE_MII, 0x9200);
	if (ret < 0)
		return ret;
	usleep_range(1000, 2000);

	ret = phy_read_mmd_poll_timeout(phydev, MDIO_MMD_VEND2,
					RTL8261X_OCP_BASE_MII, val,
					!(val & BMCR_RESET),
					1000, 100000, false);
	if (ret < 0)
		return ret;

	ret = phy_read_mmd_poll_timeout(phydev, MDIO_MMD_VEND2,
					RTL8261X_PHY_STATE_REG, val,
					(val & 0x0003) == 0x0003,
					1000, 100000, false);
	if (ret < 0)
		return ret;

	/* Dummy read indirect sub-ID per vendor sequence */
	ret = rtl8261x_read_ext(phydev, RTL_8261X_SUB_PHY_ID_ADDR);
	if (ret < 0)
		return ret;

	phydev_info(phydev, "Loading embedded 5-table RTL8261x DSP patch RAM\n");

	ret = phy_set_bits_mmd(phydev, MDIO_MMD_VEND2,
			       RTL8261X_VND2_PATCH_MODE_CTRL, 0x0010);
	if (ret < 0)
		return ret;
	patch_mode_entered = true;

	ret = phy_read_mmd_poll_timeout(phydev, MDIO_MMD_VEND2,
					RTL8261X_VND2_PATCH_MODE_STAT, val,
					(val & 0x0040) == 0x0040,
					1000, 100000, false);
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_write_ext(phydev, RTL8261X_PATCH_SETUP_ADDR,
				 RTL8261X_PATCH_SETUP_VAL);
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_write_ext(phydev, RTL8261X_VND2_PATCH_CTRL, 0x0001);
	if (ret < 0)
		goto err_unwind;
	patch_lock_set = true;

	ret = phy_write_mmd(phydev, MDIO_MMD_VEND2,
			    RTL8261X_VND2_PATCH_MODE_CTRL, 0x0090);
	if (ret < 0)
		goto err_unwind;

	patch_ram_dirty = true;
	ret = rtl8261x_apply_patch_table(phydev, patch80, ARRAY_SIZE(patch80));
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_apply_patch_table(phydev, patch85, ARRAY_SIZE(patch85));
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_apply_patch_table(phydev, patch250, ARRAY_SIZE(patch250));
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_apply_patch_table(phydev, patch626, ARRAY_SIZE(patch626));
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_write_ext(phydev, 0xB87C, 0x8FED);
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_write_ext(phydev, 0xB87E, 0x4EFF);
	if (ret < 0)
		goto err_unwind;

	ret = phy_clear_bits_mmd(phydev, MDIO_MMD_VEND2,
				 RTL8261X_VND2_PATCH_MODE_CTRL, 0x0080);
	if (ret < 0)
		goto err_unwind;

	ret = rtl8261x_apply_patch_table(phydev, patch819, ARRAY_SIZE(patch819));
	if (ret < 0)
		goto err_unwind;

	for (i = 0; i < ARRAY_SIZE(tail_pairs); i++) {
		ret = rtl8261x_write_ext(phydev, tail_pairs[i].addr,
					 tail_pairs[i].val);
		if (ret < 0)
			goto err_unwind;
	}

	ret = phy_clear_bits_mmd(phydev, MDIO_MMD_VEND2,
				 RTL8261X_VND2_PATCH_CTRL, 0x0001);
	if (ret < 0)
		goto err_unwind;
	patch_lock_set = false;

	ret = rtl8261x_write_ext(phydev, RTL8261X_PATCH_SETUP_ADDR, 0x0000);
	if (ret < 0)
		goto err_unwind;

	ret = phy_clear_bits_mmd(phydev, MDIO_MMD_VEND2,
				 RTL8261X_VND2_PATCH_MODE_CTRL, 0x0010);
	if (ret < 0)
		goto err_unwind;

	ret = phy_read_mmd_poll_timeout(phydev, MDIO_MMD_VEND2,
					RTL8261X_VND2_PATCH_MODE_STAT, val,
					!(val & 0x0040),
					1000, 100000, false);
	if (ret < 0)
		goto err_unwind;
	patch_mode_entered = false;

	ret = rtl8261x_write_ext(phydev, RTL8261X_PATCH_MARK_ADDR,
				 RTL8261X_PATCH_MARK_VAL);
	if (ret < 0)
		return ret;

	/* Post-patch reset matching vendor initialization sequence */
	ret = phy_write_mmd(phydev, MDIO_MMD_VEND2, RTL8261X_OCP_BASE_MII, 0x9200);
	if (ret < 0)
		return ret;
	usleep_range(1000, 2000);

	ret = phy_read_mmd_poll_timeout(phydev, MDIO_MMD_VEND2,
					RTL8261X_OCP_BASE_MII, val,
					!(val & BMCR_RESET),
					1000, 100000, false);
	if (ret < 0)
		return ret;

	phydev_info(phydev, "RTL8261x embedded 5-table DSP patch RAM loaded\n");
	return 0;

err_unwind:
	rtl8261x_unwind_patch_mode(phydev, patch_lock_set,
				   patch_mode_entered, patch_ram_dirty);
	return ret;
}
