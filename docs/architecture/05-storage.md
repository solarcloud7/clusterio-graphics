# 05 · Content-addressed storage and retention

[Architecture](README.md) · [Diagrams](diagrams.md)

A path tells Factorio where to look. The digest tells the service which bytes belong there. Two paths can share bytes, and two revisions can use different bytes at the same path.

## What has an identity?

```mermaid
flowchart LR
    subgraph Sources[Source manifests]
        A[Factorio 2.1.25]
        B[Factorio 2.1.26]
        C[Factorio 2.1.27]
        D[Example Mod]
    end

    subgraph Storage[Content-addressed storage]
        X[Original Image A]
        Y[Original Image B]
    end

    A -->|iron-plate.png| X
    B -->|iron-plate.png| X
    C -->|iron-plate.png| Y
    D -->|custom-iron.png| X

    style X fill:#176b4a,color:#fff
    style Y fill:#176b4a,color:#fff
```

| Record | Contents |
|---|---|
| File object | Original bytes stored by SHA-256. A stored mod and a copied installation can reference the same object. |
| Source manifest | Relative paths, file digests, sizes, available PNG metadata and the source's identity. |
| Archive association | An external mod pin, archive digest, original root name and the corresponding manifest. |
| Revision | The installation and mod manifests, enabled versions, settings and verified definition identity. |
| Prepared result | An operation record and the digest of its output image. |

A [shared installation](../service.md#shared-installation) keeps its files on the administrator's volume. The service records a manifest and reads from that mount. The shared-object examples here show **stored copies**. Identical files on separate administrator-managed volumes still occupy space on those volumes.

## How a ZIP becomes a source

```mermaid
flowchart TD
    Z[Original mod ZIP] --> V[Verify archive identity]
    V --> E[Read individual entries]
    E --> H[Calculate file content identity]
    H --> Q{Object already exists?}

    Q -->|Yes| R[Reference existing object]
    Q -->|No| W[Store new object]

    R --> M[Create source manifest]
    W --> M

    M --> C[Record verified archive association]
    C --> D[Discard temporary ZIP]

    style R fill:#176b4a,color:#fff
    style W fill:#245b91,color:#fff
    style C fill:#176b4a,color:#fff
```

The archive wrapper is separate from the tree under it. A repack can have a different ZIP checksum but the same extracted tree. After [verification](04-source-acquisition.md) the service can reuse that tree and its definitions.

## Why file-level storage

```mermaid
flowchart TD
    A[Example mod 1.0 manifest]
    B[Example mod 1.1 manifest]

    A --> X[988 shared original images]
    B --> X

    A --> Y[12 original images]
    B --> Z[12 updated images]

    A --> L[Original Lua scripts]
    B --> N[Updated Lua scripts]

    style X fill:#176b4a,color:#fff
    style Y fill:#245b91,color:#fff
    style Z fill:#245b91,color:#fff
```

In this example a mod replaces 12 of 1,000 images and changes its scripts. The unchanged 988 images need no second stored copy. The updated scripts still affect which definitions Factorio produces.

## Retention

Removing a selection leaves its revision and sources in place. [Local cleanup](11-recovery.md#administrator-cleanup) protects referenced manifests and shared files. The prepared image cache is disposable. Rebuilding it needs the originals, including any files on a registered mount.
