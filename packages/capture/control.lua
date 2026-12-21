local scene = require("scene")
local drive = require("drive")
local name = "reference"
local c, box = scene.center, scene.area
local rail_types = {}
for _, t in ipairs({"straight-rail", "half-diagonal-rail", "curved-rail-a", "curved-rail-b",
  "legacy-straight-rail", "legacy-curved-rail", "rail-ramp"}) do
  rail_types[t] = true
  rail_types["elevated-" .. t] = true
end

local function write(file, object)
  helpers.write_file(file, helpers.table_to_json(object), false)
end

local function setup()
  local s = game.create_surface(name, {default_enable_all_autoplace_controls = false})
  s.always_day = true
  s.freeze_daytime = true
  s.daytime = 0
  s.request_to_generate_chunks(c, math.ceil(math.max(scene.width, scene.height) / (64 * scene.pixelsPerTile)) + 1)
  s.force_generate_chunk_requests()
  local area = {{box[1][1] - 8, box[1][2] - 8}, {box[2][1] + 8, box[2][2] + 8}}
  s.destroy_decoratives{area = area}
  for _, e in pairs(s.find_entities_filtered{area = area}) do
    if e.valid then e.destroy() end
  end
  local tiles = {}
  for x = math.floor(area[1][1]), math.ceil(area[2][1]) do
    for y = math.floor(area[1][2]), math.ceil(area[2][2]) do
      tiles[#tiles + 1] = {name = scene.background, position = {x, y}}
    end
  end
  s.set_tiles(tiles, true, true, true)
  storage.placed = {}
  storage.placement_tick = {}
  local ids, index, startup = {}, 0, {}
  for key, prototype in pairs(prototypes.entity) do
    index = index + 1
    if rail_types[prototype.type] then ids[key] = index end
  end
  for key, setting in pairs(settings.startup) do startup[key] = setting.value end
  write("runtime.json", {mods = script.active_mods, features = script.feature_flags,
    startup = startup, railIds = ids, surface = s.name, background = scene.background, daytime = s.daytime})
end

local function identify(e)
  return {unit = e.unit_number, type = e.type, name = e.name, x = e.position.x, y = e.position.y, direction = e.direction}
end

local function state(values, id)
  for key, value in pairs(values) do
    if value == id then return key end
  end
  error("Unknown signal state")
end

local function observe(e, index)
  local row = identify(e)
  row.index = index
  row.placementTick = storage.placement_tick[index]
  if e.type == "rail-signal" or e.type == "rail-chain-signal" then
    row.layer = e.rail_layer
    row.signal = state(defines.signal_state, e.signal_state)
    if e.type == "rail-chain-signal" then
      row.chain = state(defines.chain_signal_state, e.chain_signal_state)
    end
    row.connections = {}
    for i, rail in ipairs(e.get_connected_rails()) do row.connections[i] = identify(rail) end
  elseif rail_types[e.type] then
    for _, side in ipairs({"front", "back"}) do
      local direction = defines.rail_direction[side]
      local ending = e.get_rail_end(direction).location
      local links = {}
      for _, turn in ipairs({"left", "straight", "right"}) do
        local other = e.get_connected_rail{rail_direction = direction,
          rail_connection_direction = defines.rail_connection_direction[turn]}
        if other then links[turn] = identify(other) end
      end
      row[side] = {x = ending.position.x, y = ending.position.y, direction = ending.direction,
        layer = ending.rail_layer, connections = links}
    end
  end
  return row
end

local function screenshot(s, path)
  game.take_screenshot{surface = s, position = c, resolution = {scene.width, scene.height},
    zoom = scene.pixelsPerTile / 32, path = path, show_gui = false, show_entity_info = false,
    daytime = 0, anti_alias = false}
  game.set_wait_for_screenshots_to_finish()
  return game.tick
end

local function capture(s, tick)
  local items = {}
  for i, entity in ipairs(scene.entities) do
    if tick >= entity.place and (not entity.remove or tick < entity.remove) then
      items[#items + 1] = observe(storage.placed[i], i)
    end
  end
  local inventory = game.create_inventory(1)
  local bp = inventory[1]
  bp.set_stack{name = "blueprint", count = 1}
  local mapped = bp.create_blueprint{surface = s, force = "player", area = box, include_trains = true}
  local units = {}
  for i, entity in pairs(mapped) do units[tostring(i)] = identify(entity) end
  if next(mapped) then helpers.write_file(tick .. ".bp", bp.export_stack(), false) end
  inventory.destroy()
  local frame = {entities = items, observationTick = game.tick, blueprintEntities = units}
  frame.screenshotTick = screenshot(s, tick .. ".png")
  write(tick .. ".json", frame)
end

script.on_event(defines.events.on_tick, function(ev)
  local tick = ev.tick
  if tick == 2 then setup() end
  if tick < scene.emptyTick then return end
  local s = game.surfaces[name]
  if tick == scene.emptyTick then
    write("empty.json", {screenshotTick = screenshot(s, "empty.png")})
    return
  end
  for i, entity in ipairs(scene.entities) do
    if tick == entity.remove then
      assert(storage.placed[i].destroy(), "Failed removal " .. i)
      storage.placed[i] = nil
    end
  end
  for i, entity in ipairs(scene.entities) do
    if tick == entity.place then
      local e = s.create_entity{name = entity.name, position = {entity.x, entity.y}, force = "player",
        direction = entity.direction, rail_layer = entity.layer, create_build_effect_smoke = false}
      assert(e and e.type == entity.type and e.position.x == entity.x and e.position.y == entity.y
        and e.direction == entity.direction, "Failed placement " .. i)
      storage.placed[i] = e
      storage.placement_tick[i] = game.tick
    end
  end
  drive(s, tick, storage.placed)
  for _, t in ipairs(scene.frames) do
    if tick == t then capture(s, tick) end
  end
end)
