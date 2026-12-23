# Resolve a pack directly from Factorio

The resolver reads the full client's `doc-html/runtime-api.json` to group concrete types such as `planet` under `space-location`. It runs Factorio's offline `--dump-data` command to resolve prototypes with the selected mods and startup settings. This step requires no running game, save, Clusterio instance or earlier export. It does not request an icon dump or read a sprite sheet.

## Service inputs

[Register the complete installation](service.md) once. On a cache miss the service uses a registered mount directly or creates a reusable view of a stored installation. It attaches the selected mod folders to a private workspace. The [definition key](architecture/06-definition-resolution.md#look-for-the-answer-before-building-a-workspace) covers the game and mod versions, verified trees, executable, runtime API and settings bytes. The service records the reported full-client build and the exact dump.

## Offline compatibility inputs

The following examples use the existing one-shot local API. Its archive-based materialization differs from the service's retained views.

- Install Node 24 and a trusted full Factorio client. Preserve its `data/`, `bin/` and `doc-html/` layout. The runtime API document must match the exact game version. For example, `/game/data/core` implies `/game/doc-html/runtime-api.json`. A graphics-only directory or a headless server install lacks required files.
- Supply the enabled mods, including `base`. Built-in versions must match the client. Each external mod needs a ZIP, a name, an exact version and the expected SHA-1 of the archive. The host checks the bytes and the archive's `info.json`. Include all required dependencies.
- Supply startup settings as serialized `mod-settings.dat` bytes for the same exact game version. Omit the bytes to use the game's defaults. The controller plugin uses Clusterio's public mod pack serializer and includes only the startup settings in the request.
- Choose a private writable cache directory and allow free space for a temporary copy of the mod ZIPs and a dump. Use trusted mods and an isolated build environment. The resolver starts a local executable. Network isolation is the operator's responsibility.

## Standalone example

This example selects only the base game. Run it in an ES module with the library installed, replacing the example installation path and version with your own.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const game = "2.1.25";
const result = await AssetLibrary.resolveDefinitions({
  directory: ".local/definition-cache",
  game,
  roots: {core: "/game/data/core", base: "/game/data/base"},
  mods: [{name: "base", version: game}],
});

console.log(result.definitionIdentity, result.dumpPath, result.cached);
console.log(result.prototypes.item["iron-plate"].icon);
```

The optional `executable` field selects a trusted binary outside the default installation path. `timeoutMs` defaults to 300,000 ms. See the [public types](../packages/asset-library/index.d.ts) for the complete inputs and outputs.

## Evidence and reuse

A cold request stages a fresh mod list, copies only pinned external ZIPs and writes any supplied settings to temporary storage. Built-ins outside the selection are disabled. The resolver checks the game log for the version, loaded mod set, checksums and startup setting read errors. It rejects incomplete output and dumps larger than 512 MiB. It removes the temporary directory after success or failure.

Two files stay in `<directory>/<inputKey>/`.

- `data-raw-dump.json` preserves the exact bytes emitted by Factorio. `dumpPath` points to it. `prototypes` exposes the parsed data.
- `identity.json` records the input pins, game build, mod checksums, prototype checksum, dump SHA-256 and an integrity check for the record. `definitionIdentity` exposes the evidence. `defines.prototypes` contains category membership derived from the version-matched runtime API.

The key covers the game version, executable, runtime API, enabled built-in metadata and scripts, external archive pins and supplied settings bytes. Pack IDs do not affect the key. Each call checks input files and cache integrity. A valid hit skips Factorio. Overlapping calls within the same worker share a dump and receive separate parsed objects. Different processes should use a single writer per cache. Keep the cache private and outside Git.

The evidence records the requested configuration and offline game run. A running instance can still have a different selection or need a restart.

## Verify

From the Graphics workspace, `node --test test/definitions.test.js` checks isolation, reuse, tampering, pin validation and failures with generated inputs. For the real startup-setting test, point `ASSET_TEST_CLIENT` at the root of a full 2.1.25 client.

```sh
ASSET_TEST_CLIENT=/game node --test test/definitions.test.js
```

The test creates a temporary mod that swaps the iron plate icon for the copper plate icon when a startup setting is enabled. Both runs use identical archive bytes. Repeating the first request must reuse its verified dump.

For the [controller and service acceptance test](../packages/plugin/test/real-principal.mjs), run `pnpm run test:principal /game/data` with a clean full installation. The test takes the version from that installation, stages the same generated mod for the appropriate Factorio series and uses Clusterio’s startup serializer. Keep enough free temporary space for one complete installation and the generated data. The test starts a private listener and uses a simulated controller with the real plugin. No running cluster is required.

A forced rebuild must retain the same definition and pixel counts. After switching to the generated pack, a new reader gets copper while a pinned reader still gets iron. The original PNG must match the installation byte for byte. An independent ZIP-based run must match the effective prototype dump and checksums from the retained files. To exercise an existing pack, supply a second path to a staged `mods/` directory. That run compares definitions without assuming which icons the mods should change.
