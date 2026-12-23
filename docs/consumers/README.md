# Clusterio Asset Library consumer guides

Start with the image your application needs. A gateway button needs one planet icon. A moving train needs the correct frame from a texture. Both can use the Asset Library without knowing how to unpack a Factorio mod.

[What Clusterio already provides](../graphics.md) · [Why a separate plugin?](../graphics.md#why-keep-this-separate-from-clusterio) · [Client data requirements](../graphics.md#do-i-need-a-game-client-instead-of-the-server) · [Add a consumer](integrating.md)

## New service integrations

[Use one service client](service.md) for named icons, native originals and prepared layers. A renderer supplies the scene state. The service selects frames, reports missing layers and shares the pixel work. The examples below describe the existing offline and controller interfaces during migration.

## Which path fits?

[One package](../../packages/asset-library/README.md) provides both paths. Use a pack to look up an icon by name. Use a source to read the full texture for a renderer. Both give you the same image methods.

![Choose a named icon from a controller pack or catalog, or a complete texture from the original files. Both expose dimensions, PNG and RGBA.](../images/consumer-choice.svg)

**Who manages the spritesheets?** An offline tool opens a catalog directory and decides when to reload it. The controller bridge tracks the service selection and invalidates stale approvals. See [how to choose a reader](integrating.md#choose-a-reader).

The examples measure the encoded PNG returned by `toPNG()`. The same 64 × 64 icon uses 16,384 bytes in RGBA and the 256 × 64 strip uses 65,536. PNG sizes vary with artwork and compression.

- [See which files cross the network](../clusterio.md) when the controller synchronizes a selection.
- [Compare four lookups](integrating.md#select-an-image) to see how a category match differs from a concrete prototype lookup.

| Consumer | Where it runs | What it reuses | What stays in the application |
| --- | --- | --- | --- |
| [Chat Relay](chat-relay.md) | Controller | Named icons, inventory and visual digests | Discord permissions, badges, review and emoji IDs |
| [Atlas](atlas.md) | Offline build tools | Original textures and optional marker tiles | Marker padding, frame selection, rail connectivity and drawing order |
| [Factograph](blueprints.md#factograph-native-rails) | Native rail renderer | Original PNGs from installed game modules | Sprite rectangles, variations, layer order, caching and source hashes |
| [Surface Export](surface-export.md) | Example controller and web view | A pack-specific planet icon | Destination selection, authorization and display size |

Chat Relay, Atlas’s inventory branch and Factograph’s native rail runtime use the [published package](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library). The [cover icon](blueprints.md#draw-the-cover) and Surface Export examples show how to build additional consumers. [Check the candidate](../../README.md#verify-a-candidate) before changing a shared behavior.

## What changes when a mod moves an icon?

Suppose a mod moves its iron plate artwork into a different file while preserving its contents.

1. The service follows the filename in the newly resolved prototypes. The same source bytes and layer geometry reuse the cached render.
2. A bot and a dashboard still ask for `item/iron-plate`. Neither stores a filename or sheet coordinate.
3. If the decoded pixels and dimensions match, the visual digest stays the same. Chat Relay can reuse a verified emoji mapping. If the image changed, it can flag the new artwork for review.

## What does sharing save?

| Work each consumer would otherwise repeat | Shared behavior | Benefit to the next consumer |
| --- | --- | --- |
| Parse built-in paths and search versioned ZIPs | `openSources` reads only the configured roots | The same prototype filename works with extracted files or archives. |
| Interpret layered icons and crop mip strips | `AssetLibrary.buildFromGame` composes each distinct render once | A dashboard and a bot can start with the same pixels. |
| Track sheet positions in application data | The reader resolves names and checks the index and sheets | Repacking can move an icon without breaking a saved name. |
| Decode every PNG to detect changes | `getInventory` returns names and visual digests in a batch | Reviewers can inspect changed images without encoding the entire pack. |
| Handle a changed pack during an async request | The controller revokes stale readers | A consumer can drop late results and keep the localized label. |

For a minimal integration, [read an icon from a generated fixture](integrating.md#try-a-lookup-without-factorio). For a cluster, [configure the controller integration](../clusterio.md#setup).
