-- Count all entities, including unrelated modded ones. Only retain ground rails.
local ground = {
  ["straight-rail"] = true, ["half-diagonal-rail"] = true,
  ["curved-rail-a"] = true, ["curved-rail-b"] = true
}
script.on_init(function()
  local rows, index = {}, 0
  for name, prototype in pairs(prototypes.entity) do
    index = index + 1
    if ground[prototype.type] then
      rows[#rows + 1] = {name = name, type = prototype.type, prototypeId1 = index}
    end
  end
  log("Rail IDs " .. helpers.table_to_json(rows))
end)
