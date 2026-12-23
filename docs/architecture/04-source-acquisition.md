# 04 · Source acquisition and verification

[Architecture](README.md) · [Diagrams](diagrams.md)

The service must resolve definitions and read artwork from the same files. A filename can survive a replacement, so the service binds each imported tree to verified content before making it available.

## Two ways to introduce the same pack

```mermaid
flowchart TD
    subgraph CI[With Clusterio]
        C[Clusterio Controller]
        M[Mod Store]
        P[Controller Plugin]
        C --> P
        M --> P
    end

    subgraph SA[Without Clusterio]
        U[Administrator]
        Z[Local Mod Archives]
        S[Mod Pack Configuration]
        U --> S
        Z --> S
    end

    P --> I
    S --> I

    subgraph AL[Factorio Asset Library]
        I[Import Mod Pack]
        V[Verify Source Inventory]
        A[Acquire Missing Original Artwork]
        D[Resolve Mod Pack Definitions]
        O[Verified sources]
        R[Resolved Definitions]
        L[Available Assets]

        I --> V
        V --> A
        V -->|Complete| D
        A --> O
        A -->|Recheck| V
        D --> R
        O --> L
        R --> L
    end

    F[Full Factorio Installation] --> V

    L --> APP[Consuming Applications]

    style I fill:#245b91,color:#fff
    style V fill:#245b91,color:#fff
    style O fill:#176b4a,color:#fff
    style R fill:#176b4a,color:#fff
```

| Input | Controller | Standalone |
|---|---|---|
| Game | The plugin sends an exact version. A partial target requires a matching configured version. | The selection specifies an exact version and can pin an installation manifest and build. |
| Mods | The plugin reports enabled built-ins and external pins. It streams missing ZIPs from the mod store. | The importer uses the configured archive paths for missing pins. |
| Startup settings | The plugin serializes the sorted startup values with Clusterio's `ModPack` serializer. | The configuration supplies compatible settings bytes or omits them for defaults. |

Both paths require a full client on the service machine. There is no HTTP installation upload. A mod can also be [imported on its own](../service.md#import-a-mod-without-a-pack) and browsed before a pack uses it.

## Installation verification

An operator chooses trusted files. The service checks the directory tree, executable, matching runtime API document, built-in metadata and base graphics. It records file identities and PNG dimensions where available. The full client confirms its build, edition and loaded mod set during resolution. A game version alone cannot authenticate the installation.

The service can index a read-only mount in place or [store a copy](../service.md#stored-copy). An imported copy remains usable after the original directory is removed. An indexed mount has to remain accessible.

## Why a replacement ZIP cannot change a saved revision

```mermaid
flowchart TD
    A[Original mod ZIP] --> B[Stage the archive stream]
    B --> C[Verify pin, entries and mod metadata]
    C --> D[Publish the verified file tree]
    D --> E[Discard the staged ZIP]
    D --> F[Read definitions and artwork from that tree]
    F --> G[Prepare requested layers]

    X[Replacement archive] -. New import .-> B

    style X fill:#863d32,color:#fff
    style F fill:#863d32,color:#fff
```

The [importer](../../packages/service/src/acquisition/sources.js) checks the archive SHA-1 against the pin, records its SHA-256 and rejects a conflict with an earlier import. It checks the root, paths, entry types, sizes, CRCs and the name and version in `info.json`. It publishes the archive association after committing the tree.

A later request uses the [retained manifest](05-storage.md), even if the operator has replaced the source ZIP. Repair needs a matching archive. A deliberate version change uses its own pin.
