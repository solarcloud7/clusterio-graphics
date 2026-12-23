# 06 · Materialization and definition resolution

[Architecture](README.md) · [Diagrams](diagrams.md)

Mods can rewrite prototypes created by other mods. The service runs the matching full Factorio client to evaluate the selected combination. It keeps the runnable files separate from each job's writable state.

## Look for the answer before building a workspace

The [resolver](../../packages/service/src/definitions/resolve.js) identifies inputs by the game version, enabled mod names and versions, installation and mod manifest identities, executable, runtime API and settings bytes. The selection name and the controller pack ID do not determine the dump.

Concurrent resolutions of the same inputs share a job. A recent result can come from memory. On disk, the service checks the identity record and dump digest before accepting a hit. A hit skips workspace preparation and the Factorio launch.

## Shared files across installations

```mermaid
flowchart LR
    subgraph CAS["Content-addressed storage"]
        A["Object b291cd…<br/>iron-plate.png"]
        B["Object c8337a…<br/>copper-plate.png"]
        C["Object a47f82…<br/>Factorio executable"]
        D["Object e139ab…<br/>Updated executable"]
    end

    subgraph F1["Factorio 2.1.25"]
        E["data/base/graphics/icons/iron-plate.png"]
        F["data/base/graphics/icons/copper-plate.png"]
        G["bin/x64/factorio"]
    end

    subgraph F2["Factorio 2.1.26"]
        H["data/base/graphics/icons/iron-plate.png"]
        I["data/base/graphics/icons/copper-plate.png"]
        J["bin/x64/factorio"]
    end

    E --> A
    H --> A
    F --> B
    I --> B
    G --> C
    J --> D

    style A fill:#176b4a,color:#fff
    style B fill:#176b4a,color:#fff
    style C fill:#245b91,color:#fff
    style D fill:#245b91,color:#fff
```

For stored copies, the [view builder](../../packages/service/src/definitions/views.js) creates a reusable directory tree with hard links to the retained objects. Equal bytes that require different executable permissions can need a separate copy. A mounted client runs directly from its registered directory. It needs no hard links across volumes.

## What a worker sees on a miss

```mermaid
flowchart TB
    CAS[(Content-addressed storage)]

    CAS -->|Stored installation| Game["Factorio 2.1.25<br/>Read-only installation"]
    Mount[Administrator mount] -->|Alternative| Game
    CAS --> M1["Maraxsis 1.0.0<br/>Read-only directory"]
    CAS --> M2["Additional mod<br/>Read-only directory"]

    Game --> A
    Game --> B
    Game --> C

    M1 --> B
    M1 --> C
    M2 --> C

    subgraph Jobs["Isolated resolution workspaces"]
        A["Pack A<br/>Settings + enabled mods"]
        B["Pack B<br/>Settings + enabled mods"]
        C["Pack C<br/>Settings + enabled mods"]
    end

    A --> DA["Definitions A"]
    B --> DB["Definitions B"]
    C --> DC["Definitions C"]

    DA --> Library[(Asset Library)]
    DB --> Library
    DC --> Library

    style CAS fill:#176b4a,color:#fff
    style Library fill:#176b4a,color:#fff
    style Game fill:#245b91,color:#fff
    style M1 fill:#245b91,color:#fff
    style M2 fill:#245b91,color:#fff
```

Each job links only the selected external mod directories into its private mod directory. The resolver writes a private configuration, enabled mod list and supplied startup settings. Unselected built-ins are explicitly disabled. Logs and output go to the job's temporary directory. Running instances keep their own configurations and mod lists.

A mounted client is checked on discovery and before a launch. By default the launch check hashes all files again. The [immutable installation setting](../service.md#shared-installation) permits a cheaper check of the tree, file identities and timestamps when the operator guarantees immutability.

## Resolve and validate

The service invokes `--dump-data`. The [run verifier](../../packages/asset-library/offline/definitions.js) checks the reported game version, full or Steam edition, mod checksums, prototype checksum and settings errors. It checks that the dump has the expected structure. A selected build constraint must also match.

The service saves the dump and identity, records a revision and removes the private workspace. A failed resolution cannot replace the revision of a newer [selection](10-revisions.md). The job runs under the service account. Only trusted clients and mods belong here.
