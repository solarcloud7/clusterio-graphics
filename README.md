# Clusterio Graphics

Export Factorio prototype icons to PNG sheets and look them up by type and name. The Node library also reads original textures from installed game directories and mod archives.

[Clusterio setup](docs/clusterio.md) · [Choosing artwork by consumer](docs/graphics.md) · [Chat Relay contract](docs/chat-relay.md) · [Measurements](docs/review.md)

## Run the tests

Use Node 24 and pnpm 11.25.0 from the repository root. Fixtures are generated in temporary directories. These tests require no Factorio installation, Docker, database or network after installation.

```sh
pnpm install --frozen-lockfile
pnpm test
```

## Export an entire mod pack

Use exported `defines.json` and `prototypes.json` from the same Clusterio revision. Create a local `.local/pack.json`. Paths resolve relative to that file. Supply a root for every referenced mod, including built-in mods. Roots can be directories or versioned mod ZIP files. The operator must select matching graphics and an immutable revision identifying the inputs. The offline tool cannot verify those versions against a running cluster.

```json
{
  "packId": 42,
  "revision": "example-pack-export-1",
  "defines": "defines.json",
  "prototypes": "prototypes.json",
  "roots": {
    "core": "client/data/core",
    "base": "client/data/base",
    "space-age": "client/data/space-age",
    "quality": "client/data/quality",
    "elevated-rails": "client/data/elevated-rails",
    "example": "mods/example_1.0.0.zip"
  }
}
```

```sh
pnpm export-pack .local/pack.json .local/catalog
```

Give each pack its own directory and run one writer at a time. The exporter builds every category listed in the [category table](docs/graphics.md), skips prototypes without an icon definition, and falls back to ordinary icons if starmap art is absent. A required missing layer fails the build. Only a complete job replaces `catalog.json`. Older content-addressed PNGs remain for active readers.

## Shared APIs

```js
import { openCatalog } from "@solarcloud7/graphics-catalog";

const icons = await openCatalog(".local/catalog", {
  packId: 42, revision: "example-pack-export-1",
});
const planet = icons.getIcon("planet", "nauvis");
const marker = icons.getIcon("spider-vehicle", "spidertron");
const signal = icons.getSignalIcon({ type: "virtual", name: "signal-A" });
const locations = [...icons.listIcons("space-location")];
const pixels = icons.getPixels("item", "iron-plate");
const inventory = icons.inventoryV1(["item", "quality", "space-location"]);
```

`getIcon` and `getSignalIcon` return `{ width, height, png }`. `getPixels` returns a fresh RGBA buffer in `{ width, height, data }`. Missing tiles return `undefined`. `listIcons` enumerates concrete `{type, name}` pairs in a category without encoding tiles.

`inventoryV1` returns one `{category, type, name, digest}` row per unambiguous name. An item and a tool named `gear` remain available by concrete type. `getCategoryIcon("item", "gear")` returns `undefined` when both exist. The [standalone core](packages/catalog/core.js) shares the visual digest, category filtering and legacy crops with consumers that have no Graphics installation.

The reader rejects mismatched packs, revisions, corrupt hashes and invalid geometry. Pass an optional `fingerprint` in the scope to require a specific index. Reuse the decoded reader until the publication changes. Consumers can use `openLegacy(metadata, pngBuffer)` for the same pack’s existing 32 px assets.

For offline renderers that need an original PNG, import `openSources` from `@solarcloud7/graphics-exporter/sources`. Pass an operator-defined map of absolute mod roots. Restrict requests to references from the selected prototype set and close the source after the build.

```js
import { openSources } from "@solarcloud7/graphics-exporter/sources";

const sources = openSources(roots);
try {
  const texture = await sources.readTexture(prototype.filename);
  // Pass the original texture to the renderer with its frame metadata.
} finally {
  await sources.close();
}
```

This preserves the full texture. The icon catalog contains reduced tiles. Renderers control frame selection, placement, shadows and compositing. No game artwork is distributed with this project.
