# Asset Library handoff

## Where to resume

[Graphics PR #19](https://github.com/solarcloud7/clusterio-graphics/pull/19) merged at `1ee54a9` on 21 December 2026. The same commit is tagged `v0.4.0`. [Main CI](https://github.com/solarcloud7/clusterio-graphics/actions/runs/50880680477) and [tag CI](https://github.com/solarcloud7/clusterio-graphics/actions/runs/50881052202) passed. The library is staged on npm. The last public version observed at handoff was 0.3.0. No live deployment was performed.

**The next architectural question is how a renderer can ask for a version-correct original sprite using the selected pack alone.** The current controller API covers named icons. A renderer still supplies its own file locations for original textures. Start with one modded rail sprite and one override that changes its appearance.

## What the architecture solves

Clusterio owns the Mod Packs UI, assignments, archive store and controller default. The Asset Library owns discovery and rendering of named icons for that default. Clusterio core stays untouched. A fresh pack works without an instance or Clusterio's `export-data` operation. An operator who runs that separate operation can still render overlapping art.

1. The [controller](packages/plugin/controller.js) follows `controller.default_mod_pack_id`. A different explicit instance assignment gets no catalog. The configured default can differ from what a running instance loaded before a restart.
2. The [pack input](packages/plugin/pack.js) pins the exact game, enabled mods, external archive checksums and startup settings. A partial game version needs `graphics.game_version`. A pack ID alone is insufficient.
3. On a definition cache miss the [resolver](packages/asset-library/definitions.js) launches the exact full Factorio client offline with `--dump-data` and reads its matching runtime API document. This captures modifications to other mods' prototypes. Input changes may require another dump even when all pixels are reusable.
4. The [renderer](packages/asset-library/render.js) keys work by source content and effective layer geometry, tint and output size. The [cache](packages/asset-library/cache.js) reuses individual PNGs. The controller downloads only missing or damaged images, verifies the publication and switches a single index. Switching packs invalidates old snapshots.
5. The paired Chat Relay draft uses the library for Factorio icon pixels. Existing Clusterio locale text can supply labels. Missing art leaves readable text. Thumbnails and quality badges are consumer presentation work.

See [host setup](docs/clusterio.md), [definition resolution](docs/definitions.md), [reuse](docs/reuse.md) and the [consumer API](packages/asset-library/index.d.ts).

## Architecture still open

`openSources(roots)` returns a reader whose `getTexture(filename)` preserves full PNGs. The caller supplies trusted roots and a filename. Atlas enumerates sources and Factograph's native helper lists built-ins. Separate standalone caches can repeat work. The lower-level uncached build can still group sheets.

For the next acceptance test, give a renderer only the principal pack and a sprite request. Change one mod's startup setting and confirm the correct frame changes, unchanged artwork is reused and the previous snapshot is revoked. The renderer should need no archive paths or copy of the pack selection logic. **The current API cannot complete that test.**

The [offline capture package](docs/shared-capture.md) is separate from production lookup. It records one reusable game reference per scene and state. Atlas and Factograph still own independent comparisons and have not integrated automatic consumption of this package. Both checked-out consumers pinned 0.3.0 during review. The live viewer, collector and ingest were not certified.

Keep the first version scoped to one default pack. Manual includes, per-instance catalogs, sprite grouping and transport for originals remain open. Agree on the native lookup outcome before choosing the next design. The old standard-sheet reader and contract suite were retired deliberately.

## Evidence from the paired build

Real Factorio 2.1.25, staged mod ZIPs, virtual Clusterio links, the real Chat Relay lookup and no standard export files were used. The third pack added a test mod that tinted iron plate. The test checked both the changed and restored iron pixels and unchanged Maraxsis pixels.

| Selection in the same host cache | Rendered | Reused | New PNGs | New image batches |
| --- | ---: | ---: | ---: | ---: |
| A, Space Age | 1,420 | 0 | 1,419 | 89 |
| A, forced warm rebuild | 0 | 1,420 | 0 | 0 |
| B, add Maraxsis and dependencies | 222 | 1,420 | 217 | 11 |
| C, add the tint mod | 1 | 1,641 | 1 | 1 |
| C, turn the tint off | 0 | 1,642 | 0 | 0 |

The [real-client test](packages/plugin/test/real-principal.mjs) covers A and B. C was an additional local audit exercise. Both historical regression probes passed. Local checks passed for 65 Graphics tests, 33 packed checks, 23 Relay Node tests, 968 Vitest tests, 113 Chromium tests and the paired plugin checks. The packed restart test used a fake Discord service. Production archive download, a live cluster and live Discord were not tested.

## Close the library release

1. Check [npm](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library) and [staging run](https://github.com/solarcloud7/clusterio-graphics/actions/runs/50881221140) before acting. The maintainer owns npm approval. Stage ID `5912ad15-bbd3-4ad0-b78b-26a2041a0795` is for `@solarcloud7/clusterio-asset-library@0.4.0`, channel `latest`, SHASUM `75d51270cc24c45e41d6641588dcf737e0f17255`. Do not submit a second stage. The tagged archive matched the paired local archive by SHA-512.
2. Once public, verify the registry and GitHub release using [publishing instructions](docs/publishing.md). The automated finalizer uses `ASSET_LIBRARY_PUBLISH=v0.4.0`. Remove that opt-in variable only after finalization. Keep the release tag and reservation label.

## Verify this repository

Use Node 24 and the pinned pnpm. Run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm run test:package`. Follow the [real-client instructions](README.md#verify-a-candidate) with a full matching client. Keep private art, captures, archives and credentials out of Git.

Downstream integration is separate. The paired checks used [Chat Relay #63](https://github.com/PHIDIAS0303/chat_relay/pull/63) at `c7a54a1` before its upstream changed. At handoff that draft had merge conflicts and required the unpublished pin. Its status does not block library work. Run `pnpm run test:relay` with `CHAT_RELAY_CHECKOUT` set to a trusted checkout when checking a future consumer pairing.
