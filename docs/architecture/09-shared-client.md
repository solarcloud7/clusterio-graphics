# 09 · The shared client and its consumers

[Architecture](README.md) · [Diagrams](diagrams.md)

A direct reader opens a named service selection and pins a snapshot. A controller consumer can follow the current default through the plugin. The [client guides](../consumers/README.md) cover these APIs and local file access.

## Shared client access

```mermaid
flowchart LR
    CR[Chat Relay example] --> C1[Shared Client]
    AT[Atlas example] --> C2[Shared Client]
    FG[Factograph example] --> C3[Shared Client]

    C1 --> L[Factorio Asset Library]
    C2 --> L
    C3 --> L

    P[Clusterio Plugin] -. Pack synchronization .-> L

    style L fill:#176b4a,color:#fff
    style P fill:#805c23,color:#fff
```

These are examples of how applications can share a service. Direct readers can access retained revisions while Clusterio is disconnected. The service cannot confirm controller changes it has not received.

## Shared behavior

```mermaid
flowchart TD
    A[Renderer pins a revision]
    P[Pack definitions]
    M[Source manifest]
    O[Verified original]
    Q{Requested representation}

    A -->|Layer request| P
    A -->|Original path| M
    P --> M
    M --> O
    O --> Q

    Q -->|Original| R[Return original PNG bytes]
    Q -->|Prepared| C{Prepared result exists?}

    C -->|Yes| U[Reuse result]
    C -->|No| W[Process requested layer]
    W --> K[Store prepared result]

    R --> APP[Renderer]
    U --> APP
    K --> APP

    style O fill:#176b4a,color:#fff
    style U fill:#176b4a,color:#fff
    style W fill:#245b91,color:#fff
```

Use `getOriginal(path)` for a complete PNG, `getLayers(query)` for a sprite and `getIcon(query)` for a finished icon. The Node client splits a [batch](../consumers/service.md) into requests of at most 256 queries and preserves input order. Check the gaps on each result.

## Avoiding repeat transfers

```mermaid
flowchart TD
    A[Application requests asset] --> B[Shared Asset Library Client]
    B --> E[Resolve metadata for pinned revision]
    E --> C[Application calls toPNG or toRGBA]
    C --> D{Verified bytes cached?}
    D -->|Yes| F[Return local artwork]
    D -->|No| G[Join or start download]
    G --> H[Verify bytes and cache if they fit]
    H --> F

    style F fill:#176b4a,color:#fff
    style G fill:#245b91,color:#fff
```

One open connection for each client tells it [what changed](../../contracts/README.md#changes), however many selections it follows. Resolving metadata still contacts the service. The [transport](../../packages/asset-library/client/transport.js) downloads image bytes on access, verifies size, SHA-256 and dimensions, and shares successful downloads by digest. Each connection has a bounded in-memory cache, 32 MiB by default. A failed download from an older publication cannot invalidate a newly opened snapshot. The dashboard's source browser requests fresh verification separately.

## Service and offline readers

```mermaid
flowchart TD
    C[Clusterio default mod pack] --> P[Controller plugin]
    P --> D[Service selection]
    S[Registered installation and imported mods] --> D
    D --> R[Service reader]
    D --> K[Controller publication]
    K --> CR[Default pack icon reader]
    F[Local game files and mod ZIPs] --> T[Original texture reader]
    F --> E[Explicit offline export]
    E --> O[File catalog reader]
    R --> A[Application presentation]
    CR --> A
    T --> A
    O --> A
```

The offline APIs use local files. `openSources` exposes textures and `openCatalog` reads an existing publication. An explicit [offline export](../../README.md#export-an-entire-mod-pack) builds its own catalog. Neither reader selects a live service revision.

## Chat Relay and approvals

A bot can call `getInventory` to compare visual digests, then request an exact type and name for a preview. A quality overlay changes the final image. The bot owns the overlay, permissions and approval record. It checks [freshness](10-revisions.md#before-an-external-action) before writing to Discord. See the [Chat Relay contract](../chat-relay.md).

## Atlas and drawing order

```mermaid
flowchart BT
    A["Terrain"] --> B["Rail supports"]
    B --> C["Elevated rail deck"]
    C --> D["Train"]
    D --> E["Foreground rail details"]

    style B fill:#205c47,color:#fff
    style C fill:#205c47,color:#fff
    style E fill:#205c47,color:#fff
    style A fill:#214e78,color:#fff
    style D fill:#214e78,color:#fff
```

This example shows application drawing order. The service does not guarantee all of these layers. Atlas knows the visible terrain, train positions and topology. It can reuse prepared assets or read [complete textures](../consumers/atlas.md) where the selector lacks coverage.

## Factograph and blueprint state

A blueprint can supply entity names and directions without live signal colors. The renderer chooses a preview convention or leaves the state unresolved. It can group equal requests and place returned pixels many times. The [blueprint guide](../consumers/blueprints.md) separates cover icons from scene rendering.
