# 04 · Source acquisition and verification

[Architecture](README.md) · [Diagrams](diagrams.md)

**The service must own the exact files it verified.** Imagine approving a mod archive, resolving its definitions, and later opening the same filename to read an icon. Another process has replaced the archive. The checksum on the record is still the old one. The pixels belong to the replacement.

This happened in the [controlled audit](a-migration.md#the-replaced-archive). The failure was possible even though a verification step succeeded. Verification has to connect the bytes used for definitions to the bytes used at request time.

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
        O[Permanent Original Artwork]
        R[Resolved Definitions]
        L[Available Assets]

        I --> V
        V --> A
        V --> D
        A --> O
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

The diagram shows two results of import. Both depend on the same verified inputs. Only a compatible worker needs to run Factorio.

| Input | With Clusterio | Without Clusterio |
|---|---|---|
| Selection and enabled mods | The controller plugin describes the selected pack and pinned mods | An administrator selects retained sources or imports a configuration |
| Game and built-in modules | The service matches a full installation to the requested build and platform | The administrator registers a full installation or selects one already held |
| External mods | The plugin supplies access to missing archives from the mod store | The administrator supplies archives or references verified imports |
| Startup settings | The plugin supplies the pack's serialized startup settings | The importer supplies compatible settings or explicitly selects defaults |

Record the exact build, built-in selection, enabled mod names, versions and identities, dependencies, and startup inputs. Keep a pack label or controller ID for selection and reporting. A label cannot prove which files to open.

## The first import

1. **Check the inventory.** Match the requested source to a known verified manifest. A matching mod name and version alone do not establish a match. If the full installation is missing, report that dependency.
2. **Acquire what is missing.** Establish the expected archive identity and check the actual input, including the mod's name and version in `info.json`. Verify the installation's identity, platform, built-in versions, and matching metadata. Keep evidence of where those expectations came from.
3. **Take ownership.** Read the same verified inputs into immutable [file objects and manifests](05-storage.md). Preserve all files needed for a future combination. Reading, hashing, and validating inputs are acquisition costs. There is no crop, tint, or icon export here.
4. **Publish the verified association.** Establish that the recorded paths resolve to the retained files before advertising a complete source. Incomplete imports must never masquerade as complete manifests. Other verified sources remain usable.
5. **Resolve against those contents.** A definition worker and a later image worker must agree on the bytes for every referenced path, even if the original import directory disappears.

The exact trust policy for first registration without an independently supplied checksum remains [open](b-open-decisions.md). A digest calculated from a newly received file identifies those bytes. By itself it cannot tell us that this is the archive the operator intended.

## The repeat import

If Pack B adds Maraxsis, reuse every matching installation and mod manifest from A. Obtain the missing sources, including dependencies. An already verified archive with a known mapping to complete retained contents need not be downloaded again. A new archive may require reading all its entries to determine which bytes are new. Count this separately from storing or transforming the artwork.

## The failure this rules out

The red path below describes the audited implementation. The target design removes the second read of a mutable location.

```mermaid
flowchart TD
    A[Original mod ZIP] --> B[Create temporary copy]
    B --> C[Verify copy]
    C --> D[Resolve Factorio definitions]
    D --> E[Delete temporary copy]
    E --> F[Reopen original ZIP for artwork]
    F --> G[Render and publish]

    X[Original ZIP changes] -.-> F

    style X fill:#863d32,color:#fff
    style F fill:#863d32,color:#fff
```

After a replacement, an existing revision continues to use its retained original. If that original cannot be verified, mark the affected dependency unavailable. An intentionally updated archive belongs to a separately verified source. It cannot silently repair the old revision.

---

Discussion records 04, 15, 18–20, 23–26. See the [source note](README.md#how-to-read-these-chapters).

[← Requirements, readiness, and partial availability](03-readiness.md) · [Architecture](README.md) · [Content-addressed storage and retention →](05-storage.md)
