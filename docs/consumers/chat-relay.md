# Chat Relay • Discord icons

[Consumer guides](README.md) · [API and contract tests](../chat-relay.md)

Chat Relay connects once through `AssetLibrary.connect(context)`. It resolves the effective pack ID and calls `connection.forPack(id)`. The [Clusterio Asset Library plugin](../clusterio.md) publishes only the controller default pack. A different instance assignment receives no art. The provider supplies Factorio artwork to the controller. The text fallback works without a publication.

## When does a preview become an upload?

```mermaid
flowchart TD
  P["Chat Relay checks the effective pack against the default"] --> S["Pin one snapshot for this review"]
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

The library [looks up the requested name](integrating.md#select-an-image) in the pinned revision. Withdrawing a publication invalidates the snapshot. Missing or ambiguous artwork leaves the message with its localized label.

**Example • legendary iron plate.** The reader supplies `item/iron-plate` and `quality/legendary` separately. Chat Relay draws the badge in the lower left for a selected variant. It chooses the Discord upload size and decides which synced emoji a message can use. The same base icon can appear in a plain item list.

| Task | Shared work | Chat Relay’s benefit |
| --- | --- | --- |
| List items, qualities, locations, technologies and achievements | `getInventory` requests names and digests in batches | Reuse cached digests on refresh. A first request can prepare every eligible icon. |
| Display a preview | A selected image supplies `toRGBA()` for compositing and `toPNG()` for display | Request 32 px previews for visible rows while retaining detail for uploads up to 128 px |
| Repack a sheet | `pixelDigestV1` describes the pixels and dimensions independently of coordinates | Unchanged artwork can reuse a verified mapping after a sheet moves |
| Miss an icon | Return no image | Keep the localized text |

## What changes for an operator?

1. Check **Emojis** or `icons doctor` for the intended pack. Chat Relay labels the Asset Library source **Graphics**, after the plugin's earlier name.
2. Review changed images and emoji slot usage. A catalog refresh updates inventory without uploading or deleting emojis.
3. Approve the selection in Chat Relay. The controller verifies the current revision and actual composed image before an upload. If the catalog changes during review, choose **Refresh** and review the new selection.

Opening a preview or reading a message never starts an export. The [consumer contracts](../chat-relay.md#contract-tests-across-repositories) also verify that withdrawing a publication clears the artwork and invalidates stale plans. For another bot, reuse the [controller integration pattern](integrating.md#read-from-a-controller-plugin) and keep messaging permissions and approval policy in the bot.
