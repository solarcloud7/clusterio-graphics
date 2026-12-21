# How the Asset Library builds an independent catalog

[Consumer guides](consumers/README.md) · [Configure a host](clusterio.md) · [Build offline](../README.md#export-an-entire-mod-pack)

## Doesn't Clusterio already export icons?

Clusterio can produce a 32 px sheet for its own views. Choosing a new default pack is sufficient to start the Asset Library workflow. No one has to run Clusterio’s `export-data` operation first.

![Icon sizes for an item, a planet and an achievement](images/export-comparison.svg)

[Chat Relay](consumers/chat-relay.md) requests its Factorio icons from the library. If a suitable publication or image is missing, the event still has text.

## Does the plugin change the standard export?

Clusterio’s command remains available. Invoking it separately can render overlapping art again. The library never calls it and never consumes its sheet, metadata or definition files.

The controller reads the default selection, mod pins and startup settings. One [build host](clusterio.md#setup) obtains [resolved prototypes](definitions.md) from the exact game version and reads original artwork locally. It returns an index and missing PNGs. A stale build cannot replace the active index.

## Do I need a game client instead of the server?

Keep existing servers headless. Only the build host needs a full client, including the executable, art and runtime API document. On the first build of an unseen input set the client runs `--dump-data` in a private directory. An unchanged input set reuses the verified dump. Readers only need the publication.

## Why keep this separate from Clusterio?

Clusterio manages the pack and its assignment. The library owns both asset discovery and rendering. This lets controller plugins use a common selection and offline tools read original frames from directories and ZIPs. Consumers control their own layout, thumbnails and overlays. [Offline reference capture](shared-capture.md) runs only for verification.

## Why build the full catalog?

A complete name index lets consumers discover the available icons without starting a game or rebuilding art per request. Different names can share the same render. Different packs can reuse each other’s unchanged images without packing another large PNG. Read [how reuse works](reuse.md) for cache keys and first-run checks.

## Icon sizes

| Category | Maximum side | Example |
| --- | ---: | --- |
| Item, fluid, recipe, virtual signal, entity, quality | 64 px | A 56 px mod item stays 56 px |
| Asteroid chunk | 64 px | A metallic asteroid chunk on a [blueprint cover](consumers/blueprints.md#draw-the-cover) |
| Technology, achievement | 128 px | A research or achievement notification |
| Space location, including planet | 128 px | Prefer starmap artwork, fall back to the ordinary icon |

The exporter enforces these [size caps](../packages/asset-library/internal.js) automatically. Use the returned dimensions. An icon represents one square image. [Original textures](consumers/atlas.md) preserve the frames a renderer needs.
