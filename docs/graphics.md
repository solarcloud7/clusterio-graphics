# How the Asset Library builds an independent catalog

[Consumer guides](consumers/README.md) · [Configure the controller](clusterio.md) · [Build offline](../README.md#export-an-entire-mod-pack)

Open the [interactive asset lifecycle diagram](asset-library-lifecycle.html) in a browser from a local checkout. Its six scenarios show the intended division of responsibility between Clusterio, the Asset Library and consuming applications. The [service and client diagrams](service-architecture.md) show how the plugin fits into the service deployment. This guide describes the current implementation.

## Doesn't Clusterio already export icons?

Clusterio can produce a 32 px sheet for its own views. Choosing a new default pack is sufficient to start the Asset Library workflow. No one has to run Clusterio’s `export-data` operation first.

![Icon sizes for an item, a planet and an achievement](images/export-comparison.svg)

[Chat Relay](consumers/chat-relay.md) requests its Factorio icons from the library. If a suitable publication or image is missing, the event still has text.

## Does the plugin change the standard export?

Clusterio’s command remains available. Invoking it separately can render overlapping art again. The library never calls it and never consumes its sheet, metadata or definition files.

The controller reads the default selection, mod pins and startup settings. The [Asset Library service](service.md) matches a retained installation, requests missing pinned archives and resolves [definitions](definitions.md) on a cache miss. A late completion cannot replace a newer selection.

## Do I need a game client instead of the server?

Keep existing servers headless. Only the service host needs to register a full client, including the executable, art and runtime API document. On the first build of an unseen input set the client runs `--dump-data` in a private directory. An unchanged input set reuses the verified dump. Connected readers need only the service URL and a credential.

## Why keep this separate from Clusterio?

Clusterio manages the pack and its assignment. The library owns both asset discovery and rendering. This lets controller plugins use a common selection and offline tools read original frames from directories and ZIPs. Consumers control their own layout, thumbnails and overlays. [Offline reference capture](shared-capture.md) runs only for verification.

## Discovery and first use

Service discovery lists icon names and their resolved input identities. Only a request for prepared artwork or a visible digest triggers the necessary image work. See [how reuse works](architecture/08-processing.md) and the [direct client guide](consumers/service.md).

## Icon sizes

Direct service clients receive native first-layer geometry up to the 2,048 px compositor limit. Original requests preserve the entire verified PNG, including mip levels. The controller connection and the offline catalog builder apply the limits in the following table. Smaller icons keep their size. A category outside the table has no additional limit on the controller connection.

The service applies the limit while it plans the icon, so a capped icon reuses the same cached sources, resizes and visual digests as every other request. The exception is a 16-bit PNG, which is decoded again for each distinct icon region and size.

| Category | Maximum side | Example |
| --- | ---: | --- |
| Item, fluid, recipe, virtual signal, entity, quality | 64 px | A 56 px mod item stays 56 px |
| Asteroid chunk | 64 px | A metallic asteroid chunk on a [blueprint cover](consumers/blueprints.md#draw-the-cover) |
| Technology, achievement | 128 px | A research or achievement notification |
| Space location, including planet | 128 px | Prefer starmap artwork, fall back to the ordinary icon |

Both paths enforce these [size caps](../packages/asset-library/reader/internal.js) automatically and produce the same pixels, so a visual digest approved with one stays valid with the other. Completed icons are 8-bit RGBA. Original requests keep the source's depth. Use the returned dimensions. An icon represents one square image. [Original textures](consumers/atlas.md) preserve the frames a renderer needs.
