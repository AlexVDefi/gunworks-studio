local ReloadAnim = require("WeaponSystems/Utils/ReloadAnim")

local MUSKET_LOAD = 26.3333
local PAPER_AND_BALL = { "Gunsmithing.PaperCartridge", "Gunsmithing.MusketBall" }
local PAPER_AND_BULLET = { "Gunsmithing.PaperCartridge", "Gunsmithing.MusketBullet" }

local M1770_FLINT = {
    partType = "GunsmithingFlint",
    loaded = "Gunsmithing.Musket1770_FlintCooked",
    unloaded = "Gunsmithing.Musket1770_FlintUncooked",
}
local M1855_FLINT = {
    partType = "GunsmithingFlint",
    loaded = "Gunsmithing.Musket1855_FlintCooked",
    unloaded = "Gunsmithing.Musket1855_FlintUncooked",
}

local function muzzleloaderProfile(flint, animId, props)
    return {
        animId = animId or "Musket1770",
        archetype = "boltactionnomag",
        durations = {
            load = MUSKET_LOAD,
        },
        partState = {
            ammoParts = { flint },
            ensure = { "Gunsmithing.Musket1770_RamRod" },
            props = props or PAPER_AND_BALL,
        },
    }
end

local TRAPDOOR_PROFILE = {
    animId = "Trapdoor",
    archetype = "boltactionnomag",
    durations = {
        load = 6.0,
    },
    partState = {
        ensure = {
            "Gunsmithing.1875Gun_TrapDoorClosed",
        },
        ammoParts = {
            {
                partType = "GunsmithingHammer",
                loaded = "Gunsmithing.1875Gun_HammerCooked",
                unloaded = "Gunsmithing.1875Gun_HammerUncooked",
            },
        },
        props = {
            "Gunsmithing.HandmadeCartridge",
        },
    },
}

local FLINTLOCK_SHOTGUN_PROFILE = {
    animId = "FlintlockShotgun",
    archetype = "doublebarrel",
    autoRack = false,
    durations = {
        load = 24.3333,
    },
    partState = {
        ensure = { "Gunsmithing.FlintlockShotgun_RamRod" },
        props = {
            "Gunsmithing.PaperCartridge",
            "Gunsmithing.MusketBall",
        },
    },
}

local function registerReloadAnimations()
    ReloadAnim.RegisterMultipleWeapons({
        ["Gunsmithing.Musket1770"]            = muzzleloaderProfile(M1770_FLINT),
        ["Gunsmithing.Musket1770_Crafted"]    = muzzleloaderProfile(M1770_FLINT),
        ["Gunsmithing.KentuckyRifle"]         = muzzleloaderProfile(M1770_FLINT),
        ["Gunsmithing.KentuckyRifle_Crafted"] = muzzleloaderProfile(M1770_FLINT),
        ["Gunsmithing.Musket1855"]            = muzzleloaderProfile(M1855_FLINT, "Musket1855", PAPER_AND_BULLET),
        ["Gunsmithing.Musket1855_Crafted"]    = muzzleloaderProfile(M1855_FLINT, "Musket1855", PAPER_AND_BULLET),
        ["Gunsmithing.1875Gun"]               = TRAPDOOR_PROFILE,
        ["Gunsmithing.DoubleBarrelFlintlockShotgun"] = FLINTLOCK_SHOTGUN_PROFILE,
    })
end

Events.OnGameBoot.Add(registerReloadAnimations)
