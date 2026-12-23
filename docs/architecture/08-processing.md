# 08 · On-demand processing and reuse

[Architecture](README.md) · [Diagrams](diagrams.md)

Two names can share a crop even when the final pictures differ. Conversely, the same name can select different pixels in two packs. The service resolves each request against its revision before looking for reusable image work.

## What counts as the same work?

```mermaid
flowchart TD
    A[("Original signal spritesheet")]
    A --> B["Extract frame<br/>128, 64, 64, 64"]
    B --> C[("Original untinted frame")]

    C --> D["Apply green tint"]
    C --> E["Apply red tint"]
    C --> F["Apply yellow tint"]
    C --> G["Apply blue tint"]

    D --> H[("Green frame")]
    E --> I[("Red frame")]
    F --> J[("Yellow frame")]
    G --> K[("Blue frame")]

    style A fill:#176b4a,color:#fff
    style C fill:#176b4a,color:#fff
    style H fill:#245b91,color:#fff
    style I fill:#245b91,color:#fff
    style J fill:#245b91,color:#fff
    style K fill:#245b91,color:#fff
```

The drawing illustrates a definition with a shared frame and different tints. A signal definition can also choose different frames instead. The [processor](../../packages/service/src/processing/images.js) keys each operation by its implementation and inputs.

| Operation | What determines reuse |
|---|---|
| Original | Verified source identity. The service can return the PNG without a decode. |
| Crop | Source digest and rectangle. Placement and pack labels stay outside the crop key. |
| Resize | Source digest, source rectangle and target side. A resize can read directly from the original. |
| Tint | Frame digest, tint and how it is applied. Sprite channels are rounded independently. Icon compositing accounts for alpha. |
| Composite | Canvas size and ordered inputs with their offsets and tints. |
| Visual digest | Finished image identity and the visible-pixel digest version. Dimensions count. RGB hidden by zero alpha does not. |

## Follow a change one layer at a time

### Pack A prepares three layers

```mermaid
flowchart LR
    A["Pack A<br/>Rail signal"] --> B["Body"]
    A --> C["Green light"]
    A --> D["Shadow"]

    B --> E[("Prepared body")]
    C --> F[("Prepared green light")]
    D --> G[("Prepared shadow")]

    style E fill:#176b4a,color:#fff
    style F fill:#176b4a,color:#fff
    style G fill:#176b4a,color:#fff
```

### Pack B changes the light

```mermaid
flowchart LR
    A["Pack B<br/>Rail signal"] --> B["Body"]
    A --> C["Blue light"]
    A --> D["Shadow"]

    B --> E[("Existing body")]
    C --> F[("New blue light")]
    D --> G[("Existing shadow")]

    style E fill:#176b4a,color:#fff
    style F fill:#805c23,color:#fff
    style G fill:#176b4a,color:#fff
```

The body and shadow keep their existing pixels. A change to the body's shift alone also reuses those pixels, with different placement metadata.

### Pack C replaces the body

```mermaid
flowchart LR
    A["Pack C<br/>Rail signal"] --> B["Replacement body"]
    A --> C["Blue light"]
    A --> D["Shadow"]

    B --> E[("New body")]
    C --> F[("Existing blue light")]
    D --> G[("Existing shadow")]

    style E fill:#805c23,color:#fff
    style F fill:#176b4a,color:#fff
    style G fill:#176b4a,color:#fff
```

Pack C reuses B's light and the common shadow. Each layer is independently reusable even when a new composite is necessary.

## Two callers, one preparation

```mermaid
sequenceDiagram
    participant A as Atlas
    participant L as Asset Library
    participant W as Image processor
    participant F as Factograph

    A->>L: Request green signal
    L->>L: Check prepared artwork
    L->>W: Prepare missing layer
    F->>L: Request same green signal
    L->>L: Existing preparation in progress
    W-->>L: Prepared layer
    L->>L: Store result once
    L-->>A: Return layers
    L-->>F: Return layers
```

Simultaneous requests in one service join the same pending operation. A failure reaches the waiting callers and a later request can retry. Successful operation records and encoded PNGs survive a service restart.

## Same frame in different revisions

```mermaid
sequenceDiagram
    participant A as Atlas
    participant L as Asset Library
    participant C as Shared Cache
    participant W as Image processor
    participant F as Factograph

    A->>L: Request signal from Pack A
    L->>C: Look up required frame
    C-->>L: Missing
    L->>W: Begin preparation

    F->>L: Request signal from Pack B
    L->>L: Resolve to identical operation
    L->>L: Join existing preparation

    W-->>L: Prepared frame
    L->>C: Publish verified result
    L-->>A: Frame and Pack A placement
    L-->>F: Frame and Pack B placement
```

The service can share the frame while returning each revision's placement. A warm hit checks the cached result and avoids repeating the transform. A missing or damaged prepared entry can be rebuilt from verified sources.

## Where work can repeat

- The service groups different regions of one sheet within a batch. Its decoded-pixel cache defaults to 64 MiB. An oversized or evicted sheet can be decoded again for another batch of uncached frames. Resizing a 16-bit source reads and decodes the encoded file for each distinct resize.
- An application asking for the whole digest inventory can trigger preparation of every eligible icon in those categories. `listIcons` performs discovery without that work.
- A separate service store, an offline catalog export and Clusterio's own exporter do not share this operation cache. Presentation work such as thumbnails, map composition and Discord overlays belongs to the application.

See [client-side transfer reuse](09-shared-client.md#avoiding-repeat-transfers) for what happens after preparation.
