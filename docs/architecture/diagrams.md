# Diagram guide

[Architecture](README.md) · [Service setup](../service.md) · [Controller setup](../clusterio.md)

Start with [where the plugin fits](02-service-boundaries.md#where-the-clusterio-plugin-fits). To trace an individual image, follow [selection](07-asset-selection.md#resolve-a-request), [processing](08-processing.md#two-callers-one-preparation) and [transfer](09-shared-client.md#avoiding-repeat-transfers).

## Architecture diagrams

| Subject | Figures |
|---|---|
| Architecture overview | [Four responsibilities](README.md) |
| Asset lifetime | [From pack to application](01-asset-lifetime.md#from-pack-to-application) · [Follow the cost across three packs](01-asset-lifetime.md#follow-the-cost-across-three-packs) |
| Service boundaries | [Where the Clusterio plugin fits](02-service-boundaries.md#where-the-clusterio-plugin-fits) · [Who owns each step](02-service-boundaries.md#who-owns-each-step) · [What the plugin does on a change](02-service-boundaries.md#what-the-plugin-does-on-a-change) · [Two ways to reach the service](02-service-boundaries.md#two-ways-to-reach-the-service) |
| Readiness | [Acquisition, coverage and preparation](03-readiness.md#acquisition-coverage-and-preparation) |
| Source acquisition | [Two ways to introduce the same pack](04-source-acquisition.md#two-ways-to-introduce-the-same-pack) · [Why a replacement ZIP cannot change a saved revision](04-source-acquisition.md#why-a-replacement-zip-cannot-change-a-saved-revision) |
| Storage | [What has an identity?](05-storage.md#what-has-an-identity) · [How a ZIP becomes a source](05-storage.md#how-a-zip-becomes-a-source) · [Why file-level storage](05-storage.md#why-file-level-storage) |
| Resolution | [Shared files across installations](06-definition-resolution.md#shared-files-across-installations) · [What a worker sees on a miss](06-definition-resolution.md#what-a-worker-sees-on-a-miss) |
| Asset selection | [From definitions to files](07-asset-selection.md#from-definitions-to-files) · [Resolve a request](07-asset-selection.md#resolve-a-request) · [An icon override](07-asset-selection.md#an-icon-override) |
| Processing | [What counts as the same work?](08-processing.md#what-counts-as-the-same-work) · [Pack A prepares three layers](08-processing.md#pack-a-prepares-three-layers) · [Pack B changes the light](08-processing.md#pack-b-changes-the-light) · [Pack C replaces the body](08-processing.md#pack-c-replaces-the-body) · [Two callers, one preparation](08-processing.md#two-callers-one-preparation) · [Same frame in different revisions](08-processing.md#same-frame-in-different-revisions) |
| Client | [Shared client access](09-shared-client.md#shared-client-access) · [Shared behavior](09-shared-client.md#shared-behavior) · [Avoiding repeat transfers](09-shared-client.md#avoiding-repeat-transfers) · [Service and offline readers](09-shared-client.md#service-and-offline-readers) · [Atlas and drawing order](09-shared-client.md#atlas-and-drawing-order) |
| Revision changes | [The green signal changes sides](10-revisions.md#the-green-signal-changes-sides) |
| Recovery | [Know what remains usable](11-recovery.md#know-what-remains-usable) |

## Application diagrams

| Subject | Figures |
|---|---|
| Readers | [Consumer choices](../images/consumer-choice.svg) · [Icon lookup and ambiguity](../images/icon-selection.svg) |
| Maps and blueprints | [Atlas marker and texture paths](../consumers/atlas.md#one-texture-reader-two-kinds-of-output) · [Blueprint cover and scene](../images/blueprint-rendering.svg) |
| Controller consumers | [Chat Relay approval](../consumers/chat-relay.md#when-does-a-preview-become-an-upload) · [Surface Export destination](../consumers/surface-export.md#a-gateway-to-nauvis) |
| Icon sizes | [Export comparison](../images/export-comparison.svg) shows the capped catalog sizes. [Direct service reads](../graphics.md#icon-sizes) can return larger icons. |

The [interactive lifecycle](../asset-library-lifecycle.html) illustrates six cases. Its build host and pending acquisition steps reflect an earlier model. The [build-host drawing](../images/build-host.svg) shows the former catalog transfer. The controller now synchronizes with a service and opens snapshots on demand. The reader and blueprint illustrations show the local catalog and texture APIs. Controller icons come from the service and need no published sheet. See [service examples](../consumers/service.md) for direct requests.

## Storage examples and earlier models

- [Readiness before first use](#readiness-before-first-use) · earlier model
- [Controller as the storage gateway](#controller-as-the-storage-gateway) · earlier model
- [First-use processing](#first-use-processing) · earlier model
- [Shared images](#shared-images)
- [Inventory backed by archives](#inventory-backed-by-archives) · earlier model
- [Duplicate files in two archives](#duplicate-files-in-two-archives)
- [Three builds sharing artwork](#three-builds-sharing-artwork)
- [Different executables and scripts](#different-executables-and-scripts)
- [Installation and mod manifests](#installation-and-mod-manifests)
- [Temporary resolution environment](#temporary-resolution-environment) · earlier model

### Readiness before first use

Earlier model. This drawing puts preparation before readiness. [Coverage](03-readiness.md) checks declared needs without rendering. An empty set of needs leaves coverage untested.

<details>
<summary>Readiness before first use</summary>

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

### Controller as the storage gateway

Earlier model. The plugin synchronizes the default selection. [Direct readers](02-service-boundaries.md#two-ways-to-reach-the-service) use the service without routing image requests through the controller.

<details>
<summary>Controller as the storage gateway</summary>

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

### First-use processing

Earlier deployment. The service owns both [definition resolution](06-definition-resolution.md) and [image processing](08-processing.md). The separate build host shown here is absent.

<details>
<summary>First-use processing</summary>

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

### Shared images

Identical artwork can appear under several paths. A [source manifest](05-storage.md) also includes scripts and other files required by the resolver.

<details>
<summary>Shared images</summary>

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

### Inventory backed by archives

Earlier model. The service retains the extracted files and records the archive identity. A lookup does not reopen the original ZIP.

<details>
<summary>Inventory backed by archives</summary>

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

### Duplicate files in two archives

This example shows why the service stores individual files. The matching images in the two input archives share objects [after import](05-storage.md#why-file-level-storage).

<details>
<summary>Duplicate files in two archives</summary>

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

### Three builds sharing artwork

For stored copies, version-specific files and identical images can coexist in the same store. The version numbers illustrate the relationships.

<details>
<summary>Three builds sharing artwork</summary>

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

### Different executables and scripts

An unchanged texture or sound can keep its identity when code changes. An administrator-managed mount keeps files in its own directory.

<details>
<summary>Different executables and scripts</summary>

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

### Installation and mod manifests

The same stored file can supply different paths in different source trees.

<details>
<summary>Installation and mod manifests</summary>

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

### Temporary resolution environment

Earlier model. [Stored views](06-definition-resolution.md#what-a-worker-sees-on-a-miss) are reusable and mounted clients run in place. Only the job-specific configuration, mod links, settings, logs and output are temporary.

<details>
<summary>Temporary resolution environment</summary>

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
