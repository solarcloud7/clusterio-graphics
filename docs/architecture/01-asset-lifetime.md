# 01 · The lifetime of an asset

[Architecture](README.md) · [Diagrams](diagrams.md)

A single source file can supply several assets. A single asset can need several files. The service keeps the original files, the definitions that choose between them and the processed images separate. That lets another pack change the meaning of a name while still sharing the same pixels.

## From pack to application

```mermaid
flowchart TD
    A["Clusterio<br/>Selected mod pack"] --> B["Asset Library"]
    C["Factorio original artwork"] --> B
    D["Mod artwork and definitions"] --> B

    B --> E["Discover and identify assets"]
    E --> F["Resolve effective artwork"]
    F --> G["Prepare or reuse on request"]

    G --> H["Chat Relay example"]
    G --> I["Atlas example"]
    G --> J["Factograph example"]
    G --> K["Other applications"]

    H --> L["Discord presentation"]
    I --> M["World map rendering"]
    J --> N["Blueprint rendering"]
    K --> O["Application-specific presentation"]

    style B fill:#205c47,color:#fff
    style E fill:#205c47,color:#fff
    style F fill:#205c47,color:#fff
    style G fill:#205c47,color:#fff
```

The controller is one way to select a pack. The [standalone importer](../service.md#import-a-standalone-pack) supplies the same kinds of inputs. An application can request artwork as soon as the selection has a revision, including when another declared asset is missing.

## Follow one signal

1. A mod changes how a signal chooses the green frame. The service resolves the pack with that mod enabled and saves the effective prototype.
2. A renderer pins the revision, supplies the signal's elevation, direction and color, and supplies alignment if needed. The selector finds the source rectangles and placement data in that revision.
3. The processor prepares the requested layers. Another request for the same pixels can reuse them even if the new pack places them at a different offset.
4. The client downloads a layer when the application asks for its bytes. The renderer positions it relative to the rest of the scene. A missing layer has its own gap.

## Follow the cost across three packs

```mermaid
flowchart BT
    subgraph P[Mod packs]
        A[Pack A]
        B[Pack B]
        C[Pack C]
    end

    subgraph S[Verified original sources]
        F[Factorio 2.1.25]
        SA[Space Age 2.1.25]
        M[Maraxsis]
        X[Additional mod]
    end

    A --> F
    A --> SA

    B --> F
    B --> SA
    B --> M

    C --> F
    C --> SA
    C --> M
    C --> X

    style F fill:#176b4a,color:#fff
    style SA fill:#176b4a,color:#fff
    style M fill:#176b4a,color:#fff
    style X fill:#176b4a,color:#fff
```

In this example the same installation supplies the base game and Space Age. The arrows identify enabled content. They do not imply separate installs.

| Pack | Source work | Definition and image work |
|---|---|---|
| A with Space Age | Register the full installation | Resolve A. Prepare only requested images. |
| B adds Maraxsis | Import missing pinned mods and dependencies | Resolve B because a mod can override an existing prototype. Reuse equal image operations. |
| C adds another mod | Acquire its missing files | Resolve C and prepare changed regions on demand. |

A new application can change [coverage](03-readiness.md) without changing any of those definitions. A separate Clusterio export, an offline catalog build or a renderer doing its own cropping can repeat work outside this service. See [processing and reuse](08-processing.md).
