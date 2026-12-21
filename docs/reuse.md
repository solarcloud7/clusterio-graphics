# Reusing artwork between builds

A cluster uses its controller's default mod pack. Changing that selection or adding an enabled mod can change what a prototype looks like. The build host shares rendered artwork across those changes. Pack selection still determines which names are available.

## What identifies an asset?

- The game build, original archives, enabled mods and startup settings determine the [resolved prototype definitions](definitions.md). `AssetLibrary.buildFromGame` verifies the inputs. Its catalog records the definition identity and a source version table, including the game version for `core`.
- Each icon resolves to ordered original PNG layers. A render key covers the renderer revision, Sharp and libvips versions, source byte digests, native crops, output size, layer positions, scale in pixels and tints. Paths and pack IDs stay out of this key so two names can share the same work. A startup setting that changes a tint or layer order changes the key even if all mod versions are identical.
- Each distinct output PNG has a SHA-256 filename. Pixels with zero opacity have their invisible RGB cleared on the private icon copy. The original texture stays intact, including extra frames. `AssetLibrary.openSources` returns the original PNG bytes.

A cache hit still requires reading and hashing the referenced source files. This catches an edit to a texture made without a version change. Changing a file's invisible RGB may require recompositing to confirm the visible result, but a visually identical output reuses its stored PNG.

## Build and publication

Use one persistent local cache directory on the build host. `buildFromGame` stores reusable art under its `artwork` subdirectory. Lower-level callers of `AssetLibrary.build` supply trusted resolved definitions, verified roots, exact `game` and `mods` pins, and an explicit `cacheDirectory` for reuse. The offline grouped-sheet exporter remains available for builds without a cache directory.

The cached build writes a small render record in `recipes/` and an immutable PNG under `objects/` for each distinct output. On a hit, the host verifies the record, PNG dimensions and file digest before reuse. An invalid or missing record or image triggers recomposition from the original inputs. Missing originals still fail the build, except where a planet supplies its own ordinary icon in place of absent starmap artwork.

Each publication has an index with one sheet entry per selected image. Every entry uses a zero origin, and aliases can point at the same image. There is no full-pack PNG to repack when a mod adds an icon. Files are hard-linked where possible and copied across volumes or on filesystems without link support. Keep the publication and cache on the same local filesystem to share storage. Treat both as immutable, since editing a hard-linked file in place changes every link to it. The writer replaces damaged files atomically and publishes the catalog index last. Keep old objects while any reader may still use them. No automatic cache eviction is performed.

## Evidence of reuse

Run `node --test test/cache.test.js` with the workspace dependencies installed. The tests monitor Sharp rendering and PNG encoding directly. A new pack adding one icon must render only that icon. A replay into a fresh directory must run neither operation. Other cases cover compositing order, source edits, transparent pixels, extra frames, bad cache records and damaged blobs.

`buildFromGame` returns build counters in `stats`. Low-level cached builds can collect the same counters through `onBuildStats`. Counts describe a completed build and stay outside the publication fingerprint.

| Counter | Meaning |
| --- | --- |
| `rendered` | Distinct rendering operations performed for this catalog |
| `reused` | Distinct rendering operations satisfied by verified cache records |
| `unique` | Distinct resulting PNGs in this catalog |
| `created` | New or repaired PNGs written to the host cache |

Many names can share one operation, and two different operations can produce the same PNG.
