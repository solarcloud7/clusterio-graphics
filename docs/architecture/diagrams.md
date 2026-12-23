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
| Pack lifecycle | [Interactive walkthrough of six scenarios](../asset-library-lifecycle.html) · [Controller and service exchange](../images/build-host.svg) |

The reader and blueprint drawings show the local catalog and texture APIs. Controller icons come from the service on demand. See [service examples](../consumers/service.md) for direct requests.

## Service and storage diagrams

- [Readiness before first use](#readiness-before-first-use)
- [Two routes to the service](#two-routes-to-the-service)
- [First-use processing](#first-use-processing)
- [Shared images](#shared-images)
- [From a mod ZIP to retained files](#from-a-mod-zip-to-retained-files)
- [Duplicate files in two archives](#duplicate-files-in-two-archives)
- [Three builds sharing artwork](#three-builds-sharing-artwork)
- [Different executables and scripts](#different-executables-and-scripts)
- [Installation and mod manifests](#installation-and-mod-manifests)
- [Resolving a pack](#resolving-a-pack)

### Readiness before first use

A selection can have a revision while its image cache is empty. [Coverage](03-readiness.md) checks the artwork that applications have declared for that selection.

```mermaid
flowchart TD
    R["Resolved pack revision"] --> C
    A["Each app’s required<br/>and optional needs"] --> C
    C["Check files, definitions,<br/>regions and known failures"] --> Q{"Any required gaps?"}
    Q -->|Yes| I["Incomplete<br/>Report the gaps"]
    Q -->|No| N{"Outputs checked?"}
    N -->|No| U["Resolved<br/>Coverage untested"]
    N -->|Yes| V["Ready<br/>Optional gaps allowed"]

    I --> S["Serve verified assets<br/>on request"]
    U --> S
    V --> S

    style U fill:#245b91,color:#fff
    style I fill:#805c23,color:#fff
    style V fill:#176b4a,color:#fff
```

An empty required family counts as a gap even when there is nothing to check. A status request rechecks coverage. The [dashboard](../clusterio.md#dashboard-access) reads the saved result. Neither operation prepares images.

### Two routes to the service

The [controller plugin](02-service-boundaries.md#where-the-clusterio-plugin-fits) follows Clusterio’s default pack. A standalone application can open a named selection directly.

```mermaid
flowchart TD
    subgraph C["Clusterio controller"]
        D["Default pack<br/>and mod store"] --> P
        I["Controller consumer"] <-->|Icon snapshot| P["Asset Library plugin"]
    end
    P <-->|Pack sync and capped icons| S
    A["Direct client<br/>Service URL and token"] <-->|Pinned reads| S
    subgraph L["Asset Library service"]
        S["Service API"] --> R["Resolve selections<br/>and serve artwork"]
        R --> V[("Sources, definitions<br/>and prepared images")]
    end
    F["Registered full<br/>Factorio client"] --> R

    style P fill:#805c23,color:#fff
    style S fill:#245b91,color:#fff
    style V fill:#176b4a,color:#fff
```

The plugin sends the versions, startup settings and any missing mod ZIPs. It checks that the publication still matches the default. A [direct reader](../consumers/service.md) can continue using its retained revision during a controller outage while the service and its sources remain accessible.

### First-use processing

The service selects the source for each request from the pinned revision. An original PNG or a whole, untinted sprite needs no transform. For a layer that needs a transform, the service shares each [operation](08-processing.md) by its inputs and parameters.

```mermaid
flowchart TD
    Q["Pinned snapshot"] -->|Original path| O["Verify the original PNG"]
    Q -->|Sprite layer| L["Select the frame<br/>and verify its source"]
    L --> K["Key each crop or tint by<br/>input digest and options"]
    K --> P{"Already running?"}
    P -->|Yes| J["Join the work"]
    P -->|No| C{"Valid cached result?"}
    C -->|Yes| H["Reuse PNG"]
    C -->|No| W["Process once<br/>and save PNG"]
    J --> R["Return layer reference<br/>and placement"]
    W --> R
    H --> R
    R --> B["Client reads bytes<br/>by digest as needed"]
    O --> B

    style O fill:#176b4a,color:#fff
    style J fill:#245b91,color:#fff
    style H fill:#176b4a,color:#fff
    style W fill:#805c23,color:#fff
```

The same pixels can have different offsets in two revisions. The service reuses the pixels and returns each revision’s placement separately. The client can [reuse verified bytes](09-shared-client.md#avoiding-repeat-transfers) it already has.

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

### From a mod ZIP to retained files

A pack pins the archive by name, version and SHA-1. During [import](05-storage.md#how-a-zip-becomes-a-source), the service also checks SHA-256 against any supplied or previously recorded value.

```mermaid
flowchart TD
    Z["Stage the incoming ZIP"] --> P{"Checksums match?"}
    P -->|Yes| M{"Valid tree, entries<br/>and mod metadata?"}
    M -->|No| X["Reject import<br/>Keep prior sources intact"]
    P -->|No| X
    M -->|Yes| O["Store distinct files<br/>by SHA-256"]
    O --> T["Save paths and file digests<br/>in the mod manifest"]
    T --> A["Record the archive identity<br/>and its manifest reference"]
    A --> D["Discard the staged ZIP"]
    X --> D
    A --> R["Resolve packs and<br/>read retained files"]

    style X fill:#805c23,color:#fff
    style T fill:#176b4a,color:#fff
    style R fill:#245b91,color:#fff
```

Validation covers the root directory, paths, entry types, sizes, CRCs and the name and version in `info.json`. A [replacement ZIP](04-source-acquisition.md#why-a-replacement-zip-cannot-change-a-saved-revision) cannot change the files a saved revision uses.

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

### Resolving a pack

The [resolver](06-definition-resolution.md) looks up the exact game, source manifests, enabled mods and settings. Simultaneous requests for the same inputs share a job.

```mermaid
flowchart TD
    Q{"Verified definitions<br/>for these inputs?"}
    Q -->|Yes| H["Reuse the result<br/>No launch"]
    Q -->|No| C{"Private workspace<br/>Which installation?"}
    C -->|Mounted| M["Verify the mount<br/>for in-place use"]
    C -->|Stored| V["Open the stored<br/>installation view"]
    M --> W
    V --> W
    W["Link verified mod trees<br/>Set mod list and settings"]
    W --> F["Run the full client<br/>with --dump-data"]
    F --> K["Check the log and dump<br/>Remove the workspace"]
    K -->|Valid| S["Save definitions<br/>and revision"]
    K -->|Failed| E["Report the failure"]

    style H fill:#176b4a,color:#fff
    style F fill:#245b91,color:#fff
    style S fill:#176b4a,color:#fff
    style E fill:#805c23,color:#fff
```

The [dump runner](../../packages/asset-library/offline/definitions.js) removes the private workspace on success or failure. It reads the dump into memory before cleanup so the service can save the verified result. The service checks the reported game version, edition, loaded mods, checksums and settings errors. A requested build must match before the selection can use the result. The shared files stay in place. Running games keep their own mod lists and settings.
