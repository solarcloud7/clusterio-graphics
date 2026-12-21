# Resolve a pack directly from Factorio

The build host reads the full client's `doc-html/runtime-api.json` to group concrete types such as `planet` under `space-location`. It runs Factorio's offline `--dump-data` command to resolve prototypes with the selected mods and startup settings. This step requires no running game, save, Clusterio instance or earlier export. It does not request an icon dump or read a sprite sheet.

## Build host inputs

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

The test creates a temporary mod that swaps the iron plate icon for the copper plate icon when a startup setting is enabled. Both runs use identical archive bytes. Repeating the first request must reuse its verified dump. The [principal pack integration test](../packages/plugin/test/real-principal.mjs) exercises the controller, build host and artwork lookup together.
