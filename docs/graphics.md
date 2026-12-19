# Clusterio Graphics

**Decision** — Build an optional, independent plugin. Enabling it exports all available prototype icons in one job for each configured mod pack. No Clusterio changes, upstream request, or dependency on Atlas. Keep the standard 32 px export intact.

[Full-pack measurements](review.md)

## What gets exported

The nine-category benchmark adds 20,256.7 KB per pack. Together with the matching 32 px sheet the PNGs total 24,064.1 KB. This excludes the index, Atlas terrain, directional sprites and prior revisions. Separate copies on the host and controller would each use disk space.

| Category | Maximum side |
| --- | ---: |
| Items, fluids, recipes, virtual signals, quality, entities | 64 px |
| Technologies and achievements | 128 px |
| Space locations, including planets | 128 px |

Use the starmap source for locations when available, then the ordinary icon. Respect smaller source artwork and render layered definitions with their shifts, scales, tint and alpha. Render once per distinct source and composition. Store the real bounds, concrete type and source identity in the index. Expose one logical catalog even if a large mod pack needs multiple PNGs. No asset generation on first lookup.

## Reuse across repositories

| Existing work | What to adapt | Boundary |
| --- | --- | --- |
| Clusterio Docker · `docs/asset-export.md` and `tests/spritesheet-pixels.cjs` | Reuse a host with the client volume and an existing export. Add a blank-sheet smoke check. | Require matching game and mod versions. Other hosts may remain headless. |
| Atlas · `tools/sprites/extract-game-art.mjs` and `tools/sprites/build-movers-sheet.mjs` | Resolve prototype artwork, identify the leading image in an icon strip, check missing files and validate packing. | Use a safe file and mod archive reader. Keep Docker tooling and map-specific padding out of the plugin. |
| Atlas · `tools/sprites/catalog/open.mjs` | Pair the index and PNG with a revision and validate their dimensions together. | Atlas keeps its own keys, scale, anchors, draw order, directional sprites, terrain, rails and live state. |
| Chat Relay · `lib/exportedIcons.ts`, `lib/iconTiles.ts` and `controller.ts` | Adapt validated PNG reads, cached lookups, mod-pack change detection and pixel digests. | Preserve the old 32 px path and digest. Include actual dimensions for new tiles. Quality overlays, Discord uploads and emoji approval stay in Chat Relay. |
| Surface Export · `shared/icon-pack.ts` and `web/icons.tsx` | Reuse pack selection for unscoped previews and typed UI lookups. | Instance-bound reads require the exact pack revision. Never substitute an unrelated pack for missing art. |

## Deployment and API

1. An operator designates a graphics-capable host. The controller detects a changed export, coalesces duplicate events and requests a complete build. Also check current packs on startup and allow an explicit rebuild. Keep the host job independent of starting or stopping a game.
2. Use the pack’s exported prototypes and the exact matching host graphics and mod archives. Verify source availability before rendering. Restrict file reads to known roots and named mod entries. Limit dimensions and decoded memory. The benchmark used Clusterio test helpers. Production should use a supported renderer owned by the plugin.
3. Transfer completed sheets and index through a plugin-owned authenticated channel. Check revision, hashes and bounds before atomic publication. Discard stale results. Keep a valid same-revision catalog on a failed rebuild and report missing artwork. Remove unreferenced revisions after active readers finish.
4. Provide a small shared reader usable by both the controller and offline Atlas tools. Bind it to a pack and revision before calling `getIcon("planet", "nauvis")`. Return the actual dimensions and image or a missing result. Consumer integrations are optional. A disabled provider, mismatch or missing tile uses the consumer’s existing behavior.
5. Build everything once. Consumers may read only the tiles they need. An export never registers Discord emojis automatically or forces a browser to download every sheet.

## First integrations and acceptance checks

- **Chat Relay** — Use the optional catalog during icon sync and for previews. Verify an unchanged legacy pack produces the same registry entries. Make new art visible in the existing review step before any external changes.
- **Atlas** — Start with `spidertron|icon` during the offline movers build. The current Atlas catalog crops a 64 px icon from a 120 × 64 source and adds a transparent one-pixel border. Preserve the 66 × 66 output and centered (33, 33) anchor. With Graphics absent or mismatched, keep Atlas’s current source. Live map requests continue to use the built catalog.
- **Local evidence** — In the nine-category sample, the closest 64 px tile matched the Atlas Spidertron crop’s alpha at all 4,096 pixels. The 138 differing visible pixels varied by at most one RGB level. The installed client’s Spidertron artwork also matched the alpha and stayed within one level. The sample comparison used pixels, so the integration test must additionally verify the pack and named lookup.
- **Surface Export** — Later, use higher-detail planet icons in gateway views while retaining fixed UI dimensions and the current metadata fallback.

Before deployment, characterize simple and layered icons, mod archives, duplicate names across packs, missing client graphics, stale and interrupted builds, invalid sheet bounds, headless fallback and concurrent consumers. Verify the standard export remains unchanged with Graphics enabled and disabled. Use synthetic fixtures in CI and keep full client artwork local.

## Shared extraction and blueprint ownership

[Atlas migration #8](https://github.com/solarcloud7/clusterio-graphics/issues/8) and [blueprint integration #9](https://github.com/solarcloud7/clusterio-graphics/issues/9) share the same source resolution and icon catalog. Keep the Node APIs independent of a live Clusterio controller. Move one consumer at a time and compare existing output before removing its earlier path.

- Graphics owns pack identity, approved source roots, mod ZIP access, original texture reads, prototype icon rendering, deduplication and catalog validation. Both icon and original texture access are available offline.
- Blueprint signals use the same catalog as other consumers. An omitted type means item. A virtual signal resolves under `virtual-signal`. Keep item, fluid, recipe and quality identities separate.
- Factograph and Factorio Blueprint Editor retain blueprint decoding, connections, scene geometry, shadows, and texture transcoding. Their existing Basis pipeline needs an adapter and real render comparisons before switching any inputs. The icon PNG cannot replace a frame sheet.
- Atlas retains terrain capture, directional entity rendering, connected rails, sprite padding and anchors, and live map state. Identify shared frame geometry with fixtures before moving any rendering logic into Graphics.

The GitHub tracker covers the standalone library and full export in #1 and #2, automation in #3 and #7, and adapters in #4 through #6, #8 and #9.
