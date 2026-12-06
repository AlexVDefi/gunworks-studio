if isServer() then
    return
end

local GUN = "Gunsmithing.DoubleBarrelFlintlockShotgun"

local LOCKS = {
    {
        partType = "GunsmithingDoubleBarrelFlintlockShotgun_Right",
        cooked = "Gunsmithing.DoubleBarrelFlintlockShotgun_RightCooked",
        uncooked = "Gunsmithing.DoubleBarrelFlintlockShotgun_RightUncooked",
    },
    {
        partType = "GunsmithingDoubleBarrelFlintlockShotgun_Left",
        cooked = "Gunsmithing.DoubleBarrelFlintlockShotgun_LeftCooked",
        uncooked = "Gunsmithing.DoubleBarrelFlintlockShotgun_LeftUncooked",
    },
}

local function applyLock(player, gun, lock, want)
    local cur = gun:getWeaponPart(lock.partType)
    if cur and cur:getFullType() == want then
        return false
    end
    if cur then
        gun:detachWeaponPart(player, cur, false)
    end
    local part = instanceItem(want)
    if part and instanceof(part, "WeaponPart") then
        gun:attachWeaponPart(player, part, false)
    end
    return true
end

local function reconcileDoubleBarrelLocks(player)
    if not player then
        return
    end

    local gun = player:getPrimaryHandItem()
    if not instanceof(gun, "HandWeapon") or gun:getFullType() ~= GUN then
        return
    end

    if player:getVariableString("PerformingAction") == "Reload" then
        return
    end

    local cocked = gun:getCurrentAmmoCount() > 0
    local changed = false
    for i = 1, #LOCKS do
        local lock = LOCKS[i]
        local want = cocked and lock.cooked or lock.uncooked
        if applyLock(player, gun, lock, want) then
            changed = true
        end
    end

    if changed then
        player:resetEquippedHandsModels()
    end
end

local PartReconcile = require("WeaponSystems/Utils/PartReconcile")
PartReconcile.register("gunsmithing-doublebarrel-locks", 20, reconcileDoubleBarrelLocks, {
    "GunsmithingDoubleBarrelFlintlockShotgun_Right",
    "GunsmithingDoubleBarrelFlintlockShotgun_Left",
})
