# Set up the Clusterio Asset Library plugin

An administrator selects one default mod pack in Clusterio. The controller publishes a single verified index under `<controller.database_directory>/graphics/principal/`. The host caches definitions and rendered images across pack changes.

![The controller sends versions and settings. The host verifies sources and returns an index and missing PNGs.](images/build-host.svg)

## Setup

1. With Node 24, run `pnpm install --frozen-lockfile` and `pnpm --filter @solarcloud7/clusterio-graphics build`. Use this workspace’s matching plugin and dependency versions on the controller, build host and CLI.
2. Register the absolute `packages/plugin` path as `graphics` in their plugin lists and restart the affected processes. Grant operators `graphics.manage` to inspect status and request rebuilds.
3. On one trusted host set `graphics.data_directory` to the full matching client’s `data` folder. Keep the sibling `doc-html/runtime-api.json` and executable available. `graphics.executable` can override the binary path. Other hosts and game servers can remain headless.
4. Give that host a private writable `graphics.cache_directory` (default `graphics-cache`) and disposable working space. The host uses Clusterio’s mod service to fetch enabled external archives into `host.mods_directory`. Supply trusted mods. Factorio executes their data stage. Use a restricted account and configure network isolation as required by your environment.
5. Set `graphics.host_id` on the controller to the build host’s numeric ID. For a partial pack version such as `2.1`, also set `graphics.game_version` to an exact matching version such as `2.1.25`. An exact version on the pack already pins the build. Select the controller’s **Default Mod Pack**.

## What runs

The controller checks the default on startup, pack and mod updates, configuration changes and host reconnection. It resolves enabled mod versions and archive checksums from the pack and mod store. It serializes startup settings with Clusterio’s mod pack serializer. Runtime settings, disabled mods, titles and per-instance exceptions do not trigger new work.

On a cache miss the host runs [Factorio offline](definitions.md) in a temporary directory. It records the original prototype dump, resolves icon layers and renders each distinct recipe once. The controller checks the input identity, index and image files before switching the index atomically. Only missing or damaged images cross the connection. The original textures stay with the game files.

Repeated reads use the published catalog. A forced build checks the source files and reuses unchanged [definitions and artwork](reuse.md). Changing the default revokes the prior selection immediately. A different instance assignment gets no catalog. The configured default describes intended inputs. A running instance might still need a restart.

## Check a pack

Replace 42 with the default pack ID.

```sh
clusterioctl graphics status 42
clusterioctl graphics rebuild 42
```

`ready` with `available: true` means the catalog is published. An offline host leaves new work waiting. A failed replacement of the same revision can leave the last verified publication available. A changed revision cannot inherit the old one. Missing pins, mismatched files or a failed dump require fixing the reported input. Use rebuild after changing local files without a version change. Clearing `graphics.host_id` disables publication.

The controller accepts a descriptor up to 192 KiB and an index up to 32 MiB. A catalog can contain up to 65,536 images, 320 MiB of encoded PNGs and 67,108,864 pixels in total. Use a local filesystem supporting hard links for the controller’s staging directory. Keep old immutable PNGs while readers use them. There is no automatic cache eviction.

## Verify independence

Begin with a new default pack, an empty private cache and no instance export. Check the controller status, request an icon, then rebuild. The second build should render zero unchanged recipes and transfer zero new images. Change the default and confirm the earlier snapshot is stale. The [real client test](../packages/plugin/test/real-principal.mjs) automates that sequence.

Running Clusterio’s own export separately can still render overlapping artwork for Clusterio views. The library never invokes or intercepts that operation.
