# How Clusterio Asset Library extends the standard export

[Consumer guides](consumers/README.md) · [Configure a host](clusterio.md) · [Build offline](../README.md#export-an-entire-mod-pack)

## Doesn't Clusterio already export icons?

**Yes.** Clusterio’s [standard export](https://github.com/clusterio/clusterio/blob/bbcb64d411c17b99c7c3bc0b65fe32f7719c4367/packages/host/src/export.ts#L672-L703) includes a 32 px spritesheet and metadata. Both exporters read the original artwork. The Asset Library keeps more detail for larger displays when the source image allows it.

![The same item, planet and achievement shown at the same scale. All three use 32 px tiles in the standard export. The optional catalog supports up to 64 px for the item and 128 px for the planet and achievement.](images/export-comparison.svg)

**Event notifications can use either sheet.** A research completion uses the technology icon. An achievement unlock uses the achievement icon. A dashboard can show the pack’s 32 px tile beside the event, while [Chat Relay](consumers/chat-relay.md) can use the larger image for the same event.

| Question | Standard Clusterio export | Clusterio Asset Library (optional) |
| --- | --- | --- |
| Which spritesheets are available? | One `spritesheet.png` with tile positions in `metadata.json` | The standard sheet stays available alongside one or more additional PNG sheets indexed by `catalog.json` |
| How much detail is available? | A 32 px tile for small views | Up to 64 px for items and 128 px for technologies, achievements and locations. The exporter reads original layers and starmap artwork to preserve detail. |
| Which icons are covered? | The pack’s metadata lists available items, fluids, recipes, virtual signals, technologies, space locations, quality, entities and [achievements](https://github.com/clusterio/clusterio/commit/5f4943dd9ffeabb65c66d1890a516db30bd84aac). | The [enhanced catalog](#icon-sizes) also includes asteroid chunks when the pack defines them with artwork. For planets, the exporter prefers starmap artwork when available. |
| What does the cluster store? | The normal export assets | An additional `catalog.json` and content-addressed PNGs under the controller’s `graphics/<pack-id>/` directory |

## Does the plugin change the standard export?

**No. The plugin adds a separate catalog.** Both paths use the same defines and prototypes. [Clusterio uses `defines.prototypes` to group prototype types](https://github.com/clusterio/clusterio/blob/bbcb64d411c17b99c7c3bc0b65fe32f7719c4367/packages/host/src/export.ts#L672-L703) and reads their icon definitions to build the standard sheet. It also saves that data as `defines.json` and `prototypes.json`. The Asset Library reuses those files after the export completes.

The [build host](clusterio.md#setup) reads the original artwork locally and returns a separate index and PNG sheets. The mod pack, export manifest and standard assets stay unchanged. Existing views keep their standard icons until they opt in. The [offline exporter](../README.md#export-an-entire-mod-pack) can also build a catalog without a running cluster.

## Do I need a game client instead of the server?

**Keep running the headless server.** The headless distribution lacks the built-in artwork. [Clusterio’s own exporter](https://github.com/clusterio/clusterio/blob/bbcb64d411c17b99c7c3bc0b65fe32f7719c4367/packages/host/src/export.ts#L530-L552) can look for a nearby full install with the same major and minor version. Without one, built-in icons can be missing even when the rest of the export succeeds.

| Machine or task | Client data needed? |
| --- | --- |
| Instance running a game | No change to the server installation |
| Controller serving a validated catalog | No. It reads the generated files. |
| Asset Library build host | Yes. Point `graphics.data_directory` at the full client’s `data` folder. The plugin checks the exact game and enabled built-in versions and verifies external mod ZIP checksums. |
| Offline renderer or exporter | Supply the original directories or ZIPs referenced by the selected prototypes. The caller verifies the pack and versions. |
| Reader, dashboard or synthetic tests | No client, game process or additional container required |

The build host can be a different machine from the game server. It reads files without launching the client. If the pack records only a partial version, follow [verified legacy exports](clusterio.md#verified-legacy-exports) before configuring a build.

## Why keep this separate from Clusterio?

Changes that improve the standard export belong upstream. Clusterio’s [addition of achievement icons](https://github.com/clusterio/clusterio/commit/5f4943dd9ffeabb65c66d1890a516db30bd84aac) is one example. A separate plugin lets operators choose whether to pay the extra storage and processing costs. Sharing the reader and renderer in one package also lets offline tools use them without installing Clusterio.

| Where the work fits | Why |
| --- | --- |
| **Clusterio** • standard export coverage and correctness | An upstream fix reaches every consumer of the ordinary export. |
| **Asset Library plugin** • build host, rebuilds and larger sheets | Each operator decides whether to supply client art and budget for the extra files and processing. Existing dashboards keep their small sheet. |
| **Shared npm package** • source access and named lookups | Atlas can resolve original textures offline. Chat Relay can read icons without loading the renderer. Each can adopt library fixes independently of controller upgrades. |
| **Consumer** • badges, permissions, frame selection and layout | Discord approval rules and map rendering can change independently of the export format. |

## Why build the full catalog?

In [one measured pack](review.md#first-independent-exporter-run), **2,398 named entries shared 1,643 tiles**. That saved 755 duplicate tiles while preserving the names. The supplemental PNG still cost 18,742.4 KB plus 465.0 KB for the index. The decoded sheet occupied 44,236.8 KB. Actual costs vary by pack.

Build once per revision when several views need the same art. Reuse an open reader across a batch. For a small status list, the standard export may be the better fit.

## Icon sizes

| Category | Maximum side | Example |
| --- | ---: | --- |
| Item, fluid, recipe, virtual signal, entity, quality | 64 px | A 56 px mod item stays 56 px |
| Asteroid chunk | 64 px | A metallic asteroid chunk on a [blueprint cover](consumers/blueprints.md#draw-the-cover) |
| Technology, achievement | 128 px | A research or achievement notification |
| Space location, including planet | 128 px | Prefer starmap artwork, fall back to the ordinary icon |

The exporter enforces these [size caps](../packages/asset-library/internal.js) automatically. Use the returned dimensions. An icon represents one square image. [Original textures](consumers/atlas.md) preserve the frames a renderer needs.

**Before rebuilding a pack with asteroid chunks**, update the controller, build host and any offline readers that open its catalog. Older readers reject the entire catalog if it contains an unknown category. Updated readers can still open existing catalogs. Run a [rebuild](clusterio.md#check-a-pack) to add the new icons.
