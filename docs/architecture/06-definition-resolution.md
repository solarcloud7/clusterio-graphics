# 06 · Materialization and definition resolution

[Architecture](README.md) · [Diagrams](diagrams.md)

**Give Factorio a normal installation while keeping the original files shared and immutable.** The engine can evaluate interactions between mods that a filename inventory cannot predict. Each new combination needs the right definitions. It should not need another private copy of every game file.

## Look for the answer before building a workspace

Compare the exact verified installation, enabled built-ins and external mod manifests, compatible startup inputs, and resolver compatibility. A known, validated result can be reused across pack names and entry points. Identical simultaneous requests should share the resolution. A settings change can require a fresh run even when every image is unchanged.

A valid hit should require neither walking the original installation again nor reconstructing the workspace. The service already recorded immutable identities during [acquisition](04-source-acquisition.md).

## What a worker sees on a miss

Materializing means presenting the paths described by a manifest so an ordinary program can open them. Create a reusable read-only view for the exact build and for each verified mod revision. An unchanged texture has multiple names in these views while its bytes remain shared.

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

| Location | Shared or private | Contents |
|---|---|---|
| Installation | Shared read-only | Executable, dependencies, `data`, built-ins, and matching `doc-html/runtime-api.json` |
| Selected external mod folders | Shared read-only contents, selected per job | Only the verified mod revisions for this job |
| Configuration and mod selection | Private | `config.ini`, `mod-list.json`, and `mod-settings.dat` when supplied |
| Write directory | Private | Logs, temporary data, and definition output |

Built-in content can be present on disk while disabled in the job's mod list. Two jobs using the same files can have different startup settings without interfering with each other.

```mermaid
flowchart TB
    CAS[(Content-addressed storage)]

    CAS --> Game["Factorio 2.1.25<br/>Read-only installation"]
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

## Resolve and validate

1. A compatible worker starts the verified full client with shared read data, private write data, and the selected mod directory. Factorio runs offline with `--dump-data`. The library never asks for an icon dump or Clusterio export.
2. Check the actual build, loaded mod set, and evidence that Factorio accepted the settings. Validate the definition output. A successful process exit alone is insufficient.
3. Retain the effective definitions with the exact input identities. Use the matching runtime API metadata to relate concrete types to categories. Bind graphical paths to the revision's manifests so [asset selection](07-asset-selection.md) can proceed without the workspace.
4. Release the private workspace on success or failure. A failed run must not replace an existing verified result.

## What we still need to prove

One proposed implementation uses file hard links on a compatible volume and read-only directory mappings for selected mods. A hard link shares file contents and permissions. A write through an alias can corrupt every reader. The worker needs enforced read-only access to shared inputs, and only its own scratch locations should be writable. Never link back to a mutable live installation.

The [existing resolver](../definitions.md) expects external ZIPs. Compare real Factorio results from verified archives against reconstructed folders, including a startup override. Check physical sharing, executable permissions, and isolation of concurrent jobs on each supported platform. The [filesystem mechanisms](b-open-decisions.md) remain proposals until these checks pass.

---

Discussion records 19, 23–27. See the [source note](README.md#how-to-read-these-chapters).

[← Content-addressed storage and retention](05-storage.md) · [Architecture](README.md) · [Asset selection and mod overrides →](07-asset-selection.md)
