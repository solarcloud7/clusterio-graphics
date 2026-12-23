# 05 · Content-addressed storage and retention

[Architecture](README.md) · [Diagrams](diagrams.md)

**Store each distinct file once and preserve every source's directory structure.** The library must be able to answer both “do I already have these bytes?” and “which file did this revision mean by that path?” A global collection of PNGs answers only the first question.

## What has an identity?

| Record | What it identifies | Why it matters |
|---|---|---|
| File object | Exact original bytes, addressed by a content digest | Identical bytes under different paths can share storage |
| Source manifest | One verified installation or mod, its original tree, file identities, and necessary metadata | The same filename can mean different bytes in different versions |
| Pack revision | The verified build, enabled source identities and selections, and startup inputs | The same files can yield different definitions |
| Prepared representation | A specific transformation of verified inputs, with a separate identity for its output bytes | Different names can share the work and different operations can produce identical output |

For example, a mod can call its copy `custom-iron.png` while two game versions retain `iron-plate.png`. A later game version can keep that name and change the pixels. The arrows record the distinction.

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

## Installations and mods share one store

Preserve the executable and its execution metadata, libraries, built-in modules, runtime API metadata, scripts, textures, locale files, sounds, and remaining source files. Record the build, operating system, and architecture needed to reconstruct a runnable installation. Original PNG bytes include every frame and mip level. Re-encoding an image can lose the very bytes a consumer needs to verify.

For a mod, keep the original directory structure and files, including `info.json` and scripts that affect other prototypes. Record which verified archive supplied the tree. The archive checksum used at import and the identities of the individual extracted files answer different questions.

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

    M --> C[Verify complete import]
    C --> D[Discard temporary ZIP]

    style R fill:#176b4a,color:#fff
    style W fill:#245b91,color:#fff
    style C fill:#176b4a,color:#fff
```

“Discard temporary ZIP” applies to the library's disposable staging copy after successful verification. Clusterio controls its own archive. Keeping the exact compression, entry order, and ZIP headers is outside the agreed preservation requirement. A reconstructed folder must trace back to its manifest. Repacking it cannot establish the original archive checksum.

## Why file-level storage

Consider an illustrative update with 1,000 images. Twelve change. Storing both complete archives permanently would retain the other 988 twice. With two manifests, either version can be reconstructed from the shared set plus its twelve distinct images. Scripts have their own identities and can change independently.

```mermaid
flowchart TD
    A[Maraxsis 1.0 Manifest]
    B[Maraxsis 1.1 Manifest]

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

Deduplication crosses installation and mod boundaries. A renamed file can be free of additional payload storage even when its new path changes the manifest. Conversely, a one-frame edit to a large sheet produces a new file object. Detecting unchanged subregions would itself cost work. File-level storage makes no promise of frame-level deduplication inside a changed source.

## Keep originals and caches on different schedules

- **Original files and their manifests** stay until explicit administrator cleanup. Removing a pack or application never authorizes deleting them.
- **Definitions and their source associations** must remain usable for retained revisions and active work. A former default may still have readers.
- **Materialized directories** can be rebuilt from the manifests. An active worker must finish before its directories disappear.
- **Prepared images and client caches** can be reconstructed. Losing one causes a cache miss, never a change of source.

A safe cleanup has to account for every shared reference, including live work. The [recovery chapter](11-recovery.md) describes that constraint. The mechanics of reclamation remain open.

---

Discussion records 19–21, 24–27. See the [source note](README.md#how-to-read-these-chapters).

[← Source acquisition and verification](04-source-acquisition.md) · [Architecture](README.md) · [Materialization and definition resolution →](06-definition-resolution.md)
