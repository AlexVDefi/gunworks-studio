local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")
local Ammo = require("WeaponSystems/Utils/Ammo")

local CAP = { "Gunsmithing.CapsPackage" }
local PAPER_CAP = { "Gunsmithing.PaperCartridge", "Gunsmithing.CapsPackage" }

local RIFLED_FAMILY = "gunsmithing_rifled"

local function registerAmmoConfig()
    ReloadAnim.RegisterConsumes("Gunsmithing.Musket1855", CAP)
    ReloadAnim.RegisterConsumes("Gunsmithing.Musket1855_Crafted", CAP)

    ReloadAnim.RegisterConsumes("Gunsmithing.RemingtonArmy_Percussion", PAPER_CAP)
    ReloadAnim.RegisterConsumes("Gunsmithing.ColtWalker_Percussion", PAPER_CAP)

    Ammo.RegisterAmmoFamily(RIFLED_FAMILY, {
        { type = "Gunsmithing.PaperCartridge_Bullet" },
        { type = "Gunsmithing.PaperCartridge_Ball" },
    })
    Ammo.RegisterItemWithFamily(RIFLED_FAMILY, {
        "Gunsmithing.KentuckyRifle",
        "Gunsmithing.KentuckyRifle_Crafted",
        "Gunsmithing.Musket1855",
        "Gunsmithing.Musket1855_Crafted",
    })
end

Events.OnGameBoot.Add(registerAmmoConfig)
