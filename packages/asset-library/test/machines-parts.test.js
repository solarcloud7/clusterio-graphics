import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {applyTints, connectionStates, exclusionReasons, gapReasons, machinePicture, recipeTints, renderLayers} from "@solarcloud7/clusterio-asset-library/machines";
import {layerRoles} from "@solarcloud7/clusterio-asset-library/pipes";
import {fates, unmentioned} from "../../../test/fixtures/machine-parts.mjs";

const sides = ["north", "east", "south", "west"];
const graphicsSets = ["graphics_set", "graphics_set_flipped", "wet_mining_graphics_set", "wet_mining_graphics_set_flipped"];
let count = 0;
// The name of each generated file says what must happen to it, such as "body-7.png" or "activity-8.png".
const art = (fate, options) => ({filename: fate + "-" + ++count + ".png", size: 8, ...options});
const shadow = () => art("shadow", {draw_as_shadow: true});
const glow = () => art("glow", {draw_as_glow: true, blend_mode: "additive"});
const light = () => art("light", {draw_as_light: true});
const layers = (...parts) => ({layers: [art("body"), ...parts, shadow()]});
const each = make => Object.fromEntries(sides.map(side => [side, make(side)]));

// One prototype for each type, with every field that Factorio 2.1 documents for its pictures.
function machine(type, side) {
  const only = make => each(name => name === side ? make() : art("direction"));
  const entity = {type, name: "icon.png", icon: "icon-1.png", icons: [{icon: "icon-2.png"}], water_reflection: {pictures: art("reflection")},
    circuit_connector: [{sprites: {main: art("connections")}}], radius_visualisation_picture: art("interface"),
    working_sound: {sound: {filename: "hum.ogg"}}};
  const heat = {pipe_covers: only(() => art("connections")), heat_pipe_covers: art("connections"),
    heat_picture: art("activity"), heat_glow: art("activity")};
  for (const name of sides) for (const key of ["pipe_covers"]) heat[key][name] = art("connections");
  const visual = {always_draw: true, light: {picture: art("light-source")},
    ...Object.fromEntries(sides.map(name => [name + "_animation", name === side ? layers(glow()) : art("direction")]))};
  const set = {idle_animation: only(() => layers(light())), animation: art("activity"), frozen_patch: art("frozen"),
    water_reflection: {pictures: art("reflection")}, working_visualisations: [visual,
      {animation: art("activity")}, {always_draw: true, fog_mask: {}, animation: art("fog-mask")},
      {always_draw: true, enabled_by_name: true, name: "outlet", animation: art("named-visual")},
      {always_draw: true, draw_in_states: ["other"], animation: art("state")},
      {always_draw: true, mining_drill_scorch_mark: true, animation: art("ground-effect")},
      {always_draw: true, animated_shift: true, enabled_in_animated_shift_during_waypoint_stop: false, animation: art("transition")}],
    states: [{name: "first"}, {name: "other"}]};
  const box = {pipe_covers: each(() => art("connections")), pipe_picture: art("connections")};
  switch (type) {
    case "beacon": return {...entity, graphics_set: {frozen_patch: art("frozen"), animation_list: [
      {animation: layers(glow())}, {always_draw: false, animation: art("activity")}],
      module_visualisations: [{slots: [[{pictures: art("modules")}]]}, {use_for_empty_slots: true, slots: [[
        {pictures: art("modules")}, {has_empty_slot: true, pictures: [art("body"), art("variation")]},
        {has_empty_slot: true, pictures: {sheet: layers()}}]]}]}};
    case "lab": return {...entity, off_animation: layers(light()), on_animation: art("activity"), frozen_patch: art("frozen")};
    case "generator": return {...entity, fluid_box: box, output_fluid_box: box,
      pictures: each(name => name === side ? {animation: layers(), frozen_patch: art("frozen")} : {animation: art("direction")})};
    case "boiler": return {...entity, fluid_box: box, energy_source: {type: "heat", ...heat}, pictures: each(name => name === side
      ? {structure: layers(), patch: art("body"), fire: art("activity"), fire_glow: art("activity")} : {structure: art("direction")})};
    case "burner-generator": return {...entity, idle_animation: only(() => layers()), animation: art("activity")};
    case "reactor": return {...entity, picture: layers(), lower_layer_picture: art("body"), heat_lower_layer_picture: art("activity"),
      working_light_picture: art("activity"), heat_buffer: heat, energy_source: {fluid_box: box},
      connection_patches_connected: {sheet: art("connections")}, connection_patches_disconnected: [art("connections")],
      heat_connection_patches_connected: art("connections"), heat_connection_patches_disconnected: art("connections")};
    case "fusion-generator": return {...entity, input_fluid_box: box, graphics_set: Object.fromEntries(sides.map(name =>
      [name + "_graphics_set", name === side ? {animation: layers(), working_light: art("activity"), fusion_effect_uv_map: art("activity"),
        fluid_input_graphics: [{sprite: art("connections")}, {}]} : {animation: art("direction")}]))};
    case "fusion-reactor": return {...entity, graphics_set: {structure: only(() => layers()), working_light_pictures: art("activity"),
      fusion_effect_uv_map: art("activity"), light: {picture: art("light-source")}, connections_graphics: [{pictures: art("connections")}]}};
    case "offshore-pump": return {...entity, placeable_position_visualization: art("interface"), graphics_set: {
      animation: only(() => layers()), base_pictures: only(() => art("body")), glass_pictures: art("body"),
      fluid_animation: art("fluid"), underwater_pictures: art("water")}};
    case "thruster": return {...entity, integration_patch: layers(), graphics_set: {...set, flame: art("activity"),
      flame_effect: art("activity")}, plumes: {stateless_visualisations: [{animation: art("activity")}]}};
    case "asteroid-collector": return {...entity, graphics_set: {animation: only(() => layers()),
      below_arm_pictures: {layers: [art("body", {direction_count: 4}), art("shadow", {draw_as_shadow: true, direction_count: 8})]}, below_ground_pictures: {layers: [art("body", {direction_count: 4})]},
      arm_head_animation: art("activity"), arm_head_top_animation: art("activity"), arm_link: art("activity"),
      status_lamp_picture_on: art("activity"), status_lamp_picture_full: art("activity"), status_lamp_picture_off: art("activity")}};
    case "rocket-silo": return {...entity, shadow_sprite: art("shadow"), satellite_shadow_animation: art("shadow"),
      hole_sprite: art("body"), door_back_sprite: art("body"), door_front_sprite: art("body"), robot_door: {animation: layers()},
      base_day_sprite: layers(), arm_01_back_animation: art("body"), arm_02_right_animation: art("body"),
      arm_03_front_animation: art("body"), base_front_sprite: art("body"), satellite_animation: art("body"),
      base_night_sprite: art("night"), hole_light_sprite: art("activity"), red_lights_back_sprites: art("activity"),
      red_lights_front_sprites: art("activity"), rocket_glow_overlay_sprite: art("activity"),
      rocket_shadow_overlay_sprite: art("activity"), hole_frozen: art("frozen"), door_back_frozen: art("frozen"),
      door_front_frozen: art("frozen"), base_frozen: art("frozen"), base_front_frozen: art("frozen"), graphics_set: set};
    case "agricultural-tower": return {...entity, graphics_set: set,
      crane: {parts: [{rotated_sprite: art("unsupported-crane-geometry")}]}};
    default: return {...entity, fluid_boxes: [box], integration_patch: art("ground-effect"), graphics_set: set,
      graphics_set_flipped: {animation: art("orientation")}, wet_mining_graphics_set: {animation: art("orientation")}};
  }
}

const types = ["beacon", "lab", "generator", "boiler", "burner-generator", "reactor", "fusion-generator", "fusion-reactor",
  "offshore-pump", "thruster", "asteroid-collector", "rocket-silo", "agricultural-tower", "assembling-machine", "furnace", "mining-drill"];
const poses = function*() {
  for (const type of types) for (const [i, side] of sides.entries()) yield {type, prototype: machine(type, side), options: {direction: i * 4}};
};

test("every texture of every kind of machine becomes a layer or is named with the right reason", () => {
  for (const {type, prototype, options} of poses()) {
    const picture = machinePicture(prototype, {...options, roles: layerRoles});
    const wrong = fates(prototype, picture).filter(({file, fate}) => file.replace(/-\d+\.png$/, "") !== fate);
    assert.deepEqual(wrong, [], type);
    // Shadows and lights are only named, not returned, unless an application asks for them.
    for (const {file, fate} of fates(prototype, machinePicture(prototype, options))) assert.equal(fate, file.replace(/-\d+\.png$/, ""), type);
    assert.deepEqual(machinePicture(prototype, options).layers.map(({role}) => role).filter(role => role !== "body" && role !== "glow"), []);
  }
});

test("an unknown part is named wherever a mod adds it, and takes nothing else away", () => {
  let added = 0;
  for (const {type, prototype, options} of poses()) {
    const before = machinePicture(prototype, options);
    const drawn = new Set(before.layers.map(({path}) => path));
    (function visit(node, path) {
      if (!node || typeof node !== "object") return;
      if (!Array.isArray(node)) {
        node.unfamiliar = {deeper: [art("unknown")]};
        const after = machinePicture(prototype, options);
        const {fate} = fates(prototype, after).find(({file}) => file.startsWith("unknown"));
        const selected = [...drawn].some(p => p === path || !path || p.startsWith(path + ".") || p.startsWith(path + "["));
        // Factorio ignores what stands beside `layers`. Everything else beside or inside a drawn part could matter.
        const expected = node.layers ? ["ignored"] : graphicsSets.includes(path) ? ["unsupported-group"] : ["unsupported-artwork"];
        if (selected) assert.ok(expected.includes(fate), type + " " + path + " " + fate);
        assert.deepEqual(unmentioned(prototype, after), [], type + " " + path);
        assert.deepEqual(after.layers, before.layers, type + " " + path);
        delete node.unfamiliar;
        added++;
      }
      for (const [key, child] of Object.entries(node)) visit(child, Array.isArray(node) ? path + "[" + key + "]" : path ? path + "." + key : key);
    })(prototype, "");
  }
  assert.ok(added > 1000);
});

test("the check itself notices each layer, exclusion and gap that goes missing", () => {
  let removed = 0;
  for (const {type, prototype, options} of poses()) {
    prototype.unfamiliar = art("unsupported-artwork");
    const picture = machinePicture(prototype, options);
    assert.deepEqual(unmentioned(prototype, picture), []);
    for (const list of ["layers", "gaps", "excluded"]) for (const [i, {path}] of picture[list].entries()) {
      const less = {...picture, [list]: picture[list].toSpliced(i, 1)};
      assert.notDeepEqual(unmentioned(prototype, less), [], type + " " + path);
      removed++;
    }
    // A vague gap beside a drawn part doesn't count as a mention of another one that was dropped.
    const [dropped, ...others] = picture.layers.filter(({path}) => path.startsWith("graphics_set"));
    if (others.length) {
      const vague = {...picture, layers: picture.layers.filter(layer => layer !== dropped), gaps: [...picture.gaps, {path: "graphics_set", reason: "missing-body"}]};
      assert.deepEqual(unmentioned(prototype, vague), [dropped.path + ".filename"], type);
    }
  }
  assert.ok(removed > 500);
});

const sprite = options => ({filename: "a.png", size: 8, ...options});
const set = graphics_set => [{graphics_set}];
const body = options => set({animation: sprite(options)});
const drawn = visual => set({animation: sprite(), working_visualisations: [{always_draw: true, animation: sprite(), ...visual}]});
const silo = fields => [{type: "rocket-silo", base_day_sprite: sprite(), ...fields}];
const beacon = (...styles) => [{type: "beacon", graphics_set: {animation_list: [{animation: sprite()}], module_visualisations: styles}}];
const joined = connection => [{type: "valve", fluid_box: {pipe_covers: sprite(), pipe_connections: [connection]}}, {connections: {}}];
// Only the service knows whether a prototype exists.
const serviceReasons = ["missing-prototype"];
const reasons = {
  // Exclusions
  body: [{graphics_set: {animation: sprite()}}, {roles: ["shadow"]}], shadow: body({draw_as_shadow: true}), light: body({draw_as_light: true}),
  glow: [{graphics_set: {animation: sprite({draw_as_glow: true})}}, {roles: ["body"]}], activity: drawn({always_draw: false}), connections: [{fluid_box: sprite()}],
  direction: set({animation: {north: sprite(), east: sprite()}}), fluid: [{type: "offshore-pump", graphics_set: {fluid_animation: sprite()}}],
  "fog-mask": drawn({north_fog_mask: {}}), frozen: [{frozen_patch: sprite()}], "ground-effect": [{integration_patch: sprite()}],
  icon: [{icon: "a.png"}], ignored: set({animation: {layers: [sprite()], filename: "b.png"}}), interface: [{radius_visualisation_picture: sprite()}],
  "light-source": drawn({light: {picture: sprite()}}),
  modules: beacon({slots: [[{pictures: sprite()}]]}), "named-visual": drawn({enabled_by_name: true, name: "x"}), night: silo({base_night_sprite: sprite()}),
  orientation: [{graphics_set_flipped: {animation: sprite()}}], reflection: [{water_reflection: sprite()}],
  state: set({states: [{name: "x"}, {name: "y"}], working_visualisations: [{always_draw: true, draw_in_states: ["y"], animation: sprite()}]}),
  transition: drawn({animated_shift: true, enabled_in_animated_shift_during_waypoint_stop: false}),
  variation: beacon({use_for_empty_slots: true, slots: [[{has_empty_slot: true, pictures: [sprite(), sprite()]}]]}),
  water: [{type: "offshore-pump", graphics_set: {underwater_pictures: sprite()}}],
  // Gaps
  "ambiguous-empty-style": beacon({use_for_empty_slots: true}, {use_for_empty_slots: true}), "empty-layers": set({animation: {layers: []}}),
  "invalid-animation": body({run_mode: "sideways"}), "invalid-crane": [{type: "agricultural-tower"}],
  "invalid-connection": joined({direction: 2, position: [0, 0]}), "invalid-connections": [{}, {connections: {"fluid_box.pipe_connections[0]": "closed"}}],
  "missing-connection": [{}, {connections: {"fluid_box.pipe_connections[0]": "open"}}], "unknown-connection": joined({direction: 0, position: [0, 0]}),
  "unsupported-connection": joined({connection_type: "linked", linked_connection_id: 1}),
  "unsupported-fluid": [{type: "storage-tank", pictures: {picture: sprite(), window_background: sprite()}}, {connections: {}}], "invalid-direction": [{}, {direction: 2}],
  "invalid-door": silo({robot_door: 1}), "invalid-flag": [{}, {wet: 1}], "invalid-frame": [{}, {frame: -1}], "invalid-options": [{}, null], "invalid-geometry": body({width: 9}),
  "invalid-order": drawn({secondary_draw_order: 0.5}), "invalid-origin": body({x: -8}), "invalid-pixels-per-tile": [{}, {pixelsPerTile: 0}],
  "invalid-roles": [{}, {roles: ["shade"]}], "invalid-sequence": body({frame_sequence: [2]}), "invalid-state": [{graphics_set: {}}, {state: "x"}],
  "invalid-stripes": set({animation: {size: 8, stripes: [{}]}}), "invalid-tint": body({tint: ["red", 0, 0]}), "invalid-transform": body({scale: 0}),
  "invalid-visuals": [{}, {enabledVisuals: "x"}], "invalid-waypoint": [{}, {waypoint: 0.5}], "missing-body": [{icon: "a.png"}],
  "missing-direction": set({animation: {east: sprite()}}), "missing-file": set({animation: {size: 8, filename: ""}}),
  "missing-graphics": [{}, {wet: true}], "unknown-option": [{}, {side: 4}], "unsupported-artwork": [{panel: sprite()}],
  "unsupported-crane-geometry": [{type: "agricultural-tower", crane: {parts: [{}]}}], "unsupported-effect": body({blend_mode: "additive"}),
  "unsupported-files": set({animation: {size: 8, filenames: ["a.png"]}}), "unsupported-group": set({panel: {}}), "unsupported-layer": set({animation: 1}),
  "unsupported-layout": body({variation_count: 2}), "unsupported-render-layer": drawn({render_layer: "x"}), "unsupported-repeat": body({frame_count: 3, run_mode: "forward-then-backward", repeat_count: 2}),
  "unsupported-visual": drawn({effect: "flicker"}),
};

test("each reason in the lists is given for the case it names, and no other word exists", () => {
  assert.deepEqual(Object.keys(reasons).sort(), [...exclusionReasons, ...gapReasons].filter(reason => !serviceReasons.includes(reason)).sort());
  for (const [reason, [prototype, options]] of Object.entries(reasons)) {
    const picture = machinePicture(prototype, options), list = gapReasons.includes(reason) ? "gaps" : "excluded";
    assert.ok(picture[list].some(part => part.reason === reason), reason + " " + JSON.stringify(picture));
    for (const part of picture.gaps) assert.ok(gapReasons.includes(part.reason), part.reason);
    for (const part of picture.excluded) assert.ok(exclusionReasons.includes(part.reason), part.reason);
  }
});

test("the type declarations contain the same words as the lists", () => {
  const types = readFileSync(new URL("../machines/index.d.ts", import.meta.url), "utf8");
  const words = name => new RegExp("const " + name + ": readonly \\[([^\\]]*)\\]").exec(types)[1].match(/"[^"]+"/g).map(JSON.parse);
  assert.deepEqual([...layerRoles, ...words("exclusionReasons")], exclusionReasons);
  assert.deepEqual(words("gapReasons"), gapReasons);
  assert.deepEqual(words("renderLayers"), renderLayers);
  assert.deepEqual(words("recipeTints"), recipeTints);
  assert.deepEqual(words("applyTints"), applyTints);
  assert.deepEqual(words("connectionStates"), connectionStates);
});
