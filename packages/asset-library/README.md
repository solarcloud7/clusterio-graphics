# Clusterio Asset Library

Use one Node.js package to read Factorio icons, keep original sprite frames or build a reusable catalog of individual icons. Requires Node 24 or newer. No game assets are included.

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
| Clusterio controller plugin context | `await AssetLibrary.connect(context)` | Select `principal()` and close the connection on shutdown |
| Directory with `catalog.json` and PNG files | `await AssetLibrary.openCatalog({directory, packId, revision})` | Enhanced icons capped at 64 or 128 px |
| Trusted game directories or mod ZIPs keyed by mod name | `await AssetLibrary.openSources(roots)` | Call `getTexture(filename)` for an original PNG and `close()` when done |
| Full client, exact mod pins and startup settings | `await AssetLibrary.buildFromGame({directory, packId, game, mods, roots, settings, cacheDirectory})` | Resolve definitions offline and reuse unchanged individual icons |
| Same inputs without a publication | `await AssetLibrary.resolveDefinitions({directory, game, mods, roots, settings})` | Resolved prototypes, identity and verified dump path |

`getIcon({type, name})` selects a concrete prototype. `getIcon({category, name})` requires a unique match. Missing artwork returns `undefined`. An image exposes `width`, `height` and `source` immediately. Each `await image.toPNG()` or `await image.toRGBA()` returns a fresh Buffer.

Controller reads use only the default pack’s publication. Scoped requests through `forPack(id)` and `forInstance(id)` get no icons for a different pack. Read `snapshot.definitionIdentity` for the exact game, enabled mods and checksums. Without a publication, the inventory is empty. For a batch, take `await pack.snapshot()` and call `snapshot.assertCurrent()` just before using an asynchronous result.

The optional Clusterio plugin builds enhanced catalogs and transfers them to the controller. File readers work independently of Clusterio. Only building requires the optional Sharp dependency. Reading a published catalog needs no Factorio installation.

Original textures keep their full frame layout. Request dimensions or PNG bytes without decoding the image. Only `toRGBA()` inflates the texture, which can require hundreds of MiB for large sprites. The resolver accepts original PNGs up to 64 MiB, 16,384 pixels per side and 67,108,864 pixels total.
