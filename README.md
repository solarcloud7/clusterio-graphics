# Clusterio Asset Library

**Build once. Share across every Clusterio application.**

Clusterio Asset Library gives bots, dashboards and renderers a shared way to read Factorio icons and original textures. A bot can request `planet/nauvis` from the same catalog a dashboard uses. A map builder can read a vehicle’s full sprite sheet offline.

Use [one Node.js package](packages/asset-library/README.md) for icons and textures. The [optional plugin](docs/clusterio.md) builds and distributes enhanced catalogs when mod packs change.

**[Consumer guides](docs/consumers/README.md)** · [How it extends Clusterio](docs/graphics.md) · [Build host and file transfer](docs/clusterio.md) · [Measurements](docs/review.md) · [Tests](#run-the-ci-checks)

## Do I need the Asset Library?

![Both exports render original artwork. Clusterio provides 32 px icons. The optional Asset Library adds icons up to 64 or 128 px while keeping the standard sheet available.](docs/images/export-comparison.svg)

| If you need… | Start here |
| --- | --- |
| Standard 32 px icons, names and prototype data | Keep using [Clusterio’s export](docs/graphics.md#doesnt-clusterio-already-export-icons). |
| A named icon, a larger preview or an inventory of available art | Use the [catalog reader](docs/consumers/integrating.md). It also reads Clusterio’s standard sheet. |
| Automatic catalog builds when packs change | Enable the [optional plugin](docs/clusterio.md) on the controller and a designated host. |
| Original frames, layers and shadows for a renderer | Use the [texture reader](docs/consumers/atlas.md) in your build tools. |

**Keep your headless servers.** Only the machine building from original game art needs access to matching client data. Reading finished catalogs needs no game installation. The plugin writes its own index and PNGs alongside the standard export. Existing Clusterio views keep using their ordinary assets.

### Names in code and configuration

| Component | Identifier |
| --- | --- |
| Clusterio Asset Library plugin | `graphics` in the plugin registry, `graphics.*` in configuration and `clusterioctl graphics` on the command line |
| Node.js library | `@solarcloud7/clusterio-asset-library` |

## Shared API

[Choose an image source](docs/consumers/README.md#which-path-fits) or [see how automatic selection works](docs/consumers/integrating.md#select-an-image). The same lookup works on a cluster with only standard sheets.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export async function start(context) {
  const assets = await AssetLibrary.connect(context);
  return {
    async location(instanceId, name) {
      const image = await assets.forInstance(instanceId).getIcon({category: "space-location", name});
      if (image) return {width: image.width, height: image.height, png: await image.toPNG()};
    },
    close: () => assets.close(),
  };
}
```

The library follows the instance’s configured pack. It chooses enhanced artwork when available and otherwise uses the same pack’s standard icon. To request only a 32 px tile, include `source: "standard"`. Use `{type: "planet", name}` for an exact prototype or `{category: "space-location", name}` for a unique match. Missing or ambiguous artwork returns `undefined`.

[Try a generated example](docs/consumers/integrating.md#try-a-lookup-without-factorio) or see [how to select a pack, pin a snapshot and read raw pixels](docs/consumers/integrating.md).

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
    "recycler": "client/data/recycler",
    "example": "mods/example_1.0.0.zip"
  }
}
```

```sh
pnpm export-pack .local/pack.json .local/catalog
```

Include only the built-ins and mods used by this export. Give each pack its own directory and run one writer at a time. The exporter builds every category listed in the [category table](docs/graphics.md#icon-sizes), skips prototypes without an icon definition, and falls back to ordinary icons if starmap art is absent. A required missing layer fails the build. Only a complete job replaces `catalog.json`. Older content-addressed PNGs remain for active readers.

## Run the CI checks

The [CI workflow](.github/workflows/ci.yml) runs on pull requests, pushes to `main` and manual dispatch. To reproduce it, use Node 24.22.3, pnpm 11.25.0 and `tar` from the repository root. The syntax command uses Bash.

```sh
pnpm install --frozen-lockfile
git ls-files -z -- '*.js' '*.mjs' | xargs -0 -n1 node --check
pnpm test
pnpm run test:package
```

- **test** checks JavaScript syntax, TypeScript usage, image selection, original textures, Clusterio transport and the generated [Chat Relay fixture](docs/chat-relay.md#shared-synthetic-fixture). The fixture must regenerate byte for byte.
- **package** builds the web bundle and packs the library and private plugin. It checks the tarball contents and dependency versions, then loads the web bundle and runs Clusterio discovery and fixture tests against the unpacked files in a temporary workspace.

Both jobs use generated artwork and the frozen lockfile. After installation the checks run offline, without another checkout, Factorio, Docker or live services. The package check retains the tested library tarball and its checksums under `dist/asset-library/`. See [staged npm releases](docs/publishing.md) for first registration, approvals and recovery.
