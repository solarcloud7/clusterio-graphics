import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";
import {layerRoles} from "@solarcloud7/clusterio-asset-library/pipes";
import {fates, unmentioned} from "../../../test/fixtures/machine-parts.mjs";

const sides = ["north", "east", "south", "west"];
const art = (name, options) => ({filename: name + ".png", size: 32, ...options});
const each = name => Object.fromEntries(sides.map(side => [side, art(name + "-" + side)]));
const covers = Object.fromEntries(sides.map(side => [side, {layers: [art("cover-" + side), art("shade", {draw_as_shadow: true})]}]));
const at = (i, root = "fluid_box") => root + ".pipe_connections[" + i + "]";
const files = ({layers}) => layers.map(({filename}) => filename.replace(".png", ""));
// The answer for the states of the connections in the order of the prototype.
function draw(prototype, states, options) {
  const {connections} = machinePicture(prototype, {...options, connections: {}});
  return machinePicture(prototype, {...options, connections: Object.fromEntries(connections.map(({path}, i) => [path, [states].flat()[i] ?? states]))});
}

const tank = {type: "storage-tank", name: "tank", pictures: {picture: {sheets: [art("tank", {frames: 2}), art("shade", {frames: 2, draw_as_shadow: true})]}},
  fluid_box: {pipe_covers: covers, pipe_connections: [{direction: 0, position: [-1, -1]}, {direction: 4, position: [1, 1]}]}};
const machine = (box, options) => ({type: "assembling-machine", graphics_set: {animation: art("body")}, ...options,
  fluid_boxes: [{pipe_covers: covers, pipe_connections: [{direction: 0, position: [-1, -1]}], ...box}, {pipe_covers: covers, pipe_connections: [{direction: 8, position: [1, 1]}], ...box}]});

test("a tank turns its picture, its connections and their covers together", () => {
  const expected = [
    [0, [["north", [-1, -1], [-1, -2]], ["east", [1, 1], [2, 1]]]], [32, [["east", [1, -1], [2, -1]], ["south", [-1, 1], [-1, 2]]]],
    [0, [["south", [1, 1], [1, 2]], ["west", [-1, -1], [-2, -1]]]], [32, [["west", [-1, 1], [-2, 1]], ["north", [1, -1], [1, -2]]]]];
  for (const [i, [left, places]] of expected.entries()) {
    const picture = draw(tank, "open", {direction: i * 4});
    assert.deepEqual(picture.gaps, []);
    assert.deepEqual(picture.connections, places.map(([side, position, target], n) => ({path: at(n), type: "normal", side, position, target, state: "open"})));
    const body = picture.layers.find(({filename}) => filename === "tank.png");
    assert.deepEqual([body.region.left, body.depth, body.connection], [left, 0, undefined]);
    for (const [n, [side, , target]] of places.entries()) {
      const {shift, filename, depth} = picture.layers.find(({connection}) => connection === at(n));
      assert.deepEqual([filename, shift, depth], ["cover-" + side + ".png", target, target[1]]);
    }
  }
});

test("a connected side has no cover, an open one has, and one that isn't known is a gap", () => {
  assert.deepEqual(files(draw(tank, ["connected", "open"])), ["tank", "cover-east"]);
  assert.deepEqual(files(draw(tank, "connected")), ["tank"]);
  const {layers, gaps, connections} = machinePicture(tank, {connections: {[at(1)]: "open"}});
  assert.deepEqual(layers.map(({connection}) => connection), [undefined, at(1)]);
  assert.deepEqual(gaps, [{path: at(0), reason: "unknown-connection"}]);
  assert.deepEqual(connections.map(({state}) => state), [undefined, "open"]);
});

test("a misspelled state is refused, and a connection that doesn't exist is named", () => {
  assert.deepEqual(machinePicture(tank, {connections: {[at(0)]: "closed"}}), {layers: [], bounds: null,
    gaps: [{path: "connections", reason: "invalid-connections"}], excluded: [], connections: []});
  for (const connections of [null, [], "open"]) assert.equal(machinePicture(tank, {connections}).gaps[0].reason, "invalid-connections");
  assert.deepEqual(machinePicture(tank, {connections: {[at(0)]: "open", [at(1)]: "open", [at(2)]: "open"}}).gaps, [{path: at(2), reason: "missing-connection"}]);
});

test("without the option, nothing about connections is in the answer", () => {
  const prototype = machine();
  const picture = machinePicture(prototype), [layer] = picture.layers;
  assert.deepEqual(Object.keys(picture), ["layers", "bounds", "gaps", "excluded"]);
  assert.deepEqual([Object.hasOwn(layer, "depth"), Object.hasOwn(layer, "connection")], [false, false]);
  assert.deepEqual(picture.excluded, [{path: "fluid_boxes", reason: "connections"}]);
  // A set that doesn't exist stays a gap, although the game uses the ordinary one.
  assert.deepEqual(machinePicture(prototype, {flipped: true}).gaps, [{path: "graphics_set_flipped", reason: "missing-graphics"}]);
  assert.deepEqual(machinePicture(tank).layers, []);
});

test("a mirrored machine swaps left and right as seen in the direction it faces", () => {
  const prototype = machine({pipe_picture: each("pipe"), mirrored_pipe_picture: each("mirrored")});
  const expected = [["north", [1, -1], "south", [-1, 1]], ["east", [1, 1], "west", [-1, -1]], ["south", [-1, 1], "north", [1, -1]], ["west", [-1, -1], "east", [1, 1]]];
  for (const [i, [first, position, second, other]] of expected.entries()) {
    const picture = draw(prototype, "connected", {direction: i * 4, flipped: true});
    assert.deepEqual(picture.gaps, []);
    assert.deepEqual(picture.connections.map(({side, position}) => [side, position]), [[first, position], [second, other]]);
    assert.deepEqual(files(picture).sort(), ["body", "mirrored-" + first, "mirrored-" + second].sort());
  }
  assert.ok(files(draw(machine({pipe_picture: each("pipe")}), "connected", {flipped: true})).includes("pipe-north"), "The ordinary picture is used when there is no other");
  // Left and right change places, also as the side that a connection leads to.
  const beside = {type: "storage-tank", fluid_box: {pipe_connections: [{direction: 4, position: [1, 0]}]}};
  assert.deepEqual([0, 4, 8, 12].map(direction => {
    const [{side, target}] = machinePicture(beside, {direction, flipped: true, connections: {}}).connections;
    return [side, target];
  }), [["west", [-2, 0]], ["north", [0, -2]], ["east", [2, 0]], ["south", [0, 2]]]);
  const own = {...prototype, graphics_set_flipped: {animation: art("own")}};
  assert.ok(files(draw(own, "connected", {flipped: true})).includes("own"));
});

test("a single position wins over a list of positions, and turns with the entity", () => {
  const valve = {type: "valve", fluid_box: {pipe_connections: [{direction: 0, position: [1, 0], positions: [[5, 5], [6, 6], [7, 7], [8, 8]]}]}};
  assert.deepEqual([0, 4, 8, 12].map(direction => machinePicture(valve, {direction, connections: {}}).connections[0].position), [[1, 0], [0, 1], [-1, 0], [0, -1]]);
});

test("a connection with a position for each direction uses the one it lists, also when it is mirrored", () => {
  // These four aren't turns of each other.
  const box = {pipe_covers: covers, pipe_connections: [{direction: 0, positions: [[-1, -1], [1, 0], {x: 0, y: 1}, [-1, 1]]}]};
  const place = options => machinePicture({type: "valve", fluid_box: box}, {...options, connections: {}}).connections.map(({side, position}) => [side, position])[0];
  assert.deepEqual(sides.map((_, i) => place({direction: i * 4})), [["north", [-1, -1]], ["east", [1, 0]], ["south", [0, 1]], ["west", [-1, 1]]]);
  assert.deepEqual(sides.map((_, i) => place({direction: i * 4, flipped: true})), [["north", [1, -1]], ["east", [1, 0]], ["south", [0, 1]], ["west", [-1, -1]]]);
});

test("pipe ends and covers depend on the recipe and on the flags of the fluid box", () => {
  const pipe_picture = each("pipe"), pipe = "pipe-north", cover = "cover-north";
  // What the first connection shows when it is connected, open, and not used by a recipe that uses the second one.
  for (const [box, connected, open, unused] of [
    [{}, [], [cover], [cover]], [{always_draw_covers: false}, [], [cover], []], [{pipe_picture}, [pipe], [cover, pipe], []],
    [{pipe_picture, always_draw_covers: true}, [pipe], [cover, pipe], [cover]],
    [{pipe_picture, draw_only_when_connected: true}, [pipe], [cover], []],
  ]) for (const [state, expected] of Object.entries({connected, open, unused})) {
    const {layers, gaps} = draw(machine(box), [state, "connected"]);
    assert.deepEqual([layers.filter(({connection}) => connection === at(0, "fluid_boxes[0]")).map(({filename}) => filename.slice(0, -4)), gaps],
      [expected, []], state + " " + JSON.stringify(Object.keys(box)));
  }
});

test("without a recipe for fluids, some machines have no covers at all", () => {
  const always = {always_draw_covers: true}, off = {fluid_boxes_off_when_no_fluid_recipe: true};
  assert.deepEqual(files(draw(machine(always), "unused")), ["cover-north", "body", "cover-south"]);
  assert.deepEqual(files(draw(machine(always, off), "unused")), ["body"]);
  assert.deepEqual(files(draw(machine(always, off), ["unused", "connected"])), ["cover-north", "body"]);
  // Whether the other one is used decides, so both are gaps.
  assert.deepEqual(machinePicture(machine(always, off), {connections: {[at(0, "fluid_boxes[0]")]: "unused"}}).gaps.map(({path, reason}) => [path, reason]),
    [0, 1].map(i => [at(0, "fluid_boxes[" + i + "]"), "unknown-connection"]));
  // A drill on dry ore has no fluid box, and nothing marks the place.
  const drill = {type: "mining-drill", graphics_set: {animation: art("body")}, input_fluid_box: tank.fluid_box};
  assert.deepEqual(files(draw(drill, "unused")), ["body"]);
});

test("an underground connection shows the pipe end but never a cover, and needs no answer for a cover alone", () => {
  const ground = {type: "pipe-to-ground", pictures: each("ground"), visualization: each("lines"), fluid_box: {pipe_covers: covers, pipe_connections: [
    {direction: 0, position: [0, 0]}, {connection_type: "underground", direction: 8, position: [0, 0], max_underground_distance: 10}]}};
  for (const [i, side] of sides.entries()) {
    const picture = machinePicture(ground, {direction: i * 4, connections: {[at(0)]: "open"}});
    assert.deepEqual(picture.gaps, []);
    assert.deepEqual(files(picture).sort(), ["cover-" + side, "ground-" + side]);
    assert.deepEqual(picture.connections.map(({type, side}) => [type, side]), [["normal", side], ["underground", sides[(i + 2) % 4]]]);
  }
  const ends = structuredClone(ground);
  ends.fluid_box.pipe_picture = each("pipe");
  assert.deepEqual(files(draw(ends, "open")).sort(), ["cover-north", "ground-north", "pipe-north", "pipe-south"]);
  assert.deepEqual(machinePicture(ends, {connections: {[at(0)]: "open"}}).gaps, [{path: at(1), reason: "unknown-connection"}]);
});

test("the layers say how the game sorts them between other entities", () => {
  const box = {pipe_picture: each("pipe"), render_layer: "lower-object", secondary_draw_orders: {north: -1}, secondary_draw_order: 3};
  const order = states => draw(machine(box), states).layers.map(({filename, renderLayer, depth, secondaryDrawOrder}) => [filename.slice(0, -4), renderLayer, depth, secondaryDrawOrder]);
  assert.deepEqual(order("open"), [["pipe-north", "lower-object", 0, -1], ["pipe-south", "lower-object", 0, 3],
    ["cover-north", "object", -2, -1], ["body", "object", 0, 0], ["cover-south", "object", 2, 3]]);
  // On the same height the secondary order decides. Its default puts a cover over the body.
  const beside = {pipe_connections: [{direction: 4, position: [1, 0]}]}, side = extra => files(draw({...machine(), fluid_boxes: [{pipe_covers: covers, ...beside, ...extra}]}, "open"));
  assert.deepEqual(side({}), ["body", "cover-east"]);
  assert.deepEqual(draw(machine(), "open").layers.map(({secondaryDrawOrder}) => secondaryDrawOrder), [1, 0, 1]);
  assert.deepEqual(side({secondary_draw_orders: {east: -1}}), ["cover-east", "body"]);
});

test("a fluid box switches on the visuals it names", () => {
  const visual = name => ({always_draw: true, enabled_by_name: true, name, animation: art(name)});
  const graphics_set = {animation: art("body"), working_visualisations: ["box", "first", "second", "other"].map(visual)};
  const box = extra => ({enable_working_visualisations: ["box"], ...extra, pipe_connections: [
    {direction: 0, position: [0, 0], enable_working_visualisations: ["first"]}, {direction: 8, position: [0, 0], enable_working_visualisations: ["second"]}]});
  const thruster = extra => ({type: "thruster", graphics_set, fuel_fluid_box: box(extra)});
  assert.deepEqual(files(draw(thruster(), ["connected", "open"])), ["body", "box", "first", "second"]);
  assert.deepEqual(files(draw(thruster({draw_only_when_connected: true}), ["connected", "open"])), ["body", "box", "first"]);
  assert.deepEqual(files(draw(thruster({draw_only_when_connected: true}), "open")), ["body"]);
  assert.deepEqual(files(draw(thruster(), "unused", {enabledVisuals: ["other"]})), ["body", "other"]);
  assert.equal(machinePicture(thruster(), {connections: {}}).gaps.length, 2);
});

test("pumps and valves have a body for each direction, and name the fluid they leave out", () => {
  for (const type of ["pump", "valve"]) {
    const prototype = {type, animations: each("body"), glass_pictures: each("glass"), fluid_animation: each("fluid"), frozen_patch: art("ice")};
    if (type === "valve") for (const key of ["glass_pictures", "fluid_animation"]) delete prototype[key];
    for (const [i, side] of sides.entries()) {
      const picture = machinePicture(prototype, {direction: i * 4, connections: {}});
      assert.deepEqual(files(picture), type === "pump" ? ["body-" + side, "glass-" + side] : ["body-" + side]);
      assert.deepEqual(picture.gaps, type === "pump" ? [{path: "fluid_animation", reason: "unsupported-fluid"}] : []);
      assert.deepEqual(unmentioned(prototype, picture), []);
    }
  }
  const window = {...tank, pictures: {...tank.pictures, window_background: art("window"), gas_flow: art("gas"), frozen_patch: art("ice")}};
  assert.deepEqual(draw(window, "open").gaps.map(({path}) => path), ["pictures.window_background", "pictures.gas_flow"]);
});

test("a connected plasma inlet adds its part, and an open one doesn't", () => {
  const entry = name => ({sprite: art(name), working_light: art("light")});
  const generator = {type: "fusion-generator", input_fluid_box: {pipe_connections: [{direction: 8, position: [-1, 2]}, {direction: 8, position: [1, 2]}, {direction: 0, position: [0, -2]}]},
    graphics_set: {north_graphics_set: {animation: art("body"), fluid_input_graphics: [entry("left"), entry("right"), {}]}}};
  assert.deepEqual(files(draw(generator, ["open", "connected", "connected"])), ["body", "right"]);
  assert.deepEqual(unmentioned(generator, draw(generator, ["open", "connected", "open"])), []);
  assert.deepEqual(machinePicture(generator, {connections: {}}).gaps, [0, 1].map(i => ({path: at(i, "input_fluid_box"), reason: "unknown-connection"})));
  assert.deepEqual(machinePicture(generator).excluded, [{path: "graphics_set.north_graphics_set.fluid_input_graphics", reason: "connections"}]);
  const reactor = {type: "fusion-reactor", graphics_set: {structure: art("body"), connections_graphics: [{pictures: art("joint")}]}};
  assert.deepEqual(machinePicture(reactor, {connections: {}}).gaps, [{path: "graphics_set.connections_graphics", reason: "unsupported-connection"}]);
});

test("fluid boxes that Factorio doesn't read for a type are excluded, and get no covers", () => {
  const box = tank.fluid_box, left = {type: "assembling-machine", graphics_set: {animation: art("body")}, input_fluid_box: box, energy_source: {type: "electric", fluid_box: box}};
  const {layers, gaps, excluded, connections} = machinePicture(left, {connections: {}});
  assert.deepEqual([files({layers}), gaps, connections], [["body"], [], []]);
  assert.deepEqual(excluded, ["input_fluid_box", "energy_source.fluid_box"].map(path => ({path, reason: "ignored"})));
  assert.deepEqual(machinePicture(left, {connections: {[at(0, "input_fluid_box")]: "open"}}).gaps, [{path: at(0, "input_fluid_box"), reason: "missing-connection"}]);
  const place = prototype => machinePicture(prototype, {connections: {}}).connections.map(({path}) => path);
  assert.deepEqual(place({...left, energy_source: {type: "fluid", fluid_box: box}}), [0, 1].map(i => at(i, "energy_source.fluid_box")));
  assert.deepEqual(place({...left, type: "storage-tank", energy_source: {type: "fluid", fluid_box: box}}), [], "A tank has no energy source");
  assert.equal(place({...left, type: "mining-drill"}).length, 2);
  // Only an assembling machine has this flag.
  const always = {...machine({always_draw_covers: true}, {fluid_boxes_off_when_no_fluid_recipe: true}), type: "furnace"};
  assert.deepEqual(files(draw(always, "unused")), ["cover-north", "body", "cover-south"]);
});

test("each type has its connections in the fluid boxes that Factorio documents for it, and in no others", () => {
  const documented = {
    fluid_box: ["boiler", "fluid-turret", "generator", "infinity-pipe", "offshore-pump", "pipe", "pipe-to-ground", "pump", "storage-tank", "valve"],
    input_fluid_box: ["fusion-generator", "fusion-reactor", "mining-drill"], output_fluid_box: ["boiler", "fusion-generator", "fusion-reactor", "generator", "mining-drill"],
    fuel_fluid_box: ["thruster"], oxidizer_fluid_box: ["thruster"], fluid_boxes: ["assembling-machine", "furnace", "rocket-silo"],
    energy_source: ["agricultural-tower", "assembling-machine", "boiler", "furnace", "inserter", "lab", "loader", "loader-1x1", "mining-drill", "offshore-pump", "pump", "radar", "reactor", "rocket-silo"],
  };
  const box = {pipe_connections: [{direction: 0, position: [0, 0]}]}, all = {...Object.fromEntries(Object.keys(documented).map(field => [field, box])), fluid_boxes: [box], energy_source: {type: "fluid", fluid_box: box}};
  for (const type of [...new Set(Object.values(documented).flat()), "container"]) {
    const found = machinePicture({...all, type}, {connections: {}}).connections.map(({path}) => path.split(/[.[]/)[0]);
    assert.deepEqual(found.sort(), Object.keys(documented).filter(field => documented[field].includes(type)).sort(), type);
  }
});

test("the names in a request cost time by their length and number, and nothing more", () => {
  // Searching the names again for each other one takes far longer than this limit, for either of the two.
  const states = {...Object.fromEntries(Array.from({length: 200000}, (_, i) => ["a" + i, "open"])), [".".repeat(500000)]: "open"};
  const start = performance.now(), {gaps} = machinePicture(tank, {connections: states});
  assert.ok(performance.now() - start < 10000);
  assert.equal(gaps.filter(({reason}) => reason === "missing-connection").length, 200001);
});

test("a pipe keeps its own open ends and gets no covers", () => {
  const pipe = {type: "pipe", pictures: {cross: art("cross")}, fluid_box: tank.fluid_box};
  const {layers, gaps, excluded} = machinePicture(pipe, {connections: {}});
  assert.deepEqual([layers, gaps, excluded], [[], [{path: "pictures", reason: "unsupported-artwork"}], [{path: "fluid_box.pipe_covers", reason: "connections"}]]);
});

test("odd values from a mod work as documented or are named, and the rest stays", () => {
  const box = (extra, connection) => ({type: "boiler", pictures: {north: {structure: art("body")}}, fluid_box: {pipe_covers: covers, pipe_connections: [{direction: 0, position: [0, 0], ...connection}], ...extra}});
  const covered = extra => draw(box(extra), "open").layers.find(({connection}) => connection);
  // One sprite for all sides, one sheet, and a sheet that uses each picture for two directions.
  assert.equal(covered({pipe_covers: art("any")}).filename, "any.png");
  assert.equal(covered({pipe_covers: {sheet: art("sheet", {x: 64, line_length: 1})}}).region.left, 64);
  const repeated = {type: "storage-tank", pictures: {picture: {sheet: art("tank", {frames: 2, frame_repeat: 2})}}};
  assert.deepEqual(sides.map((_, i) => machinePicture(repeated, {direction: i * 4, connections: {}}).layers[0].region.left), [0, 0, 32, 32]);
  // Lua writes an empty table for an empty list, and a position can have names.
  for (const pipe_connections of [[], {}]) assert.deepEqual(machinePicture(box({pipe_connections}), {connections: {}}).connections, []);
  assert.deepEqual(draw(box({}, {position: {x: 1, y: -1}}), "open").connections[0].target, [1, -2]);
  for (const [prototype, path, reason] of [
    [box({}, {direction: 2}), at(0), "invalid-connection"], [box({}, {direction: undefined}), at(0), "invalid-connection"], [box({}, {position: [0, "1"]}), at(0), "invalid-connection"],
    [box({}, {position: undefined, positions: [[0, 0]]}), at(0), "invalid-connection", 4], [box({}, {connection_type: "linked"}), at(0), "unsupported-connection"],
    [box({always_draw_covers: "yes"}), "fluid_box", "invalid-connection"], [box({pipe_connections: 1}), "fluid_box", "invalid-connection"],
    [box({enable_working_visualisations: "x"}), "fluid_box", "invalid-connection"], [{...box(), fluid_box: null}, "fluid_box", "invalid-connection"],
    [box({pipe_covers: {north: art("a"), south: art("b")}}, {direction: 4}), "fluid_box.pipe_covers", "missing-direction"],
    [box({pipe_covers: {sheet: art("a", {frames: 0})}}), "fluid_box.pipe_covers.sheet", "unsupported-layout"],
    [box({secondary_draw_order: 0.5}), "fluid_box.pipe_covers.north.layers[0]", "invalid-order"],
    [box({pipe_picture: art("a"), render_layer: "sky"}), "fluid_box.pipe_picture", "unsupported-render-layer"],
  ]) {
    const direction = path === at(0) && prototype.fluid_box.pipe_connections[0].positions ? 4 : 0;
    prototype.pictures.east = prototype.pictures.north;
    const picture = machinePicture(prototype, {direction, connections: {[at(0)]: "open"}});
    assert.ok(picture.gaps.some(gap => gap.path === path && gap.reason === reason), path + " " + reason + " " + JSON.stringify(picture.gaps));
    assert.ok(files(picture).includes("body"));
  }
});

test("every texture of a fluid box becomes a layer or is named once, in every direction and state", () => {
  const box = {pipe_covers: covers, pipe_picture: each("pipe"), mirrored_pipe_picture: each("mirrored"), pipe_covers_frozen: each("ice"), pipe_picture_frozen: each("ice"),
    mirrored_pipe_picture_frozen: each("ice"), pipe_connections: [{direction: 0, position: [-1, -1]}, {direction: 0, position: [1, -1]}, {direction: 4, position: [1, 0]}]};
  const prototypes = [{type: "generator", pictures: {north: {animation: art("body")}, east: {animation: art("body")}, south: {animation: art("body")}, west: {animation: art("body")}},
    fluid_box: box, output_fluid_box: {...box, pipe_covers: {sheet: art("cover")}}, energy_source: {type: "fluid", fluid_box: box, output_fluid_box: box}}, machine(box)];
  for (const prototype of prototypes) for (const direction of [0, 4, 8, 12]) for (const flipped of [false, true]) for (const state of ["connected", "open", "unused"]) {
    const picture = draw(prototype, state, {direction, flipped, roles: layerRoles}), {layers, gaps, excluded} = picture;
    assert.deepEqual(gaps, []);
    assert.deepEqual(unmentioned(prototype, picture), []);
    assert.equal(new Set(excluded.map(({path}) => path)).size, excluded.length);
    assert.deepEqual(excluded.filter(({path}) => layers.some(layer => layer.path === path)), []);
    for (const {file, fate} of fates(prototype, picture)) if (file === "ice.png") assert.equal(fate, "frozen");
  }
});
