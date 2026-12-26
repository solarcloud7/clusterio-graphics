# Clusterio Asset Library

Use the same Node 24 client inside or outside Clusterio. This package contains no game assets. A running Factorio Asset Library service owns the originals, definitions and on-demand image operations.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const client = AssetLibrary.connectService({url, token});
try {
  const pack = client.forPack("clusterio.default");
  const snapshot = await pack.snapshot();
  const result = await snapshot.getLayers({
    type: "rail-signal", name: "rail-signal",
    state: {direction: "east", elevation: "elevated", color: "green", alignment: 0},
  });
  for (const layer of result.layers) {
    const png = await layer.image.toPNG();
    console.log(layer.role, layer.shift, layer.scale, layer.source.sha256, png.length);
  }
  for (const gap of result.gaps) console.warn(gap.role, gap.reason);
} finally {
  await client.close();
}
```

`client.principal()` follows the standalone selection `default`. `client.forPack(name)` follows a named assignment. Use `await pack.status()` for coverage. An installed application with the corresponding credential can call `await client.declare("atlas", {required: [{kind: "sprite", type: "rail-signal"}]})`. A disconnect preserves the declaration. Passing `null` withdraws it.

A service snapshot pins a revision for the whole job. It supports `getIcon`, `getSignalIcon`, `getLayers`, `getOriginal`, `batch`, `listIcons` and `getInventory`. Use [`getIconMenu`](../../docs/consumers/integrating.md#read-a-packs-icon-menu) for ordered groups, subgroups and icon references. Listing names and input identities never prepares images. Explicit inventory requests compute visual digests. A first byte request verifies the downloaded PNG, then reuses it by digest. Call `await snapshot.assertCurrent()` before acting on the current selection. It rejects on a switch or a lost connection. A render can continue on its pinned revision.

## Controller compatibility and offline use

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export async function planetPreview(directory, packId, revision) {
  const pack = await AssetLibrary.openCatalog({directory, packId, revision});
  const image = await pack.getIcon({category: "space-location", name: "nauvis"});
  if (image) return {width: image.width, height: image.height, png: await image.toPNG()};
}
```

| Start with | Call | Result |
| --- | --- | --- |
| Clusterio controller plugin context | `await AssetLibrary.connect(context)` | Select `principal()` and close the connection on shutdown. Icons are capped at 64 or 128 px |
| Directory with `catalog.json` and PNG files | `await AssetLibrary.openCatalog({directory, packId, revision})` | Enhanced icons capped at 64 or 128 px |
| Trusted game directories or mod ZIPs keyed by mod name | `await AssetLibrary.openSources(roots)` | Call `getTexture(filename)` for an original PNG and `close()` when done |
| Full client, exact mod pins and startup settings | `await AssetLibrary.buildFromGame({directory, packId, game, mods, roots, settings, cacheDirectory})` | Resolve definitions offline and reuse unchanged individual icons |
| Same inputs without a publication | `await AssetLibrary.resolveDefinitions({directory, game, mods, roots, settings})` | Resolved prototypes, identity and verified dump path |

`getIcon({type, name})` selects a concrete prototype. `getIcon({category, name})` requires a unique match. Missing artwork returns `undefined`. An image exposes `width`, `height` and `source` immediately. Each `await image.toPNG()` or `await image.toRGBA()` returns a fresh Buffer.

Controller reads use only the default pack’s publication. Scoped requests through `forPack(id)` and `forInstance(id)` get no icons for a different pack. Read `snapshot.definitionIdentity` for the exact game, enabled mods and checksums. Without a publication, the inventory is empty. In this compatibility API only, take `await pack.snapshot()` and call `snapshot.assertCurrent()` just before using an asynchronous result.

The optional controller plugin connects to the service. It no longer builds catalogs on hosts. From 0.5.0 on, upgrade the plugin, the service and this library together. Version 0.4.0 and older clients expect the retired catalog provider and return no icons with the current plugin. File readers continue to work without Clusterio or a running service. Building an offline icon catalog requires Sharp.

Original textures keep their full frame layout. Request dimensions or PNG bytes without decoding the image. Only `toRGBA()` inflates the texture, which can require hundreds of MiB for large sprites. The resolver accepts original PNGs up to 64 MiB, 16,384 pixels per side and 67,108,864 pixels total.

## Errors, missing artwork and tests

Each error of a connection has a stable `code`, such as `SELECTION_UNAVAILABLE` with the `phase` and `reason`. On a controller connection, `await pack.status()` says why a pack has no artwork. `onError` hears of an outage once, and `onRestored` when it is over. The [consumer guide](https://github.com/solarcloud7/clusterio-graphics/blob/main/docs/consumers/integrating.md) lists the codes and states.

`AssetLibrary.connect(context)` finds the Asset Library plugin by its `assetLibraryProvider` property, whatever the plugin is called.

Test your program with `createTestLibrary({icons})` from `@solarcloud7/clusterio-asset-library/testing`. It runs the library's own code with generated pictures, so you need no double that you write yourself. The guide has [a complete test](https://github.com/solarcloud7/clusterio-graphics/blob/main/docs/consumers/integrating.md#test-your-program).

## Machine bodies offline

`@solarcloud7/clusterio-asset-library/machines` says which rectangles of which
original files make up a machine, and where they go. It works in Node and in
browsers, reads no files and knows no machine by its name. Give it a resolved
prototype from the same pack as your textures.

```js
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

// `drawLayer` is yours: cut `region` out of the file `filename`, multiply it by `tint`, and draw it with `blend`
// at x and y, `width` by `height` pixels large. These layers come from back to front.
export function drawMachine(prototype, drawLayer) {
  const {layers, gaps, bounds} = machinePicture(prototype, {direction: 4});
  for (const {path, reason} of gaps) console.warn("Missing in the picture:", path, reason);
  if (!bounds) return;
  for (const layer of layers) {
    // The game picks this color while it runs, such as red or green for a lamp. In white it would be wrong.
    const color = layer.applyTint ?? layer.recipeTint ?? layer.moduleTint;
    if (color) console.warn("Left out without its color:", layer.path, color);
    else drawLayer(layer, bounds.anchorX + layer.x, bounds.anchorY + layer.y);
  }
  return {width: bounds.width, height: bounds.height};
}
```

To draw on a map, add `x` and `y` to the centre of the entity instead.
If you leave out layers, `pictureBounds(layers)` gives the size of the rest.

Every texture of the prototype ends up in exactly one place:

- `layers` are drawn. Each has a `role`, a word from the same list as for belts
  and pipes. You get `body` and `glow`, the ordinary artwork. Ask for more with
  `roles: ["body", "glow", "shadow"]`. The game draws a `glow` once more as a light.
  Only `body` and `glow` are in drawing order. Factorio doesn't document where it
  draws a shadow or light among them, so place those yourself.
- `excluded` are known parts that this picture doesn't show, such as a frozen
  patch, another direction or a pipe connection.
- `gaps` are parts that couldn't be selected, also unknown ones from a mod. The
  layers beside them stay usable. The picture is complete when `gaps` is empty.

Each entry has a `path`, which is a place in the prototype and not a file, and a
`reason`. `exclusionReasons` and `gapReasons` list all reasons. Later versions can
add some. An invalid or misspelled option, or a graphics set
that doesn't exist, returns no layers, and `gaps` only says why.

| Option | Meaning |
| --- | --- |
| `direction` | 0 north (default), 4 east, 8 south or 12 west |
| `pixelsPerTile` | The size of the output. The default is 64, like most original pictures |
| `frame` | Steps since the start of the animation, from 0. Each layer starts over after its own `frames` steps |
| `active` | `true` shows the running instead of the idle animation. Effects such as smoke and fire stay excluded |
| `state`, `waypoint` | A visual state by its name, and a stop of a drill's head. The default is the first one |
| `wet`, `flipped` | `true` selects another graphics set of the prototype: `wet_mining_graphics_set`, `graphics_set_flipped` or `wet_mining_graphics_set_flipped`. Check that it exists first, because most machines have no flipped set and mirroring the picture would be wrong |
| `enabledVisuals` | Names of optional parts to show, such as the pipes of a foundry |
| `connections` | What each pipe connection leads to. See [pipe connections](#pipe-connections) |

To draw other things between the layers, see [several entities](#draw-several-entities).
`renderLayers` is Factorio's own list from back to front.

Colors that depend on the game stay yours. A layer with `applyTint`, `recipeTint` or
`moduleTint` is finished only when you multiply it by that color too:

| Field | Where the color comes from |
| --- | --- |
| `applyTint: "status"` | `status_colors` in the same graphics set of the prototype, such as `idle` or `working` |
| Other `applyTint` | The ore, the fluid or the visual state, as its name says |
| `recipeTint` | `crafting_machine_tint` of the recipe |
| `moduleTint` | `beacon_tint` of the installed module. Without a module it is `no_modules_tint` of the graphics set. Its default is "no color", so leave the layer out then |

`runtimeTint` marks the color of the player or force, and `tintAsOverlay` says how to
apply it. Machines are at rest: the doors of a silo are
closed and the slots of a beacon are empty. The crane of an agricultural tower is a
gap, because the game places its parts in three dimensions.

In a browser without a bundler, serve `machines/`, `images/layers.js` and
`pipes/index.js` from the same folders as in this package.

### Pipe connections

With the option `connections`, a picture also has the pipe ends and covers of the
machine. Storage tanks, underground pipes, pumps and valves need it for any picture.
Ask twice: the first answer says where the connections are, and the second one draws them.

```js
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

// `isConnected` is yours. It says whether a neighbour on `target` connects to this side of the machine.
export function connectedMachine(prototype, options, isConnected) {
  const {connections} = machinePicture(prototype, {...options, connections: {}});
  const states = connections.map(({path, side, target}) => [path, isConnected(side, target) ? "connected" : "open"]);
  return machinePicture(prototype, {...options, connections: Object.fromEntries(states)});
}
```

Each connection has a `path`, its `type`, the `side` it leads to, its own tile as
`position` and the next tile outside as `target`. Both are in tiles from the centre of
the entity, already turned by `direction` and mirrored by `flipped`. An `underground`
connection leads to a partner further away on that line.

| State | Meaning |
| --- | --- |
| `connected` | A neighbour is connected here |
| `open` | Nothing is connected |
| `unused` | The machine doesn't have this connection now: the recipe has no use for it, or a drill is on dry ore. A machine without a recipe has all its connections, unless the prototype sets `fluid_boxes_off_when_no_fluid_recipe` |

If the game tells you the connections of an entity, use that. Two neighbours can also
stay apart because of their fluids or connection categories. A connection that you
leave out is a gap when it changes the picture. A misspelled state returns no layers.

Layers of a pipe end or cover have the `path` of their `connection`. The parts that
`enable_working_visualisations` names are switched on for you.

These stay gaps: the window, the fluid and the flow of a tank or pump, and the
parts between two fusion reactors. The connections of heat pipes stay in `excluded`.
Pictures of a pipe itself come from `pipePicture`.

### Draw several entities

`drawingOrder` sorts everything on a map from back to front. Give it each layer with
the position of its entity.

```js
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";

// Each entity has its position in tiles and its layers.
export const sortScene = entities =>
  entities.flatMap(({x, y, layers}) => layers.map(layer => ({x, y, layer}))).sort(drawingOrder);
```

It compares, in this order:

1. `renderLayer`
2. the y of the entity plus `depth`. The larger one is in front
3. the x of the entity. The larger one is in front
4. `secondaryDrawOrder`

Equal parts keep their order, so pass the layers of an entity as they came. Use the
centre of the entity, which is its position in the game. `depth` is the y of its own
tile for a pipe cover, and 0 for everything else.

A pipe is `{renderLayer: "object"}`. Rails name theirs in `pictures.render_layers` of
the prototype. `beltParts` gives none, so choose one for a belt. An unknown render
layer throws a `TypeError`. The order is for ordinary artwork, not for shadows and lights.

### What is certain about connections and the order

Factorio documents the render layers, and that `secondary_draw_order` counts for parts
of one layer in one position. A saved picture of the game shows two more things. The
south is in front of the north. Among pipes, the one with the larger x is in front,
also when it was built first.

The library follows these rules too, but no saved picture proves them:

- The y comes before the x, and the x before `secondaryDrawOrder`.
- A machine counts with its centre, whatever its size.
- A cover is sorted at the y of its own tile and at the x of its machine.
- A cover is in the layer `object`, whatever the `render_layer` of its fluid box.
- A flipped machine mirrors its connections about the line along which it faces.
- Only crafting machines have covers on `unused` connections. With
  `fluid_boxes_off_when_no_fluid_recipe`, they have none while no connection is in use,
  also with a recipe that needs no fluid. Factorio's documentation says that the flag
  does nothing once a recipe is set.
- Pipes ignore their own covers.
- `draw_only_when_connected` hides the pipe end of an open connection, but not its cover.

Belts, rails, trains, and parts with a position of their own in
`working_visualisations` weren't compared.

## Locomotives and wagons offline

`@solarcloud7/clusterio-asset-library/vehicles` does the same for locomotives and
for cargo, fluid and artillery wagons, also those of mods. You know where a train
is. The library knows which pictures it has there and where its wheels and its
cannon go.

```js
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

// `position` and `drawData` are `position` and `draw_data` of a vehicle's `LuaEntity`. `drawLayer` is yours, as for machines.
export function drawTrain(vehicles, drawLayer) {
  const parts = vehicles.flatMap(({prototype, position: {x, y}, drawData, elevated, color}) => {
    const {orientation, slope, height, position} = drawData;
    const wheels = slope ? rampWheels(prototype, {orientation, slope, height}) : undefined;
    const {layers, gaps} = vehiclePicture(prototype, {orientation, slope, wheels, elevated});
    for (const {path, reason} of gaps) console.warn("Missing in the picture:", path, reason);
    return layers.map(layer => ({x, y, layer, at: position, color: layer.runtimeTint ? color : undefined}));
  });
  // Every wheel comes before every body, so sort the whole train and not each vehicle.
  for (const {layer, at, color} of parts.sort(drawingOrder)) drawLayer(layer, at.x * 64 + layer.x, at.y * 64 + layer.y, color);
}
```

`layers`, `excluded`, `gaps`, `bounds` and the colors are as for machines. `bounds`
and all positions belong to `draw_data.position`. The game has already moved that
position up by the height of the track, and along the track by an amount that depends
on `vertical_selection_shift`. So draw at `draw_data.position`, and use the position of
the entity only for `drawingOrder`.
`x` and `y` are whole pixels, so together with a position between two pixels they can
be one off. For the game's own pixel, add `shift`, the middle of the layer in tiles, to
the position, subtract half the size, and round only the result.
`vehicleGapReasons` lists all reasons for a gap.

Each layer also says what it is in `part`: `wheels`, `body`, `mask` for the part that
gets the color of the train, `cannon-barrel`, `cannon-base` or `lights`.

| Option | Meaning |
| --- | --- |
| `orientation` | Where the front points, from 0 to 1: 0 north, 0.25 east |
| `slope` | The height that the vehicle gains for each tile, positive when its front is higher. The default is 0 |
| `wheels` | The slope and height of the front and then the back wheels. Without them, a vehicle on a slope has no wheels and a gap |
| `elevated` | `true` for the raised level. It changes only `renderLayer` |
| `pixelsPerTile`, `roles` | As for machines |

With a service, `snapshot.getVehicles()` returns the prototype and the original files of
every vehicle of a pack in one answer. Pass that prototype to these functions.

A thousand locomotives use the same pictures. `vehicleCells(prototype)` lists each of
them once, so you can prepare them all. The layer shows
`cells[layer.picture.index]` of the sheet with the same `path`.

The library knows wheels, cannons and ramps only in exactly the four main directions,
because the game's pictures for ramps show no others. If your `orientation` can be off
by a calculation error, such as 0.2501, round it first. Otherwise a train loses its
wheels and cannon, and on a slope also its body. `gaps` names each missing part with
`unsupported-heading`.

`rampWheels` calculates `wheels` for the game's rail ramp. It returns `undefined` for a
height and slope that no vehicle can have there. For another track, give your own
`wheels`. A height alone never changes a picture.

The definitions of the game don't say everything. This was measured in pictures and
data of Factorio 2.1.25:

- On a rail ramp, the track climbs 3 tiles over a length of 14, along a cosine. Of 105
  wheels on ramps, 99 had the same picture as in the game and 6 the one next to it.
- Wheels are 0.25 tiles higher when a train points east or west. When it points north or
  south, they are closer together by a factor of 0.866. All vehicles that were measured
  have a `joint_distance` of 4, so other distances are assumed to behave the same.
- Between two pictures of a level body, the game cuts off instead of rounding. That
  comes from one wagon on a diagonal track.
- A cannon rests, points forward and has its barrel pulled back, as
  `cannon_parking_frame_count` says. The doors of a wagon are closed.
- `renderLayer` and `secondaryDrawOrder`. It isn't certain which of two coupled wagons is
  in front. `drawingOrder` puts the southern or eastern one there.

These are gaps: the wheels and the cannon between the four main directions, such as on a
curve, and shadows on a ramp or on the raised level. The only picture of wheels on a
diagonal track didn't confirm the calculated places. The others were never compared
with the game. On a curve you still get the body.

In a browser without a bundler, serve `vehicles/`, `machines/`, `images/layers.js` and
`pipes/index.js` from the same folders as in this package.

## Ground rail bodies

Use a direct service snapshot to build a static rail catalog. The first explicit
profile request can run Factorio once. Save the returned JSON with the revision's
frame table and verify their hashes together before using them offline.

```js
import {groundColumns, profileGap, uniformColumns} from "@solarcloud7/clusterio-asset-library/rails";

const snapshot = await client.forPack(selection).snapshot();
const profile = await snapshot.railProfile();
const problem = profileGap(profile);
if (problem) throw new Error(problem.reason);
const saved = JSON.stringify(profile);

// This part also runs offline in a browser with just rails/index.js and the saved data.
const at = {type: "straight-rail", name: "straight-rail", direction: 8, x: -47, y: -47};
const choice = groundColumns(JSON.parse(saved), at);
if ("reason" in choice) throw new Error(choice.reason);

// Online builders can request just the chosen body, or enumerate the distinct frames.
const query = columns1 => ({kind: "sprite", type: at.type, name: at.name,
  state: {direction: at.direction, columns1}});
const [body] = await snapshot.batch([query(choice.columns1)]);
const row = profile.rows.find(r => r.name === at.name && r.direction === at.direction);
const frames = await snapshot.batch(Array.from({length: row.count}, (_, i) => query(uniformColumns(i + 1))));
```

Check each result's `gaps` before using it. Index layers by `bodyDirection`, piece
and one-based column. Keep the original heading for the placement. A mod can
supply its own reverse picture. Identical pixels may have different shifts.

An explicit record supplies all five columns independently, including metals
and backplates. Pass only `direction` and `columns1` in its state. It needs no
measurement or coordinates. Legacy `variation` is zero-based. Body results
cover the requested five pieces only. Whole-family checks also report
unsupported attachments such as endings and fences.

### Elevated rails offline

Serve the standalone `./rails/elevated` export alongside the viewer. Use the
prototype **type** for geometry and the exact pack's **name** for artwork.
During catalog preparation, call `deckPictures` for each canonical direction.
The frame callback takes a sheet, a one-based spatial column and the column
count. Return a single handle per strip. Use `transitionPictures` for supports
and ramps. Compose each requested visible layer list at its position, split
at `cutY` in tiles before trimming, and return lower and upper handle lists.
The supported 2.1.25 layer layout is checked during preparation. A rejected
layout must not be published as covered.

Cache those tables by pack revision. At draw time supply `selectDeck` with
the two known connections and a relative same-layer track lookup by type.
Return `undefined` from the lookup when side-track coverage is incomplete.
`selectTransition` uses downhill then uphill connectivity. Unknown connections
produce no selection. A support requires no connections.

The default is the settled scene after redraw. For a first-draw preview,
pass a final `{mode: "first-draw", earlier: [true, false]}` argument to
`fenceSections`, `selectDeck`, `rampFenceEnd` or `selectTransition`. Both
connection pairs are front then back. Pass the full physical connections
and query the full elevated neighbourhood in either mode. For each end,
set `earlier` if any connected neighbour drew earlier. For a blueprint use
smaller world Y, then smaller X for a tie. An unknown pair or an earlier
neighbour on a disconnected end gives no selection. The same crossing and
turnout geometry applies in both modes. A perpendicular track through the
centre clears the fences. An adjacent segment can still have a short cap.

Only the fences depend on earlier visibility. For example, a ramp joined
at both ends with just its downhill neighbour drawn uses fence end 4 on
both sides and has no buffers. After redraw it uses end 2 and still has
no buffers. `rampFenceEnd(connected, options)` gives that one-based index
without preparing artwork. `fenceSections` returns the two sides in spatial
column order. Both helpers are independent of the pack's render passes.
Keep off-grid clipping in the preview application. Reuse the same artwork
tables across modes. If caching selections, include the mode, connections,
earlier flags and relevant nearby tracks.

Keep the returned lists in order. Draw ramp rear before ground trains, object
and supports after them, upper between deck structure and plates, back before
metal, high between fence and foreground, and near after elevated trains.
The application owns topology, moving objects, resolution and final drawing.
This offline export does not change service attachment coverage.

## Rail and chain signals offline

`@solarcloud7/clusterio-asset-library/rails/signals` is a standalone ES module
for daylight drawing. Build one table per pack revision, prototype name and
rail layer (0 ground, 1 elevated). Use the prototype's type, including for
renamed signals.

```js
import {signalPictures, signalSites, selectSignal} from "@solarcloud7/clusterio-asset-library/rails/signals";

const table = await signalPictures(prototype.type, prototype, layer, render);
const candidates = signalSites(ends);
// Match candidates from nearby rails to the signal before selecting a frame.
const passes = selectSignal(table, {x, y, direction, layer, turns, color});
```

`render({layers, index, columns, offset, role, renderLayer})` returns a
non-null JSON handle for each distinct draw. Use the zero-based frame index
and each sprite's own `line_length ?? columns` and shift. Add the tile offset
once, including its elevation. Save the table with the matching artwork.
Unsupported layouts throw `RangeError`. Shadow, light and glow layers are
excluded.

Supply two physical rail ends as `[dx, dy, heading, layer]` relative to the
rail centre in tiles. Translate the four candidate sites to world coordinates
and match position, direction (0–15) and layer. Pass one turn per linked rail.
Use `[]` for a confirmed detached signal, which draws only the housing.
Omit `turns` for unknown links and `color` for stale or missing observations.
Regular signals support red, yellow and green. Chain signals also support blue.
Missing evidence returns `undefined` so the application can fall back. The
application places the returned handle lists in their named render passes.

For scene records, `signalAlignment({x, y, direction, turns})` returns
`alignmentOffset0` (0–11 within the heading) and `alignmentIndex0` (0–191 in
the full table). Service sprite requests use the offset as `state.alignment`.
