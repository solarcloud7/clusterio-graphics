# Chat Relay • Discord icons

[Consumer guides](README.md) · [Chat Relay operator guide](https://github.com/PHIDIAS0303/chat_relay/blob/c2e96667915b907b85a8ec7816c5b7a584aab549/docs/item-icons.md#optional-clusterio-graphics) · [API and contract tests](../chat-relay.md)

Chat Relay connects once through `AssetLibrary.connect(context)`. It resolves the effective pack ID and calls `connection.forPack(id)`. The [controller adapter](https://github.com/PHIDIAS0303/chat_relay/blob/c2e96667915b907b85a8ec7816c5b7a584aab549/lib/graphics.ts) uses the published package. Chat Relay can operate with Clusterio’s standard sheet alone. The [optional plugin](../clusterio.md) adds larger tiles for previews and events.

## When does a preview become an upload?

```mermaid
flowchart TD
  P["Chat Relay selects the effective mod pack"] --> S["Pin one snapshot for this review"]
  S --> I["getInventory lists unique names, sources and digests"]
  I --> V{"Verified emoji for this artwork?"}
  V -->|Yes| R["Reuse its Discord ID"]
  V -->|No| A["Read selected pixels and compose the preview"]
  A --> D{"Approved for upload?"}
  D -->|No| N["Leave Discord unchanged"]
  D -->|Yes| C{"Same snapshot identity and matching artwork?"}
  C -->|Yes| U["Check freshness and upload"]
  C -->|No| F["Discard the selection and refresh"]
```

The library [chooses the source for each icon](integrating.md#select-an-image). A missing enhanced tile can use standard art from the same pack. If enhanced art is withdrawn, the old snapshot becomes stale. A new snapshot can select the standard tile. Missing or ambiguous artwork leaves the message with its localized label.

**Example • legendary iron plate.** The reader supplies `item/iron-plate` and `quality/legendary` separately. Chat Relay draws the badge in the lower left for a selected variant. It chooses the Discord upload size and decides which synced emoji a message can use. The catalog stays reusable for a plain item list.

| Task | Shared work | Chat Relay’s benefit |
| --- | --- | --- |
| List items, qualities, locations, technologies and achievements | `getInventory` returns names and visual digests in one batch | Review a pack without encoding a PNG for every entry |
| Display a preview | A selected image supplies `toRGBA()` for compositing and `toPNG()` for display | Request 32 px previews for visible rows while retaining detail for uploads up to 128 px |
| Repack a sheet | `pixelDigestV1` describes the pixels and dimensions independently of coordinates | Unchanged artwork can reuse a verified mapping after a sheet moves |
| Miss an icon | Read the ordinary tile for that pack when available | Messages still work with localized text if both sources lack art |

## What changes for an operator?

1. Check **Item icons** or `icons doctor` for the intended pack. Chat Relay labels the Asset Library source **Graphics**, matching the plugin ID `graphics`.
2. Review changed images and emoji slot usage. A catalog refresh updates inventory without uploading or deleting emojis.
3. Approve the selection in Chat Relay. The controller verifies the current revision and actual composed image before an upload. If the catalog changes during review, choose **Refresh** and review the new selection.

Opening a preview or reading a message never starts an export. The [consumer contracts](../chat-relay.md#contract-tests-across-repositories) also verify that withdrawing a publication restores the same pack’s standard artwork. For another bot, reuse the [controller integration pattern](integrating.md#read-from-a-controller-plugin) and keep messaging permissions and approval policy in the bot.
