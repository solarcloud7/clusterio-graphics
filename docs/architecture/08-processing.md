# 08 · On-demand processing and reuse

[Architecture](README.md) · [Diagrams](diagrams.md)

**Share a piece of work at the smallest useful boundary.** Five hundred distinct icons can have the same background. A cache of five hundred finished icons can still process that background five hundred times. This was a measurable problem in the [audit](a-migration.md#where-work-repeated).

## What counts as the same work?

An operation is reusable when its verified inputs and everything that can affect its output agree. Normalize equivalent instructions before comparing them. Include processing behavior where a change of algorithm can alter pixels. A pack name, application name, prototype label, or path alone cannot alter the output after [selection](07-asset-selection.md).

| Request | What determines the result | What can be shared |
|---|---|---|
| Exact original | Verified file identity | Return the original bytes without a decode and re-encode |
| Extract a frame | Source identity, region, and applicable processing behavior | Reuse the frame across layers and tints |
| Tint or resample | Input frame, color treatment or target dimensions, and algorithm | Apply only missing transformations |
| Place a prepared layer | The application needs a new offset, scale instruction, or order | Reuse pixels and return the new metadata |
| Flatten an icon | Ordered input layers, geometry, placement, blending, and output treatment | Reuse the layers, then compose only if the requested composite is new |

Offsets can affect a flattened image while leaving its constituent layer unchanged. A display scale carried as metadata differs from actually resampling pixels. If an original already satisfies the request, skip the transformation.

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

The first green request can require a crop and a tint. A red request can reuse the crop. The other branches illustrate available choices. They incur no processing until requested.

## Follow a change one layer at a time

This is a hypothetical signal series, independent of the mod names in chapter 1. Assume the first request needs all three layers, then each row builds on the last.

| Revision | Body | Light | Shadow | New work |
|---|---|---|---|---|
| A · Initial request | New | Green | New | Prepare the three layers |
| B · Change the tint to blue | Reuse | New tint | Reuse | Tint the existing light frame |
| C · Replace body | New | Reuse blue | Reuse | Prepare the replacement body |
| D · Move light | Reuse | Reuse | Reuse | Change placement only |
| E · Select another frame | Reuse | Look up that frame | Reuse | Only missing operations for the selected frame |

<details>
<summary>Compare the body, light, and shadow for A, B, and C</summary>

**A · Initial preparation**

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

**B · Only the light tint changes**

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

**C · Only the body changes**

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

</details>

These decisions depend on the actual resolved operations. Pack C can arrive first. The library never needs A or B to reconstruct C.

## Two callers, one preparation

```mermaid
sequenceDiagram
    participant A as Atlas
    participant L as Asset Library
    participant C as Shared Cache
    participant W as Image Worker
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

Check the shared result and any work already underway across workers. Concurrent requests for an identical operation join it. Publish a verified result before allowing later callers to reuse it. Each caller keeps its own revision and placement. A failed attempt must release waiting callers with an explicit failure and permit a retry.

The operation identity lets the library skip processing **before** it starts. An output digest lets it share equal results **after** processing. Identical output bytes alone cannot prove the operation ran once.

Reusing the same valid result costs no second preparation. Eviction, damage, or a changed processing algorithm may require rebuilding it. Record that cause. A cache read, another client's first download, and an application drawing a thumbnail are separate costs.

---

Discussion records 04, 11–12, 18, 21–22, 26, 28. See the [source note](README.md#how-to-read-these-chapters).

[← Asset selection and mod overrides](07-asset-selection.md) · [Architecture](README.md) · [The shared client and its consumers →](09-shared-client.md)
