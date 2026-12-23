# 01 · The lifetime of an asset

[Architecture](README.md) · [Diagrams](diagrams.md)

**A new pack should cost only the work its new inputs require.** A second application should benefit from the first application's work even when they produce entirely different outputs.

The [interactive lifecycle](../asset-library-lifecycle.html) follows a rail signal through six situations. Its most revealing moment is a change of default pack. The same two frames can still be on disk, yet the correct answer to “which one is green?” can change.

## Follow one signal

1. **New pack.** Select Factorio and Space Age. The library verifies and preserves the complete sources, obtains the effective definitions for this combination, and connects their graphical references to verified files. It checks whether installed applications can obtain the art they require. No one has asked for a picture yet.
2. **First use.** The original build host disconnects. Atlas asks for an eastbound, elevated signal showing green. The service can select the body, light, and shadow from its own records. It prepares only the layers that need new work. Atlas decides where they appear on the map.
3. **A second application.** Factograph needs the same frame. The library shares its preparation even if both requests arrived together. Factograph places the image in a blueprint. Its layout is separate work.
4. **An override.** A mod changes the frame associated with green. Resolve the new combination's definitions. If both frames have already been prepared, changing the selection costs no new crops. If the new frame has never been requested, prepare only what is missing.
5. **A pack switch.** Atlas finishes the map it began against the old revision. A new job following the default receives the new selection. Every layer in either result can be traced to that job's revision.

```mermaid
flowchart TD
    A["Clusterio<br/>Selected mod pack"] --> B["Asset Library"]
    C["Factorio original artwork"] --> B
    D["Mod artwork and definitions"] --> B

    B --> E["Discover and identify assets"]
    E --> F["Resolve effective artwork"]
    F --> G["Prepare and reuse assets"]

    G --> H["Chat Relay"]
    G --> I["Atlas"]
    G --> J["Factograph"]
    G --> K["Future applications"]

    H --> L["Discord presentation"]
    I --> M["World map rendering"]
    J --> N["Blueprint rendering"]
    K --> O["Application-specific presentation"]

    style B fill:#205c47,color:#fff
    style E fill:#205c47,color:#fff
    style F fill:#205c47,color:#fff
    style G fill:#205c47,color:#fff
```

This diagram follows the Clusterio entry point. A [standalone import](04-source-acquisition.md) reaches the same library. Preparation begins when an application asks for a representation that needs it.

## Follow the cost across three packs

These three packs illustrate the cost of adding a mod and resolving a different combination of mods. Each row assumes the previous import succeeded.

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

| Pack | Newly acquired sources | Work that may still be needed |
|---|---|---|
| A · Factorio 2.1.25 with Space Age | The complete matching installation and its built-in content | Resolve A, then prepare requested images |
| B · A plus Maraxsis | Only the missing mod and any missing dependencies | Resolve B because a mod can rewrite existing definitions |
| C · B plus another mod | Only the additional sources absent from the inventory | Resolve C and prepare any newly requested transformations |
| A different name for B with identical inputs | None | Reuse B's verified definitions and prepared results |

A fresh application changes what must be available. It does not cause another installation import. A changed startup setting can require a new definition run with **zero new source files**. These differences are why a single “build pack” operation hides too much.

## Read the failure cases too

A newly installed application can use the rails already available while a missing signal is reported. If the shadow is damaged, expose the verified body and identify the shadow. If the archive at a familiar path changes, keep using the retained verified original or report the gap. Never put the replacement pixels under the old identity.

These outcomes are exercised by the **New app**, **Missing layer**, and **ZIP mismatch** scenarios. [Chapter 12](12-acceptance.md) specifies what to measure for all six.

---

Discussion records 03, 05–17, 19–20, 28. See the [source note](README.md#how-to-read-these-chapters).

[Architecture](README.md) · [Ownership and service boundaries →](02-service-boundaries.md)
