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

### Settled elevated rails offline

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
produce no selection. A support requires no connections. These rules use the
settled scene after redraw. First-draw fences can differ.

Keep the returned lists in order. Draw ramp rear before ground trains, object
and supports after them, upper between deck structure and plates, back before
metal, high between fence and foreground, and near after elevated trains.
The application owns topology, moving objects, resolution and final drawing.
This offline export does not change service attachment coverage.
