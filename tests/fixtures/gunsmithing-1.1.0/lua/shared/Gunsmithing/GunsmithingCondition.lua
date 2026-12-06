local Condition = {}

function Condition.isGunsmithingFirearm(item)
    return item ~= nil
        and instanceof(item, "HandWeapon")
        and item:isRanged()
        and item:getModule() == "Gunsmithing"
end

function Condition.getBarrel(gun)
    if gun:hasHeadCondition() then
        return gun:getHeadCondition()
    end
    return gun:getCondition()
end

function Condition.getBarrelMax(gun)
    if gun:hasHeadCondition() then
        return gun:getHeadConditionMax()
    end
    return gun:getConditionMax()
end

function Condition.setBarrel(gun, value)
    local max = Condition.getBarrelMax(gun)
    if value < 0 then
        value = 0
    end
    if value > max then
        value = max
    end

    if gun:hasHeadCondition() then
        gun:setHeadCondition(value)
    else
        gun:setCondition(value)
    end
    gun:syncItemFields()
end

function Condition.isBarrelFouled(gun)
    return Condition.getBarrel(gun) < Condition.getBarrelMax(gun)
end

return Condition
