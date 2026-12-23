# 03 · Requirements, readiness, and partial availability

[Architecture](README.md) · [Diagrams](diagrams.md)

**Readiness describes coverage. Availability describes what a caller can use right now.** A missing shadow should never make an unrelated iron plate disappear. A ready pack should be able to satisfy a first request even with the acquisition host offline.

## Three decisions at different times

| Decision | Trigger | Scope |
|---|---|---|
| What to acquire | A new source enters the library | All original files, including artwork no installed application asks for |
| What must be usable | A pack revision or an application's declared requirements change | The combined required families and names of installed applications for that revision |
| What to process | An application requests an image | Only the work needed for the requested representation that has not already been done |

The distinction prevents two expensive mistakes. Acquiring only today's required images sends tomorrow's application back to the build host. Rendering everything during import spends time on states nobody may ever request.

```mermaid
flowchart TD
    C[Clusterio pack selection] --> D
    M[Verified game and mod sources] --> O
    M --> D
    Q[Application requirements] --> R

    subgraph L[Asset Library]
        O[Original artwork]
        D[Effective pack definitions]
        O --> S[Resolve requested asset]
        D --> S
        S --> P[Prepare and reuse layers]
        P --> I[Compose Factorio icons]
        S --> R[Determine availability and readiness]

        O --> A[Shared asset access]
        S --> A
        P --> A
        I --> A
        R --> A
    end

    A --> CR[Chat Relay]
    A --> AT[Atlas]
    A --> F[Factograph]
```

## Work out coverage

An application can declare a whole category or family, such as item icons or rail signals, and individual assets. It can distinguish required from optional artwork. Resolve family membership against the effective pack so a new mod can contribute a member without an application update.

Combine overlapping declarations. A requirement from one application still counts if another treats the same image as optional. Keep enough information to explain who is affected by a gap.

For a required asset, the service must be able to resolve its supported states to verified original files and provide the requested representation. A name in a definition dump alone is insufficient. A prepared PNG need not exist yet. If the library cannot establish coverage, it should report that uncertainty.

| Situation | Effect on readiness | What the application receives |
|---|---|---|
| All required inputs verified, no requests yet | Ready | First use can prepare a layer |
| An optional decoration is absent | Stays ready if all requirements are met | Explicit absence alongside usable results |
| A required named item does not exist in this revision | Incomplete | The missing name and the revision searched |
| The signal body is verified but a required shadow is damaged | Incomplete | The body, its placement, and the damaged shadow's identity |
| A required source is still being acquired | Incomplete | Verified assets immediately, with the pending dependency identified |

## When a new renderer connects

Suppose Chat Relay requires item icons and Atlas adds rail signals. Recheck coverage using the retained inventory and definitions. If the signal was already acquired and is understood, it can be served on first use. If a file is damaged or a graphical definition is unsupported, report the specific gap. The icon service remains usable.

The interactive diagram's **New app** scenario shows a pending source. That is an incomplete acquisition or recovery case. A normal completed import already acquired the pack's originals regardless of which applications were installed.

How applications register, amend, or retire declarations is an [open interface question](b-open-decisions.md). A temporary network failure should be distinguishable from an administrator removing an application.

---

Discussion records 06–16, 18, 20, 23. See the [source note](README.md#how-to-read-these-chapters).

[← Ownership and service boundaries](02-service-boundaries.md) · [Architecture](README.md) · [Source acquisition and verification →](04-source-acquisition.md)
