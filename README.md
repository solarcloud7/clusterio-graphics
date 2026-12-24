# Factorio Asset Library

Give Chat Relay, Atlas, Factograph and standalone tools the original Factorio artwork, resolved icons and prepared layers they need. One independent service retains the source files, resolves each pack's definitions with Factorio, and shares image work across all connected clients. Clusterio supplies pack selections through an optional controller plugin.

Start with the [architecture overview](docs/architecture/README.md#what-runs-where) or follow an asset through the [diagram guide](docs/architecture/diagrams.md).

| Workspace | Responsibility |
|---|---|
| [service](packages/service) | Private server, source registration, storage, definitions, coverage, frame selection and image processing |
| [asset-library](packages/asset-library) | The single public npm dependency, shared service client and existing offline APIs |
| [plugin](packages/plugin) | Clusterio controller integration, configuration and management commands |
| [capture](packages/capture) | Private, independent Factorio reference captures |

## Use it with Clusterio

Install the plugin on the controller and follow the steps on its [Asset Library page](docs/clusterio.md#setup). The plugin runs the library by itself, without another container.

## Run the service separately

Use Node 24 and the workspace's pinned pnpm. Run `pnpm install --frozen-lockfile`. Keep data and secrets outside the checkout. [Register a trusted full client and import a pack](docs/service.md) before starting `pnpm service serve`. Alternatively, [configure the Clusterio controller](docs/clusterio.md) to supply its selection and missing mod archives.

The service acquires all source files, even for applications nobody has installed yet. A pack is ready after at least one need has been checked and all required inputs are covered. With no checked needs it is `resolved`. A single missing layer leaves other verified artwork available. No catalog render is required for readiness.

## Use a pack from any Node application

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const client = AssetLibrary.connectService({
  url: process.env.FACTORIO_ASSET_URL,
  token: process.env.FACTORIO_ASSET_READ_TOKEN,
});
try {
  const pack = client.forPack("clusterio.default"); // Or client.principal() for "default".
  const snapshot = await pack.snapshot();
  const plate = await snapshot.getIcon({category: "item", name: "iron-plate"});
  const png = await plate?.toPNG();
  // A current-selection action needs a fresh check. An old render can finish without it.
  await snapshot.assertCurrent();
} finally {
  await client.close();
}
```

Use [batches and individual layers](docs/consumers/service.md) to keep state selection in the library. The [v1 contract](contracts/README.md) and [public types](packages/asset-library/client/remote.d.ts) cover requests, status, requirements and image metadata. The client verifies bytes on first use and caches by content identity.

## Use the cluster catalog

Existing controller consumers can continue using `await AssetLibrary.connect(context)` with the matching workspace client. Its `principal()`, `forInstance(id)` and `forPack(id)` retain the principal-only behavior and synchronous stale checks. The plugin exposes a service-backed selection. Upgrade the client and plugin together. Clusterio's own export remains independent and can still process overlapping art when separately requested.

## Export an entire mod pack

For an explicit offline compatibility build, save a file such as `.local/pack.json` with paths relative to the file. This example uses only the base game.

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

`AssetLibrary.buildFromGame` runs the same workflow in code. `AssetLibrary.resolveDefinitions` returns the resolved prototypes and dump path. Use `AssetLibrary.openSources(roots)` to read full original texture strips on a machine with the matching files. This produces a local catalog for tools that still need a file-based interchange. Service imports never invoke this command.

## Verify a candidate

- `pnpm test` checks public types, standalone operation, contracts, image work, offline compatibility and the controller path. The standalone and controller suites also run as `pnpm test:standalone` and `pnpm test:controller`.
- `pnpm run test:package` builds all four packages, loads the plugin bundle and exercises installed archives in isolation. Only the public library is a release candidate.
- `pnpm run test:browser` opens the plugin's pages and the rail rules in a real browser. Install it once from `packages/plugin` with `npx playwright install --only-shell chromium`.
- `pnpm run test:artwork /game/data` runs the [stock Space Age check](test/end-to-end/real-artwork.mjs) with Clusterio imports blocked. It imports a clean installation, checks every supported rail and signal state, compares region pixels with source files, downloads the icons and repeats the requests with a second client.
- `pnpm run test:principal /game/data` runs the [optional real-client check](packages/plugin/test/real-principal.mjs) with a clean full installation and a generated mod. It checks an icon override, an old pinned reader, original PNG bytes, processing reuse and parity with a separate ZIP-based Factorio run. Append `/mods` to test a trusted staged pack instead. Supply `mod-list.json` and the exact versions and archives of all enabled mods and dependencies.
- `CHAT_RELAY_CHECKOUT` enables the optional paired [Chat Relay checks](docs/chat-relay.md). `pnpm run test:relay` requires the trusted consumer checkout.
- [Reference capture](docs/shared-capture.md) tests rendered scenes separately. An ordinary asset lookup never starts a capture.

See [icon selection](docs/graphics.md), [consumer guides](docs/consumers/README.md) and [release checks](docs/publishing.md).
