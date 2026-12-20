# Choosing artwork for a consumer

Use the catalog for a single icon. Read a source PNG when the renderer needs animation frames, orientation or shadows.

## What each consumer needs

These examples show where the shared APIs fit in existing code. The [offline example](../README.md#shared-apis) runs independently of those applications.

| Consumer | Input and output | Why use Graphics here? |
| --- | --- | --- |
| [Chat Relay emoji sync](https://github.com/PHIDIAS0303/chat_relay/blob/main/lib/iconTiles.ts) | `getIcon("item", "iron-plate")` returns the item PNG and its dimensions. A separate `getIcon("quality", "legendary")` supplies badge art. | Discord can receive more detail from the original artwork. Chat Relay keeps the badge placement, upload size, emoji approvals and Discord IDs. |
| [Atlas mover catalog](https://github.com/solarcloud7/clusterio-atlas/blob/d778e48f4a24f356c8bde33049cc218a43100c56/tools/sprites/build-movers-sheet.mjs#L280-L309) | `getIcon("spider-vehicle", "spidertron")` supplies a 64 × 64 tile. Atlas adds a one-pixel border and sets the anchor to (33, 33). | Graphics extracts the main frame from the 120 × 64 strip once. Atlas can pack its 66 × 66 marker offline without opening the client files or changing map coordinates. |
| [Surface Export gateway view](https://github.com/solarcloud7/clusterio-surface-export/blob/main/docker/seed-data/external_plugins/surface_export/web/icons.tsx) | After selecting the instance’s pack, the controller can return the PNG from `getIcon("planet", "nauvis")` for the destination. | The browser needs only the selected planet. It can retain a fixed display size and avoid decoding the entire catalog. |
| Blueprint signal list | `getSignalIcon({type: "virtual", name: "signal-A"})` resolves a virtual signal. Omitting the type selects an item. | A signal, fluid and item with the same name resolve separately. The renderer can use the same lookup for blueprint labels and filters. |
| Blueprint and Atlas entity rendering | `readTexture(layer.filename)` returns the complete PNG identified by a prototype layer. The renderer uses the layer’s frame size, direction and offset to select pixels. | Both renderers can read installed mods and ZIPs through one resolver, preserving original frame geometry. Placement, rail connectivity, shadows and world state stay with the renderer. |

## Why build the full catalog?

A single export shares identical pixels across all nine categories. The [measured pack](review.md) had 2,398 references and 1,643 distinct tiles. The reader verifies the pack ID, revision, bounds and sheet hashes at open time. Reuse that reader across lookups to avoid decoding the sheets for every request.

| Icon category | Maximum side | Reason |
| --- | ---: | --- |
| Items, fluids, recipes, virtual signals, entities and quality | 64 px | Retain the common inventory frame without enlarging small originals. |
| Technologies and achievements | 128 px | Keep fine details for larger notification artwork. |
| Planets and other space locations | 128 px | Reduce starmap artwork once for previews. Use the ordinary icon if the starmap is missing. |

## Picking the right pack

Bind each reader to the exact revision of its mod pack. Two packs can use the same prototype name for different images. If the catalog is missing or mismatched, use the consumer’s existing artwork for that pack. The [reader](../packages/catalog/index.js) also exposes `openLegacy` for Clusterio metadata and its corresponding PNG.
