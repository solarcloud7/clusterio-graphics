# Shared offline Factorio references

## Retained source option

With the service stopped, set `FACTORIO_ASSET_DIRECTORY` to its private store and run `pnpm capture:retained SCENE.json SELECTION`. The local diagnostic receives the selected definition dump, game view, enabled mod folders and startup settings. It records evidence under the store's `captures` directory. No service HTTP request can start this operation. The independent graphical run still requires a compatible full client and graphical environment. The existing local file workflow below remains available and takes a stable archive snapshot before resolution.

The private [capture package](../packages/capture) creates a common game reference for independent renderer checks. Atlas can read tick-matched state and derive review previews. Factograph can render a blueprint and compare its own output against the same lossless pixels. Neither consumer supplies expected pixels or alignment hints to the other. Production icon requests never start captures.

## Run a reference

Use Node 24 and the workspace's frozen installation. The following example assumes a trusted full Factorio 2.1.25 Linux client with bundled runtime API documentation at `/game`, Xvfb, working OpenGL and an output directory outside Git. Keep the client and archives read-only. Run in a network-disabled container with a writable temporary directory and ample graphics memory. The stock test uses roughly 10 GiB of texture memory. Use only trusted game files, mods and scene scripts.

```sh
export LIBGL_ALWAYS_SOFTWARE=1 SDL_AUDIODRIVER=dummy
xvfb-run -a node packages/capture/cli.js packages/capture/upperRegular-line.json /game /work/proof
node packages/capture/cli.js packages/capture/upperRegular-line.json /game /work/proof
```

The first command uses the full Space Age pack. The second command should print `cached: true` and the same key and evidence digest without starting Factorio. A fresh run resolves original definitions, verifies a diagnostic dump, creates a disposable save, and runs one graphical benchmark for the full sequence of frames. All game writes occur in a separate working directory.

For a modded pack, append a directory containing `mod-list.json`, the enabled mod archives and an optional `mod-settings.dat`. Each enabled entry needs `name`, exact `version` and `enabled: true`. Include the enabled built-ins. Use `<name>_<version>.zip` for each external mod. The CLI checks any supplied SHA-1 and pins each unpinned local archive to its actual contents. The programmatic API requires explicit pins.

```sh
xvfb-run -a node packages/capture/cli.js packages/capture/upperRegular-line.json /game /work/proof /mods
```

To exercise a mod that supplies custom signal names, tints and frame assignments, generate an isolated 2.1.25 pack. Choose a new output directory for the generator.

```sh
node test/capture-fixture.mjs /work/synthetic
xvfb-run -a node packages/capture/cli.js /work/synthetic/transitions.json /game /work/proof /work/synthetic
```

The sequence starts with two unattached signals at tick 55. They connect at 95. A locomotive occupies the block at 125 and the regular signal closes. The central rail is gone at 155 and a new rail reconnects the signals at 190. Use each observation's unit numbers to check that the connection changed.

## Shared evidence

The package exports `capture({scene, executable, game, roots, mods, settings, directory, timeoutMs})`, `openReference(directory, key, expectedEvidence)` and `project(scene, worldPoint)`. Use the Asset Library's definition inputs for the full client, roots, enabled mods and optional settings bytes. Use the same output directory as the shared cache root to reuse verified definitions.

Give both consumers the returned `key` and `evidence`. Each calls `openReference` with that pair, which verifies the manifest, original dump digest, observations and each declared capture artifact. Keep the original definitions alongside the captures. Only share the references within trusted local storage.

| Output | Purpose |
| --- | --- |
| `definitions/<inputKey>/data-raw-dump.json` | Original prototype data at `result.dumpPath`. No diagnostic changes. |
| `captures/<key>/manifest.json` | Pack and runtime identities, scene, projection, graphics settings, tool hashes, source digests, shadow changes, blueprint offsets and individual artifact hashes |
| `runtime.json` | Loaded mods including the probe, startup values, feature flags, surface and pack-specific rail ordinals |
| `empty.png`, `empty.json` | Lossless background at the recorded tick |
| `<tick>.png`, `<tick>.json` | Lossless scene, screenshot and observation ticks, actual placements, rail ends, layers, connection identities and signal states |
| `<tick>.bp` | Blueprint when one can be exported. Runtime-only observations remain in the JSON. |

`result.observations.packIdentity` follows the Atlas inventory calculation using original checksums. Compare against the expected consumer pack. The diagnostic identity includes the modified dump digest and temporary mod checksum. A scene with a different pack, startup configuration, selected art, pose, tick, framing, driver or tool version gets a separate key. A renderer change can reuse the captured evidence and rerun the independent renderer check. Concurrent processes sharing the same output root coordinate through a per-key pending directory. An interrupted or damaged reference fails closed. To recover, verify no producers are running and use a fresh output directory.

## Scenes and observations

[upperRegular-line](../packages/capture/upperRegular-line.json) places seven elevated rails and two signals. At tick 95 both signals should be open and connected to the central rail. The 1664 × 1920 frame is centered at world (101504, −4096) at 64 pixels per tile. Use the image top left as the origin. Add the recorded blueprint offset to a blueprint position to get its world point before calling `project`. The engine uses high-quality uncompressed textures, all video memory, streaming off, noon and no screenshot antialiasing.

Use the exact prototype `type` and `name` for each placement, including modded entities. The type selects signal or rail observations. `direction` and `layer` default to zero. Each entity may override its `place` tick or set a `remove` tick. List observation ticks in increasing order in `frames`. A disconnected signal can have an empty connection table. A replacement rail can occupy the same position while carrying a different unit number.

For train or circuit setup, an optional trusted `driver` string is a Lua module returning a function of `(surface, tick, placed)`. It runs after placement and removal, before each potential observation. Keep captured entities in the declared list so their shadow references, positions and identities are checked. The harness expects stationary declared poses. Atlas owns validation of live transitions through its collector, ingest and viewer. A static screenshot alone proves no live transition.

## Verification boundaries

Only declared `draw_as_shadow` references on placed prototypes are rewritten. Each changed path receives a transparent PNG matching the original dimensions. The probe copies the modified table branches so a shared visible reference keeps its original pixels. The entire diagnostic prototype dump must equal the original with precisely those paths substituted. A missing shadow texture, unsupported declaration, wrong game or mod checksum, degraded graphics setting, failed placement, stale tick or damaged image rejects the run. Compare `unsupportedTextures` separately with the consumer's texture coverage.

`node --test test/capture.test.js` checks generated evidence, paths, placement state and rejection cases without a game. Real client checks require the local files above. Reference captures, archives and dumps stay outside the repository.
