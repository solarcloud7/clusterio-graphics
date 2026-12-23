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

A service snapshot pins a revision for the whole job. It supports `getIcon`, `getSignalIcon`, `getLayers`, `getOriginal`, `batch`, `listIcons` and `getInventory`. Listing names and input identities never prepares images. Explicit inventory requests compute visual digests. A first byte request verifies the downloaded PNG, then reuses it by digest. Call `await snapshot.assertCurrent()` before acting on the current selection. It rejects on a switch or a lost connection. A render can continue on its pinned revision.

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

## Machine bodies offline

`@solarcloud7/clusterio-asset-library/machines` works offline in Node and
browsers. Serve the whole `machines/` directory together when using static
ES modules. Pass a resolved machine prototype from the same pack as
your textures. Selection reads no files, decodes no images and uses no entity
names. It returns a drawing plan for one pose.

```js
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const picture = machinePicture(prototype, {direction: 4, resolution: 2, frame: 0});
for (const {path, reason} of picture.gaps) console.warn(path, reason);
if (picture.bounds) {
  const {anchorX, anchorY} = picture.bounds;
  for (const part of picture.layers) {
    const {filename, rect, x, y, width, height} = part;
    // Queue the source crop and its destination inside a tightly packed sprite.
    queueLayer(filename, rect, {x: anchorX + x, y: anchorY + y, width, height}, part);
  }
}
```

- `direction` is 0, 4, 8 or 12, starting at north. Four-way animations can
  reuse north. A direction-specific working visual only applies on its side.
  Set `flipped: true` to select `graphics_set_flipped` or, with `wet: true`,
  `wet_mining_graphics_set_flipped`. An absent set returns a gap.
- The selector reads structure, picture, base visualisation, base animation
  and matching `always_draw` parts. A standalone top-level picture works
  without a graphics set. `state` defaults to the first declared visual state.
  `active: true` switches the base from idle to active where available and
  respects `always_draw_idle_animation`. The caller chooses both inputs.
  Pass `enabledVisuals` as an array of visual names to include optional
  `enabled_by_name` parts. These come from the pack's working visuals.
- `frame` defaults to zero and stops at each layer's last sequence entry or
  cell. Authored sequence values start at one. The returned frame is zero-based
  across sheets or stripes and `rect` is local to the selected file. The caller controls
  timing. Drills use a stopped `waypoint` (zero by default). Set `wet: true`
  to request the wet graphics set explicitly.
- `shift` combines authored positions in tiles. Output coordinates already
  include scale and shift at `32 * resolution` pixels per tile (default 64).
  For a world draw, add `x` and `y` directly to the entity centre. For a
  packed image, use the bounds and anchor as above.
- Layers retain source order and carry render layer, secondary draw order,
  shadow and tint inputs. The application supplies runtime colours, recipe,
  activity and connectivity, orders the draws and composites the crops.
  Shadows are opt-in with `includeShadows: true`.

The selector also reads lab and generator animations, boiler patches,
reactor bases, empty beacon sockets, directional fusion generators, pump
glass, thruster backing, collector underbodies and parked silo assemblies.
It honours explicit generator directions before reusing the opposite view
on two-direction generators. Silo launch and delivery parts stay parked
at frame zero. Tower bases remain usable with an explicit crane geometry
gap. The application determines visibility of lower collector art at the
platform edge and supplies occupied modules and moving machinery.

`excluded` identifies parts outside the selected pose, such as lights,
reflections, ground effects and transition-only visuals. Pipe covers and
connections are outside the body. `gaps` identifies unsupported or malformed
parts, including unknown prototype art, unsupported rotations and effects. Usable
siblings remain available. Bounds are null when no layer was selected.
There is no icon fallback. Validate the crops against the actual sheets when
loading the images.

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
