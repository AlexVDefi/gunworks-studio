if isServer() then
    return
end

local Condition = require("Gunsmithing/GunsmithingCondition")

local function onWeaponSwing(character, weapon)
    if not Condition.isGunsmithingFirearm(weapon) then
        return
    end
    if weapon:getCurrentAmmoCount() <= 0 or weapon:getCondition() <= 0 then
        return
    end
    if Condition.getBarrel(weapon) <= 0 then
        return
    end

    local chance = weapon:getConditionLowerChance() + character:getPerkLevel(Perks.Maintenance)
    if chance < 1 then
        chance = 1
    end
    if ZombRand(chance) == 0 then
        Condition.setBarrel(weapon, Condition.getBarrel(weapon) - 1)
    end
end

Events.OnWeaponSwing.Add(onWeaponSwing)
