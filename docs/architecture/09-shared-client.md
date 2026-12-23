# 09 · The shared client and its consumers

[Architecture](README.md) · [Diagrams](diagrams.md)

**Applications describe what they know. The library supplies what Factorio's graphics mean.** A message knows an item name. A live map knows the signal state. A blueprint may know the direction and track layout but have no live signal state. One client should serve all three without forcing them to recreate the game's graphics rules.

```mermaid
flowchart LR
    CR[Chat Relay] --> C1[Shared Client]
    AT[Atlas] --> C2[Shared Client]
    FG[Factograph] --> C3[Shared Client]

    C1 --> L[Factorio Asset Library]
    C2 --> L
    C3 --> L

    P[Clusterio Plugin] -. Pack synchronization .-> L

    style L fill:#176b4a,color:#fff
    style P fill:#805c23,color:#fff
```

## Shared behavior

An application connects to the service, declares required and optional families or individual assets, and selects the appropriate pack for its task. The client pins a revision for related work. It supports discovery, status and gaps, requests for one or many assets, and notification of changes.

The service supplies finished Factorio icons, original files at their original fidelity, or individually prepared layers with placement metadata. The caller should be able to relate a result to its revision and source. A client can reuse verified bytes locally once it knows which result the current request means. See the [client transfer diagram](../service-architecture.md#avoiding-repeat-transfers).

```mermaid
flowchart TD
    A[Atlas requests elevated rail]
    P[Pack definitions]
    M[Source manifest]
    O[Original file object]
    Q{Requested representation}

    A --> P
    P --> M
    M --> O
    O --> Q

    Q -->|Original| R[Return original PNG bytes]
    Q -->|Prepared| C{Prepared result exists?}

    C -->|Yes| U[Reuse result]
    C -->|No| W[Process requested layer]
    W --> K[Store prepared result]

    R --> APP[Atlas]
    U --> APP
    K --> APP

    style O fill:#176b4a,color:#fff
    style U fill:#176b4a,color:#fff
    style W fill:#245b91,color:#fff
```

The original object in this diagram can be identified through its manifest. A cached layer should not require rereading and hashing the entire source sheet. The service owns integrity checks and repair.

## Chat Relay · A legendary iron plate

Chat Relay chooses the relevant pack and asks for an iron plate item icon and a legendary quality icon from the same revision. The library supplies each image. Chat Relay decides where to place the badge, generates a Discord preview, manages permissions and approved emoji IDs, and checks freshness immediately before an upload. If an icon is missing or ambiguous, it can relay localized text.

**Why inventory needs care.** The [current inventory](../chat-relay.md) supplies a digest of visible pixels for each icon. Requiring those digests on the first listing would force preparation of every icon. One proposal is to list names, coverage, and changes in resolved inputs first. Changed inputs prompt a check. They do not prove the pixels differ. Obtain visual digests on demand and verify the actual final composition separately. The [inventory policy remains open](b-open-decisions.md).

## Atlas · A train on elevated rails

Atlas determines connectivity, direction, elevation, animation state, and where the train belongs in the world. It asks for the necessary variations together. The library selects frames, applies graphical transformations, and provides the roles and relative placement of the layers.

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

Read the diagram from terrain upwards. Atlas needs to put a vehicle between the deck and foreground details. Flattening the entire rail into one picture would make that impossible. Atlas keeps control of scene order, anchors, padding, and any map sheets it builds. An offline build can request its inputs as a batch without imposing that layout on the service.

## Factograph · A blueprint with 500 rail segments

Factograph interprets the blueprint and its connections. It can submit the distinct states together and reuse the returned images for 500 placements. It owns the final layout and any cover slots. The library owns selecting the rectangles for the rail variations.

Two proposed refinements address real differences between consumers.

- A blueprint lacking live state could request an explicit static preview. Return the chosen state or say which information is missing. Do not quietly invent a live state.
- A [native rail record](../consumers/blueprints.md#factograph-native-rails) needs the identity of the complete original PNG. Returning it with the layer would avoid a full-sheet transfer merely to compute that identity. The original itself remains available.

These examples describe the intended division of work. The [migration appendix](a-migration.md) explains how it differs from today's integrations.

---

Discussion records 07, 09–10, 12, 21–23, 28–29. See the [source note](README.md#how-to-read-these-chapters).

[← On-demand processing and reuse](08-processing.md) · [Architecture](README.md) · [Revision changes and active work →](10-revisions.md)
