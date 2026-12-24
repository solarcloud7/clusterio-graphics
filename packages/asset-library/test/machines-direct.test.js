import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (id, options) => ({filename: id + ".png", size: 2, scale: 0.5, ...options});

test("generator placement uses the source centre before rounding a half-pixel destination", () => {
  const animation = sprite("rotor", {size: [9, 8], shift: [0.0234375, 0]});
  const prototype = {type: "generator", pictures: {north: {animation}}};
  const {layers: [part]} = machinePicture(prototype, {pixelsPerTile: 32});
  assert.deepEqual([part.width, part.x], [5, -1]);
  const upright = {type: "generator", pictures: {north: {animation: sprite("rotor", {size: [8, 9], shift: [0, 0.0234375]})}}};
  const {layers: [turned]} = machinePicture(upright, {pixelsPerTile: 32});
  assert.deepEqual([turned.height, turned.y], [5, -1]);
});
const paths = items => items.map(item => item.path);

test("lab selects the idle or active animation and crops the requested cell of a generated sheet", () => {
  const pixels = [[1, 2, 3, 4], [5, 6, 7, 8]];
  const lab = {type: "lab", name: "new-laboratory", off_animation: sprite("rest", {frame_count: 2}),
    on_animation: {layers: [sprite("run", {frame_count: 2}), sprite("plate"),
      sprite("light", {draw_as_light: true}), sprite("shade", {draw_as_shadow: true})]}};
  const idle = machinePicture(lab, {frame: 1});
  assert.deepEqual(idle.gaps, []);
  assert.deepEqual(paths(idle.layers), ["off_animation"]);
  const {left: x, width} = idle.layers[0].region;
  assert.deepEqual(pixels.map(row => row.slice(x, x + width)), [[3, 4], [7, 8]]);
  const running = machinePicture(lab, {active: true, frame: 1});
  assert.deepEqual(running.gaps, []);
  assert.deepEqual(paths(running.layers), ["on_animation.layers[0]", "on_animation.layers[1]"]);
  assert.deepEqual(running.layers.map(l => l.region.left), [2, 0]);
  assert.deepEqual(running.excluded.map(e => e.reason).sort(), ["activity", "light", "shadow"]);
});

test("generator preserves both axes, explicit facings and repeated layers at distinct shifts", () => {
  const axis = id => ({animation: sprite(id), frozen_patch: sprite("ice")});
  const pictures = {north: axis("vertical"), east: axis("horizontal")};
  const select = (direction, two_direction_only = true) =>
    machinePicture({type: "generator", name: "renamed", two_direction_only, pictures}, {direction});
  for (const [direction, side] of [[0, "north"], [4, "east"], [8, "north"], [12, "east"]]) {
    const result = select(direction);
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(paths(result.layers), ["pictures." + side + ".animation"]);
    assert.deepEqual(result.excluded, [{path: "pictures." + (side === "north" ? "east" : "north"), reason: "direction"},
      {path: "pictures." + side + ".frozen_patch", reason: "frozen"}]);
  }
  assert.deepEqual(select(12, false).gaps, [{path: "pictures.west", reason: "missing-direction"}]);
  pictures.south = axis("custom");
  pictures.west = {animation: {layers: [-2, 0, 2].map(x => sprite("blade", {shift: [x, 0]}))}};
  assert.equal(select(8).layers[0].filename, "custom.png");
  assert.deepEqual(select(12, false).layers, select(12).layers);
  assert.deepEqual(select(12).layers.map(l => l.x), [-129, -1, 127]);
  assert.deepEqual(select(12).bounds, {width: 258, height: 2, anchorX: 129, anchorY: 1});
});

test("boiler structure precedes its higher patch, without active fire or heat overlays", () => {
  const boiler = {type: "boiler", pictures: {east: {patch: sprite("edge"), structure: sprite("case"),
    fire: sprite("flame"), fire_glow: sprite("glow")}},
    energy_source: {type: "heat", pipe_covers: sprite("pipe"), heat_pipe_covers: sprite("hot-pipe"),
      heat_picture: sprite("heat")}};
  const result = machinePicture(boiler, {direction: 4, active: true});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(paths(result.layers), ["pictures.east.structure", "pictures.east.patch"]);
  assert.deepEqual(result.layers.map(l => l.renderLayer), ["object", "higher-object-under"]);
  assert.deepEqual(paths(result.excluded).sort(), ["energy_source.heat_picture", "energy_source.heat_pipe_covers",
    "energy_source.pipe_covers", "pictures.east.fire", "pictures.east.fire_glow"]);
});

test("burner generator follows Animation4Way and preserves an always-drawn idle base", () => {
  const machine = {type: "burner-generator", animation: {north: sprite("main"), west: sprite("custom")}};
  assert.deepEqual(paths(machinePicture(machine, {direction: 4}).layers), ["animation.north"]);
  machine.idle_animation = sprite("rest");
  assert.deepEqual(paths(machinePicture(machine).layers), ["idle_animation"]);
  const active = {direction: 12, active: true};
  assert.deepEqual(paths(machinePicture(machine, active).layers), ["animation.west"]);
  const both = machinePicture({...machine, always_draw_idle_animation: true}, active);
  assert.deepEqual(both.gaps, []);
  assert.deepEqual(paths(both.layers), ["idle_animation", "animation.west"]);
});

test("reactor lower body precedes the main sprite once, excluding heat, lights and connector choices", () => {
  const reactor = {type: "reactor", picture: sprite("core"), lower_layer_picture: sprite("floor"),
    heat_lower_layer_picture: sprite("heat"), working_light_picture: sprite("lamp"),
    heat_buffer: {heat_picture: sprite("hot"), heat_glow: sprite("glow")},
    connection_patches_connected: [sprite("joined")], connection_patches_disconnected: [sprite("open")],
    heat_connection_patches_connected: [sprite("hot-joined")], heat_connection_patches_disconnected: [sprite("hot-open")]};
  const result = machinePicture(reactor);
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(paths(result.layers), ["lower_layer_picture", "picture"]);
  assert.deepEqual(result.excluded.map(e => e.reason).sort(),
    ["activity", "activity", "activity", "activity", "connections", "connections", "connections", "connections"]);
  assert.deepEqual(paths(machinePicture({type: "reactor", picture: sprite("tower")}).layers), ["picture"]);
});

test("missing poses, malformed animations and unknown nested art stay visible beside valid parts", () => {
  for (const [prototype, path] of [
    [{type: "boiler", pictures: {east: {structure: sprite("other")}}}, "pictures.north"],
    [{type: "boiler", pictures: {north: {patch: sprite("edge")}}}, "pictures.north.structure"],
    [{type: "generator", pictures: {north: null}}, "pictures.north"],
    [{type: "generator", pictures: {north: {animation: sprite("main")}, extra: sprite("more")}}, "pictures.extra"],
    [{type: "generator", pictures: {north: {animation: sprite("main"), extra: sprite("new")}}}, "pictures.north.extra"],
    [{type: "reactor", picture: sprite("core"), heat_buffer: {heat_glow: sprite("glow"), panel: sprite("new")}},
      "heat_buffer.panel"],
    [{type: "lab", off_animation: null, on_animation: sprite("active")}, "off_animation"],
    [{type: "example", animation: sprite("unknown")}, "animation"],
  ]) assert.ok(machinePicture(prototype).gaps.some(g => g.path === path), path);
});
