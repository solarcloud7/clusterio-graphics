# Reusing artwork between builds

The [service](service.md) reuses original files and individual crop, tint, resize and composite operations across all connected clients. [Processing and reuse](architecture/08-processing.md) describes which inputs affect each result. The [514-image workload](../packages/service/test/reuse.test.js) counts the separate costs.

Within one service process the store remembers which file identities it has verified. Creating a hard link changes a file’s metadata timestamp. The service updates its record only when its own link adds the expected reference to the same verified file with unchanged size, modification time and mode. Unexpected changes require verification. A cold service verifies retained files again as it needs them.

The [batch planner](../packages/service/src/assets/library.js) groups different requested regions of the same sheet. Workers sampling that sheet share its decoded pixels until their last use. A group of cached frames never opens the sheet. Finished sprite crops remain available as prepared PNGs. Only the requested frames are prepared.

The image processor keeps recently used decoded pixels within a 64 MiB default cache budget. Active work also needs memory for up to four concurrent jobs, including source sheets that can individually exceed the cache budget. An evicted image can need another decode for a new operation. Completed transformations remain in the persistent cache. The [real-client test](../packages/plugin/test/real-principal.mjs) counts decodes by content for both originals and prepared images using the local Node diagnostics channel `factorio-asset-library.decode`. Its `distinct` and `repeated` counts cover that test run. The service keeps no permanent list of past decodes.

## Offline catalog compatibility

The rest of this guide describes the original standalone exporter. Its completed icon cache remains available for local builds.

## What identifies an asset?

- The game build, original archives, enabled mods and startup settings determine the [resolved prototype definitions](definitions.md). `AssetLibrary.buildFromGame` verifies the inputs. Its catalog records the definition identity and a source version table, including the game version for `core`.
- Each icon resolves to ordered original PNG layers. A render key covers the renderer revision, Sharp and libvips versions, source byte digests, native crops, output size, layer positions, scale in pixels and tints. Paths and pack IDs stay out of this key so two names can share the same work. A startup setting that changes a tint or layer order changes the key even if all mod versions are identical.
- Each distinct output PNG has a SHA-256 filename. Pixels with zero opacity have their invisible RGB cleared on the private icon copy. The original texture stays intact, including extra frames. `AssetLibrary.openSources` returns the original PNG bytes.

A cache hit still requires reading and hashing the referenced source files. This catches an edit to a texture made without a version change. Changing a file's invisible RGB may require recompositing to confirm the visible result, but a visually identical output reuses its stored PNG.

## Build and publication

Use one persistent local cache directory on the machine running the offline build. `buildFromGame` stores reusable art under its `artwork` subdirectory. Lower-level callers of `AssetLibrary.build` supply trusted resolved definitions, verified roots, exact `game` and `mods` pins, and an explicit `cacheDirectory` for reuse. The offline grouped-sheet exporter remains available for builds without a cache directory.

The cached build writes a small render record in `recipes/` and an immutable PNG under `objects/` for each distinct output. On a hit, the offline exporter verifies the record, PNG dimensions and file digest before reuse. An invalid or missing record or image triggers recomposition from the original inputs. Missing originals still fail the build, except where a planet supplies its own ordinary icon in place of absent starmap artwork.

Each publication has an index with one sheet entry per selected image. Every entry uses a zero origin, and aliases can point at the same image. There is no full-pack PNG to repack when a mod adds an icon. Files are hard-linked where possible and copied across volumes or on filesystems without link support. Keep the publication and cache on the same local filesystem to share storage. Treat both as immutable, since editing a hard-linked file in place changes every link to it. The writer replaces damaged files atomically and publishes the catalog index last. Keep old objects while any reader may still use them. No automatic cache eviction is performed.

## Evidence of reuse

Run `node --test test/cache.test.js` with the workspace dependencies installed. The tests monitor Sharp rendering and PNG encoding directly. A new pack adding one icon must render only that icon. A replay into a fresh directory must run neither operation. Other cases cover compositing order, source edits, transparent pixels, extra frames, bad cache records and damaged blobs.

`buildFromGame` returns build counters in `stats`. Low-level cached builds can collect the same counters through `onBuildStats`. Counts describe a completed build and stay outside the publication fingerprint.

| Counter | Meaning |
| --- | --- |
| `rendered` | Distinct rendering operations performed for this catalog |
| `reused` | Distinct rendering operations satisfied by verified cache records |
| `unique` | Distinct resulting PNGs in this catalog |
| `created` | New or repaired PNGs written to the offline cache |

Many names can share one operation, and two different operations can produce the same PNG.
