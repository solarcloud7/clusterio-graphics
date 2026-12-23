# Diagram guide and earlier designs

[Architecture](README.md)

The [interactive lifecycle](../asset-library-lifecycle.html) has six selectable cases. The [service overview](../service-architecture.md#where-the-clusterio-plugin-fits) shows the independent service and controller-only plugin. Start with those two diagrams for the agreed direction.

This guide locates the 39 Mermaid diagrams from the discussion. Each original appears once across the architecture chapters and the service overview. The [revision timeline](10-revisions.md#the-green-signal-changes-sides) adds a worked example of two overlapping jobs.

## Where to find the diagrams

| Discussion | Figures and context |
|---|---|
| 05–09 | [From pack to application](01-asset-lifetime.md) · [Early readiness model](#readiness-before-first-use) · [Train between rail layers](09-shared-client.md#atlas--a-train-on-elevated-rails) |
| 18 | [Audited delivery paths](a-migration.md) · [Replaced ZIP](04-source-acquisition.md#the-failure-this-rules-out) · [Proposed division of work](03-readiness.md) |
| 19 | [Verified inventory](11-recovery.md) · [A, B, and C sharing sources](01-asset-lifetime.md#follow-the-cost-across-three-packs) |
| 20–21 | [Storage behind the controller](#when-the-controller-was-in-the-read-path) · [Shared images](#from-original-images-to-complete-sources) · [First-use workers](#moving-image-work-off-the-import-host) · [Two simultaneous requests](12-acceptance.md#exercise-the-six-lifecycle-scenarios) |
| 22 | [Earlier in-process client](../service-architecture.md#original-shared-client-diagram) · [Client-side reuse](../service-architecture.md#avoiding-repeat-transfers) |
| 23 | [Full service and plugin diagram](02-service-boundaries.md) · [Archive request sequence](02-service-boundaries.md#what-the-plugin-does-on-a-change) · [All three clients](09-shared-client.md) |
| 24 | [Two import paths](04-source-acquisition.md#two-ways-to-introduce-the-same-pack) · [Definitions and originals](07-asset-selection.md) |
| 25 | [Archive-backed inventory and duplication](#why-the-archive-is-an-import-format) · [Shared mod manifests](05-storage.md#why-file-level-storage) · [Shared installation content](#sharing-files-across-builds-and-mods) |
| 26 | [Paths and file objects](05-storage.md) · [Build changes and the combined store](#sharing-files-across-builds-and-mods) · [ZIP import](05-storage.md#installations-and-mods-share-one-store) · [Resolver environment](#what-needs-to-be-temporary) · [Original or prepared](09-shared-client.md#shared-behavior) |
| 27 | [Shared installation paths and three isolated workspaces](06-definition-resolution.md#what-a-worker-sees-on-a-miss) |
| 28 | [Signal selection](07-asset-selection.md#resolve-a-request) · [Tint branches](08-processing.md#what-counts-as-the-same-work) · [Signals A, B, and C](08-processing.md#follow-a-change-one-layer-at-a-time) · [Iron and copper](07-asset-selection.md#the-iron-plate-test) · [Concurrent packs](08-processing.md#two-callers-one-preparation) · [Four responsibilities](README.md) |

## Why the drawings changed

The following sketches preserve the reasoning behind the direction. The notes identify where the discussion moved on. Expand a drawing to compare it with the linked chapter.

### Readiness before first use

**Earlier assumption.** The initial sketch put “Prepare missing artwork” before “Pack ready”. That would force a first render for every required image. [Chapter 3](03-readiness.md) separates verifying coverage from preparing pixels. A fresh, fully covered pack can be ready with an empty image cache.

<details>
<summary>Combining requirements in the first readiness sketch</summary>

```mermaid
flowchart TD
    A["Chat Relay requirements"] --> D
    B["Atlas requirements"] --> D
    C["Factograph requirements"] --> D

    D["Asset Library combines requirements"]
    E["Clusterio default mod pack"] --> F
    D --> F["Discover matching assets"]
    F --> G["Identify existing reusable artwork"]
    G --> H["Prepare missing artwork"]
    H --> I["Verify availability"]
    I --> J["Pack ready"]

    style D fill:#205c47,color:#fff
    style F fill:#205c47,color:#fff
    style G fill:#205c47,color:#fff
    style H fill:#205c47,color:#fff
    style I fill:#205c47,color:#fff
    style J fill:#214e78,color:#fff
```

</details>

### When the controller was in the read path

**Superseded deployment.** This design kept permanent storage centrally available, but callers still depended on a running controller. The [original client sketch](../service-architecture.md#original-shared-client-diagram) also assumed local, in-process calls for plugins. The [independent service](02-service-boundaries.md) keeps the useful central ownership while allowing clients to read known revisions through a controller outage.

<details>
<summary>The plugin as the route to storage</summary>

```mermaid
flowchart TD
    subgraph H[Build Host]
        F[Factorio Installation]
        D[Definition Resolution]
        V[Source Acquisition]
        F --> D
        F --> V
    end

    subgraph C[Clusterio Controller]
        M[Existing Mod Management]
        P[Asset Library Plugin]
        M --> P
    end

    subgraph L[Persistent Asset Library Storage]
        O[Original Artwork]
        I[Source Inventory]
        R[Mod Pack Definitions]
        K[Prepared Artwork Cache]
    end

    V -->|New original artwork| O
    V --> I
    D --> R
    M -->|Verified mod sources| V

    P <--> L

    P --> CR[Chat Relay]
    P --> AT[Atlas]
    P --> FG[Factograph]

    style O fill:#176b4a,color:#fff
    style I fill:#176b4a,color:#fff
    style R fill:#176b4a,color:#fff
    style K fill:#805c23,color:#fff
```

</details>

### Moving image work off the import host

**Retained decision.** A build host can disconnect before the first request for a particular signal. Readiness therefore requires originals and definitions to be usable by the service's image workers without that host. The earlier drawing shows the handoff. [Chapter 6](06-definition-resolution.md) now explains how the service can also resolve new combinations from retained sources.

<details>
<summary>Originals and definitions feed service-side workers</summary>

```mermaid
flowchart TD
    subgraph H[Build Host]
        F[Factorio Client]
        E[Source Acquisition]
        D[Definition Resolution]
        F --> E
        F --> D
    end

    subgraph L[Asset Library]
        subgraph S[Persistent Storage]
            O[Original Artwork]
            M[Graphical Definitions]
            K[Prepared Artwork Cache]
        end

        R[Asset Request]
        I[Interpret Graphical Definition]
        C{Already prepared?}
        W[Image Processing Workers]
        A[Return Asset]

        R --> I
        M --> I
        I --> C
        C -->|Yes| K
        C -->|No| W
        O --> W
        W --> K
        K --> A
        O -->|Original requested| A
    end

    E --> O
    D --> M

    subgraph Applications
        CR[Chat Relay]
        AT[Atlas]
        FG[Factograph]
    end

    A --> CR
    A --> AT
    A --> FG

    style O fill:#176b4a,color:#fff
    style M fill:#176b4a,color:#fff
    style W fill:#245b91,color:#fff
    style K fill:#805c23,color:#fff
```

</details>

### From original images to complete sources

**Expanded scope.** Identical images can be shared across releases. Only keeping images, however, would leave us unable to evaluate a previously unseen combination of scripts and settings after the original installation disappears.

<details>
<summary>Several source versions refer to one image</summary>

```mermaid
flowchart LR
    A[Base 2.1.25] --> X
    B[Base 2.1.26] --> X
    C[Another mod] --> X
    D[Base 2.1.27] --> Y

    subgraph O[Original Artwork]
        X[Image A]
        Y[Image B]
    end

    style X fill:#176b4a,color:#fff
    style Y fill:#176b4a,color:#fff
```

</details>

### Why the archive is an import format

**Earlier alternative.** Keeping ZIPs intact would preserve installation inputs. It would also store the same 988 unchanged images twice in this illustrative update. The [manifest alternative](05-storage.md#why-file-level-storage) preserves the required files and directory structure without requiring byte-for-byte recreation of a ZIP.

<details>
<summary>How the inventory originally pointed into archives</summary>

```mermaid
flowchart TD
    subgraph S[Permanent Verified Sources]
        F[Factorio 2.1.25]
        SA[Space Age 2.1.25]
        M[Maraxsis Archive]
        X[Additional Mod Archive]
    end

    subgraph I[Asset Inventory]
        A[Iron Plate]
        B[Elevated Rail]
        C[Maraxsis Machine]
        D[Modded Item]
    end

    A --> F
    B --> SA
    C --> M
    D --> X

    subgraph P[Mod Pack Definitions]
        PA[Pack A]
        PB[Pack B]
        PC[Pack C]
    end

    PA --> A
    PA --> B
    PB --> A
    PB --> B
    PB --> C
    PC --> A
    PC --> B
    PC --> C
    PC --> D

    style F fill:#176b4a,color:#fff
    style SA fill:#176b4a,color:#fff
    style M fill:#176b4a,color:#fff
    style X fill:#176b4a,color:#fff
```

</details>

<details>
<summary>Why archive-level storage repeats unchanged images</summary>

```mermaid
flowchart TD
    A[Maraxsis 1.0 Archive] --> X[988 unchanged images]
    A --> Y[12 original images]
    B[Maraxsis 1.1 Archive] --> Z[988 unchanged images]
    B --> W[12 updated images]

    style X fill:#805c23,color:#fff
    style Z fill:#805c23,color:#fff
```

</details>

### Sharing files across builds and mods

**Retained design.** These three views show progressively more detail. A new build can replace an executable while sharing textures and sounds. The two kinds of source manifest can reference the same file objects.

<details>
<summary>Three game releases with unchanged artwork</summary>

```mermaid
flowchart TD
    A[Factorio 2.1.25]
    B[Factorio 2.1.26]
    C[Factorio 2.1.27]

    A --> S[Shared unchanged artwork]
    B --> S
    C --> S

    A --> V1[Version-specific files]
    B --> V2[Version-specific files]
    C --> V3[Version-specific files]

    style S fill:#176b4a,color:#fff
```

</details>

<details>
<summary>Two game installations with changed executables and scripts</summary>

```mermaid
flowchart TD
    subgraph Versions[Factorio installations]
        A[2.1.25]
        B[2.1.26]
    end

    subgraph Objects[Shared object storage]
        EX1[2.1.25 executable]
        EX2[2.1.26 executable]
        LU1[Original Lua scripts]
        LU2[Updated Lua scripts]
        PNG[Unchanged artwork]
        SND[Unchanged sounds]
        NEW[New artwork]
    end

    A --> EX1
    A --> LU1
    A --> PNG
    A --> SND

    B --> EX2
    B --> LU2
    B --> PNG
    B --> SND
    B --> NEW

    style PNG fill:#176b4a,color:#fff
    style SND fill:#176b4a,color:#fff
    style NEW fill:#245b91,color:#fff
```

</details>

<details>
<summary>One object store shared by installations and mods</summary>

```mermaid
flowchart TD
    subgraph Manifests[Verified source manifests]
        F1[Factorio 2.1.25]
        F2[Factorio 2.1.26]
        M1[Maraxsis 1.0]
        M2[Maraxsis 1.1]
        X[Another Mod]
    end

    subgraph CAS[Shared immutable object store]
        A[Texture A]
        B[Texture B]
        C[Texture C]
        D[Lua Script D]
        E[Lua Script E]
        F[Sound F]
    end

    F1 --> A
    F1 --> B
    F1 --> F
    F2 --> A
    F2 --> B
    F2 --> F

    M1 --> B
    M1 --> C
    M1 --> D

    M2 --> B
    M2 --> C
    M2 --> E

    X --> A
    X --> C

    style A fill:#176b4a,color:#fff
    style B fill:#176b4a,color:#fff
    style C fill:#176b4a,color:#fff
```

</details>

### What needs to be temporary

**Refinement.** An early drawing put the entire reconstructed installation in a temporary environment. [The later design](06-definition-resolution.md) reuses read-only directory trees across resolutions. The job's configuration, selection, logs, and output remain private. A definition cache hit can bypass this whole environment.

<details>
<summary>The original temporary resolution environment</summary>

```mermaid
flowchart TD
    O[Immutable Object Store]
    F[Factorio Installation Manifest]
    M[Mod Manifests]
    P[Mod Pack Configuration]

    O --> W
    F --> W
    M --> W
    P --> W

    subgraph W[Temporary Resolution Environment]
        G[Reconstructed Factorio Installation]
        D[Reconstructed Mod Directories]
        S[Startup Settings]
        L[Enabled Mod List]
    end

    W --> R[Run Factorio offline]
    R --> E[Resolved Prototype Definitions]
    E --> V[Validate and retain definitions]
    V --> X[Release temporary environment]

    style O fill:#176b4a,color:#fff
    style V fill:#176b4a,color:#fff
```

</details>

[Return to the architecture guide](README.md)
