# Factorio Asset Library architecture

The service resolves a pack directly from the original game and mod files. A 32 px icon from Clusterio cannot recover detail from the source image, and a standard export can render the same art a second time. The Asset Library runs independently of that export. It can return a full PNG, select a frame or compose an icon.

```mermaid
flowchart TB
    A["Original artwork<br/>Which files are verified?"]
    B["Resolved definitions<br/>What does this pack mean?"]
    C["Prepared artwork<br/>What work have we already performed?"]
    D["Shared client interface<br/>What does the application need?"]

    D --> B
    B --> A
    B -->|Select layers| C
    A --> C
    C --> D

    style A fill:#176b4a,color:#fff
    style B fill:#805c23,color:#fff
    style C fill:#176b4a,color:#fff
    style D fill:#245b91,color:#fff
```

## What runs where

One Node service owns a private storage directory. The [controller plugin](../../packages/plugin/controller/index.js) and the [standalone importer](../../packages/service/cli/main.js) submit pack selections. Applications use the [shared client](../../packages/asset-library/client/remote.js) over the [service API](../../contracts/README.md). Only the controller integration needs Clusterio.

1. [Acquisition](../../packages/service/src/acquisition/sources.js) verifies complete source trees. An administrator registers a full Factorio client locally, either in place or as a stored copy. The service unpacks pinned mod archives into shared file objects.
2. [Resolution](../../packages/service/src/definitions/resolve.js) checks for matching definitions. On a miss the full client runs `--dump-data` against the selected files with private settings and output.
3. [Assignments](../../packages/service/src/packs/selections.js) connect a named selection to an immutable revision. A generation check prevents an older job from replacing a newer selection. Before publication, the controller and CLI prepare [shared icons](../service.md#shared-icons-on-first-selection) for new selections. Coverage checks remain separate and only check declared needs.
4. [Selection](../../packages/service/src/assets/selection.js) interprets the effective prototype. [Image processing](../../packages/service/src/processing/images.js) shares crops, resizes, tints and composites across requests to that service.
5. The [transport](../../packages/asset-library/client/transport.js) fetches image bytes on use, verifies them and maintains a bounded cache. Applications control scene layout, reviews and presentation.

Start with [service setup](../service.md), [Clusterio setup](../clusterio.md), the [consumer guides](../consumers/README.md) or the [diagram guide](diagrams.md).

## Reading order

| Subject | Chapters |
|---|---|
| Responsibilities | [01 · Asset lifetime](01-asset-lifetime.md) · [02 · Service boundaries](02-service-boundaries.md) · [03 · Readiness](03-readiness.md) |
| Pack inputs | [04 · Acquisition](04-source-acquisition.md) · [05 · Storage](05-storage.md) · [06 · Definition resolution](06-definition-resolution.md) |
| Artwork requests | [07 · Asset selection](07-asset-selection.md) · [08 · Processing and reuse](08-processing.md) · [09 · Shared client](09-shared-client.md) |
| Changes and failures | [10 · Revision changes](10-revisions.md) · [11 · Recovery](11-recovery.md) |
