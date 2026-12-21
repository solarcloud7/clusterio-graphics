# Blueprint renderers • signals and original textures

[Consumer guides](README.md) · [TypeScript API](../../packages/asset-library/index.d.ts)

**Integration example for Factograph or another native renderer.** Use the Clusterio Asset Library catalog for a blueprint’s signal list and the original PNGs for the scene. Both inputs must describe the same game version, mod pack and startup settings. The renderer can work offline with original prototypes, without a live map database.

| Blueprint element | Asset Library input | Renderer responsibility |
| --- | --- | --- |
| Blueprint book icon | `getSignalIcon(signal)` | Order signals and lay out the label |
| Quality badge | `getIcon({type: "quality", name: "legendary"})` | Select the quality and place the overlay |
| Placed assembler | `getTexture(layer.filename)` | Choose direction, frame, shift, scale and shadow |
| Connected rail or belt | Original layer PNGs | Resolve neighbors and draw connected segments in order |

## A book icon and a placed machine need different images

```mermaid
flowchart TD
  A["One blueprint and its matching mod pack"] --> B["Signal on a book cover"]
  A --> C["Machine placed in the scene"]
  B --> D["getSignalIcon uses the signal type and name"]
  C --> E["getTexture reads the prototype layer filename"]
  D --> F["Renderer lays out the square icon and badge"]
  E --> G["Renderer chooses frames, directions and shadows"]
  F --> H["Blueprint preview"]
  G --> H
```

## Resolve signals by namespace

Given an [open reader](integrating.md#read-a-finished-catalog), keep the blueprint signal type alongside its name. These three entries can point to different artwork.

```js
const item = await pack.getSignalIcon({name: "shared"});
const fluid = await pack.getSignalIcon({type: "fluid", name: "shared"});
const virtual = await pack.getSignalIcon({type: "virtual", name: "shared"});
```

Omitting the type means `item`. The reader maps `virtual` to `virtual-signal`. Keep the label when artwork is missing or ambiguous. The [synthetic fixture](../../test/fixtures/open-chat-relay.mjs) exercises these three names.

## Keep the entire texture for the scene

Pass roots chosen by the operator and a layer from the verified prototype export. Keep the resolver open for the whole build so ZIPs can reuse their indexes.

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

Only the renderer knows which rectangle belongs to a particular facing. A catalog crop discards the other frames. Reusing the source resolver lets the renderer focus on blueprint parsing and scene geometry.

**Acceptance check.** Render a two-frame source from a directory and a versioned ZIP. Check that the selected frame, orientation, transparency and layer order match. Verify missing textures are reported and compare the result with a game reference before replacing a rendering path.
