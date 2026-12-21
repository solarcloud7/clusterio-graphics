# Blueprint renderers • signals and original textures

[Consumer guides](README.md) · [TypeScript API](../../packages/asset-library/index.d.ts)

**Integration example for Factograph or another native renderer.** A blueprint book can show an asteroid chunk on its cover while the selected blueprint contains a row of machines. Changing the cover leaves the factory layout untouched.

![Two independent paths. Cover slots use named signal icons. Placed machines and belts use prototype layers and complete textures.](../images/blueprint-rendering.svg)

Use the same Factorio version, enabled mods and startup settings for both paths. The renderer can work offline with the exported prototypes and matching files.

| Blueprint element | Asset Library input | Renderer responsibility |
| --- | --- | --- |
| Blueprint or book icon | `pack.getSignalIcon(icon.signal)` | Place the image in slot `icon.index` |
| Quality badge | `pack.getIcon({type: "quality", name: "legendary"})` | Select the quality and place the overlay |
| Placed assembler | `sources.getTexture(layer.filename)` | Choose direction, frame, shift, scale and shadow |
| Connected rail or belt | Original layer PNGs | Resolve neighbors and draw connected segments in order |

## Draw the cover

Each [blueprint icon](https://lua-api.factorio.com/latest/concepts/BlueprintSignalIcon.html) has a slot from 1 to 4 and a nested signal. Pass the signal to an [open reader](integrating.md#read-a-finished-catalog). Keep the slot number even if another slot has no artwork.

```js
const icon = {index: 1, signal: {type: "asteroid-chunk", name: "metallic-asteroid-chunk"}};
const image = await pack.getSignalIcon(icon.signal);
if (image) drawSlot(icon.index, await image.toPNG());
else drawLabel(icon.index, icon.signal.name);
```

The reader handles all eight [signal types](https://lua-api.factorio.com/latest/concepts/SignalIDType.html) when the pack supplies artwork.

| Signal | What the reader looks up |
| --- | --- |
| `item` or omitted type | An item, even if a fluid or asteroid chunk shares its name |
| `virtual` | The `virtual-signal` category |
| `entity`, `space-location` | A unique name across concrete types, including machines and planets respectively |
| `fluid`, `recipe`, `asteroid-chunk`, `quality` | The corresponding category |

A [signal’s quality](https://lua-api.factorio.com/latest/concepts/SignalID.html) is separate from its type. For a legendary item, read the base item and use `getIcon({type: "quality", name: "legendary"})` for the overlay. A signal with `type: "quality"` returns the quality icon itself.

Asteroid chunk icons use up to 64 × 64 px in the enhanced catalog. [Update readers before rebuilding](../graphics.md#icon-sizes) to add them to an existing catalog. A standard sheet can supply a 32 px icon only if its metadata includes that category. Missing or ambiguous matches return `undefined`.

## Keep the entire texture for the scene

Select one blueprint from the book. Use its entities and tiles to find the matching prototypes. This example takes layers already resolved to individual filenames. Keep the resolver open for the whole build so ZIPs can reuse their indexes.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export async function drawLayers(roots, layers, draw, missing) {
  const sources = await AssetLibrary.openSources(roots);
  try {
    for (const layer of layers) {
      const image = await sources.getTexture(layer.filename);
      if (image) await draw(await image.toPNG(), layer);
      else missing(layer.filename);
    }
  } finally {
    await sources.close();
  }
}
```

A machine’s inventory icon can come from a different file than its in-world sprite. The renderer uses the prototype to select the rectangle for each facing. The Asset Library handles file access, including reading layers from a versioned mod ZIP.

## What to verify

- **Library contract.** The [consumer tests](../../test/contracts.test.js) exercise all eight signal types, same-name collisions and full texture reads with generated artwork.
- **Renderer accuracy.** Compare the same blueprint and mod pack with a Factorio capture at the same scale. Check facing, frame, connections, shadows and layer order. A successful texture lookup alone cannot establish scene accuracy.
