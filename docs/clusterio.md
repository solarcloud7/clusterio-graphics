# Running Graphics with Clusterio

Use one graphics-capable host to generate catalogs for exported mod packs. The controller stores each finished catalog in its database directory under `graphics/<pack-id>/`. Other hosts can run headless.

## Setup

1. In the workspace run `pnpm install --frozen-lockfile` and `pnpm --filter @solarcloud7/clusterio-graphics build`. The build generates Clusterio’s web manifest for the plugin settings.
2. Register the **absolute path** of `packages/plugin` as `graphics` in the controller, designated host and CLI plugin lists. Use a matching workspace checkout and installed dependencies on each machine. Restart the affected processes to load the plugin.
3. Set the host field `graphics.data_directory` to the full client’s data folder, for example `/opt/factorio-client/data`. Use the host’s existing mods directory for versioned ZIPs. Each enabled external mod needs a matching SHA-1 and built-in versions must match the exact game version. For packs that only record a partial version, see [verified legacy exports](#verified-legacy-exports).
4. Set `graphics.host_id` on the controller to the numeric Clusterio host ID. Clear it to disable builds. The controller queues exported packs on startup, host reconnection and pack changes. Packs need the standard exported defines and prototype data.
5. Grant operators the `graphics.manage` permission to check status or request an explicit rebuild.

For containers, install and build inside the target platform so Sharp can load its native dependencies. Keep the workspace links intact. If using local tarballs, build first and pack `packages/catalog`, `packages/exporter` and `packages/plugin` from the same commit. Install all three together. The plugin tarball includes the built `dist/web` manifest and assets but depends on the two private libraries. Leave client files, mod ZIPs and exports outside the packages.

## Verified legacy exports

The controller field `graphics.pack_overrides` defaults to `{}`. A Clusterio 2.1.2 pack can record `2.0` with generated `2.0.0` built-ins and no ZIP checksums even when an instance runs a newer client. Graphics cannot infer the version used to create an export from a running instance. Before opting in, independently verify the native export’s actual game version and loaded mod list. Refresh a stale export first. Compare each enabled external ZIP’s SHA-1 with its trusted controller copy.

Add one property keyed by the decimal pack ID. This example shows a verified 2.1.25 export of a legacy pack with one external mod. Replace the sample ID, asset filenames, timestamp, mod list and checksums with verified values.

```json
{
  "42": {
    "factorioVersion": "2.0",
    "game": "2.1.25",
    "defines": "defines.1111111111111111111111111111111111111111.json",
    "prototypes": "prototypes.2222222222222222222222222222222222222222.json",
    "exportedAt": "2026-10-01T12:00:00.000Z",
    "builtins": ["base", "elevated-rails", "quality", "space-age", "recycler"],
    "mods": {
      "Example": {"version": "1.2.3", "sha1": "3333333333333333333333333333333333333333"}
    }
  }
}
```

- Copy `defines` and `prototypes` verbatim from `exportManifest.assets` and `exportedAt` from the same manifest. The source `factorioVersion` must match the pack’s partial `X.Y` version and built-ins must carry its `X.Y.0` placeholders. An exact pack version cannot be overridden.
- List every enabled built-in except `core`. A `2.0` pack can omit the `recycler` record entirely. For a verified `2.1.x` export that loaded recycler, include `recycler` explicitly. Graphics checks the installed `recycler/info.json` just like the other built-ins. An explicitly disabled recycler stays disabled. No other extra mod is accepted.
- Include every enabled external mod with its exact version and 40 lowercase hexadecimal SHA-1 digits. Existing checksums must agree. The host checks ZIP bytes, game files and export input hashes before rendering.

Graphics resolves its own descriptor and leaves the pack and instances untouched. The revision includes the export identity, resolved game, enabled mods and pins. Replacing or removing the entry triggers a refresh. A stale entry or conflict makes the catalog unavailable and revokes its readers. After a new export, verify the inputs again before updating the entry. Delete just that pack’s property to opt out.

## Check a pack

```sh
clusterioctl graphics status 42
clusterioctl graphics rebuild 42
```

Rebuild queues work and returns the current state. Repeat status until the state is `ready`, `unavailable` or `failed`. Inspect `detail` for input errors. An offline host leaves the job waiting. A failed rebuild can have `available: true` if a catalog for that revision was already verified. Correct missing or mismatched client files and use rebuild to retry.

## Use a catalog in another controller plugin

```js
const graphics = context.plugins.checkEnabled("graphics")
  ? await context.plugins.waitFor("graphics") : undefined;
const snapshot = graphics?.catalog?.(packId);
if (snapshot && graphics.openReader) {
  const reader = await graphics.openReader(snapshot).catch(() => undefined);
  const planet = reader?.getIcon("planet", "nauvis");
  // Send only the selected PNG and dimensions to the view.
}
```

Cache by pack, revision and fingerprint. Use the same pack’s ordinary lookup when Graphics or a tile is unavailable. See the [Chat Relay contract](chat-relay.md) for publication events, reader lifetime and local integration tests.

## Operations

Each job uses Clusterio’s authenticated controller-to-host messages in chunks of up to 196.6 KB. The controller sends only the two export inputs and a pack descriptor. The host verifies those files and the selected mod archives, builds in a temporary directory, then returns the index and PNGs. Workers render and verify the staged catalog. The controller rechecks the current revision before switching the index.

On a cold `openReader`, a worker validates and decodes the files and transfers ownership of the RGBA buffers to the controller. The provider serializes cold opens and keeps one reader warm across packs. Each catalog is limited to 16 sheets and 67,108,864 pixels in total (256 MiB of RGBA). Budget separately for worker scratch space, the index and readers still held by consumers. The standalone `openCatalog` API decodes on its calling thread.

Allow space for a staged build and older PNGs still in use by readers. Old content-addressed PNGs remain until manually retired. The worker timeout is ten minutes. Input files are limited to 268,435.5 KB each. The controller processes one build at a time.
