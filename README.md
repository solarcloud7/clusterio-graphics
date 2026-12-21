# Clusterio Asset Library

Choose the cluster’s default mod pack in Clusterio. The Asset Library resolves its graphics once on a configured build host, then shares the resulting icons with controller applications. It works on a brand-new pack without an instance, Clusterio’s `export-data` command, its spritesheet or its metadata.

Clusterio manages mods and instance assignment. This workspace owns [prototype discovery](docs/definitions.md), [artwork reuse](docs/reuse.md) and [delivery](docs/clusterio.md). Consumers own presentation. The first version supports one principal pack. Instances explicitly assigned a different pack have no matching catalog. Additional packs and sprite grouping are deferred.

## Use the cluster catalog

[Configure a build host](docs/clusterio.md#setup) and use the matching library package. Keep the connection for the life of your plugin.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const connection = await AssetLibrary.connect(context);
const pack = connection.principal();
const snapshot = await pack.snapshot();
const image = await snapshot.getIcon({category: "item", name: "iron-plate"});
const png = await image?.toPNG();
snapshot.assertCurrent();
// Use png if present. Close the connection at shutdown.
```

`snapshot.definitionIdentity` identifies the resolved game build, enabled mods, settings and dump when available. `forInstance(id)` and `forPack(id)` guard scoped requests against the principal selection. Use text when artwork is unavailable. [Consumer examples](docs/consumers/README.md) cover inventory, change notifications, Chat Relay, and original multi-frame textures. [Public types](packages/asset-library/index.d.ts) describe the API.

## Export an entire mod pack

Use Node 24 and the workspace’s pinned pnpm. Run `pnpm install --frozen-lockfile`. For a standalone build, save a file such as `.local/pack.json` with paths relative to the file. This example uses only the base game.

```json
{
  "packId": 42,
  "game": "2.1.25",
  "mods": [{"name": "base", "version": "2.1.25"}],
  "roots": {"core": "/game/data/core", "base": "/game/data/base"},
  "cacheDirectory": "graphics-cache"
}
```

```sh
pnpm export-pack .local/pack.json .local/publication
```

Provide a full matching client. Include the enabled built-ins and all required mod dependencies. External entries require an exact version, a `sha1` and a ZIP path in `roots`. Optional `settings` points to a matching `mod-settings.dat`. Optional `executable` selects the client binary. The command prints the revision, resolved identity and cache statistics. Keep private game files, outputs and caches outside source control.

`AssetLibrary.buildFromGame` runs the same workflow in code. `AssetLibrary.resolveDefinitions` returns the resolved prototypes and dump path. Use `AssetLibrary.openSources(roots)` to read full original texture strips on a machine with the matching files. A controller catalog delivers individual icons. It does not distribute the original game installation.

## Verify a candidate

- `pnpm test` checks types, definitions, render reuse, captures, the provider and consumer-facing behavior.
- `pnpm run test:package` exercises packed artifacts in an isolated installation.
- Set `CHAT_RELAY_CHECKOUT` to the trusted local Chat Relay checkout and run `pnpm run test:relay` to include both plugins and the paired consumer tests.
- `pnpm run test:principal /game/data /mods` uses a real client and a staged `mod-list.json` with exact versions and archives. Use Space Age plus the Maraxsis dependencies to exercise both packs. With a built Chat Relay checkout, set `CHAT_RELAY_CHECKOUT` to include real previews and thumbnails. This [test](packages/plugin/test/real-principal.mjs) uses virtual Clusterio links, rejects reads from the export manifest and checks cold, warm and changed selections.
- Follow the [offline capture guide](docs/shared-capture.md) for the shared Atlas and Factograph reference. This separate private package captures one scene for independent consumer comparisons. An ordinary asset lookup never starts a capture.

See [how icons are selected](docs/graphics.md), [Chat Relay integration](docs/chat-relay.md) and [release checks](docs/publishing.md).
