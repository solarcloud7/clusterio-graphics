# A · Pre-service implementation and migration gaps

[Architecture](README.md) · [Diagrams](diagrams.md)

Read this as historical evidence. The [current implementation report](implementation.md) records the new ownership path and remaining limitations. Code links follow the maintained offline equivalents.

**Baseline.** The architecture review examined repository revision `68e0d557650abd44aadc77db4150d6977b9261cb`. The measurements below come from that review and describe generated fixtures. Production performance and the proposed service need separate verification.

## What the existing path gets right

The [definition resolver](../../packages/asset-library/offline/definitions.js) uses Factorio directly. A fresh library build does not require running Clusterio's standard exporter, reading its sheets, or having a running instance. That removed a real cause of repeated work. Keep Clusterio's independent export available for its own users.

The [current catalog](../graphics.md) supplies named icons, the [texture reader](../../packages/asset-library/offline/textures.js) preserves original PNG access, and the [artwork cache](../reuse.md) reuses completed icon compositions across packs. The implementation also avoids sending unchanged PNGs back to a controller that already holds them.

```mermaid
flowchart TD
    C[Clusterio default mod pack] --> H[Asset Library build host]
    H --> D[Resolve Factorio definitions]
    D --> E[Icon exporter]
    E --> K[Rendered icon cache]
    K --> P[Controller publication]
    P --> R[Catalog reader]
    R --> CR[Chat Relay]

    S[Original game files and mod ZIPs] --> E
    S --> T[Original texture reader]
    T --> A[Atlas]
    T --> F[Factograph]

    D -. Definitions remain on host .-> X[Consumer must establish the connection]
    X -.-> A
    X -.-> F

    A --> AA[Interpret frames and prepare layers]
    F --> FF[Interpret frames and prepare layers]

    style AA fill:#863d32,color:#fff
    style FF fill:#863d32,color:#fff
    style X fill:#863d32,color:#fff
```

The fork matters. The connected reader can find an icon by name. The texture reader can return a complete file given a source location. Neither establishes the whole path from a placed entity's state to the verified layers for a retained revision. The [consumer guides](../consumers/README.md) describe how Atlas and Factograph still fill that gap.

## The replaced archive

At the audited revision, the resolver verified a temporary ZIP for the definition run. Afterward, `buildFromGame` passed the original file locations into catalog construction. The [regression test](../../test/archive-ownership.test.js) now guards this boundary. See the [failure diagram](04-source-acquisition.md#the-failure-this-rules-out).

In the generated example, the original pixel's red channel was **77**. The archive at the original path was replaced after verification. The published pixel was **199**, while the recorded checksum still belonged to the original and the controller reported ready. Detecting a mismatch on a later rebuild did not correct the earlier answer.

This is why verified source ownership takes priority over optimizing delivery. Repeat this test with the original locations changed and then removed. The only acceptable answers are the retained original or an explicit gap for the affected dependency.

## Where work repeated

| Earlier audit observation | What it establishes |
|---|---|
| 1,026 layer operations for 514 distinct compositions from three original PNGs | Reusing complete icons does not give the [renderer](../../packages/asset-library/offline/render.js) a shared layer cache |
| An unchanged 515-icon rebuild rendered and transferred zero PNGs but decoded 515 during verification and another 515 on first read | Count the 1,030 decodes separately. A second warm reader reused the first reader |
| With three outputs on the controller and an empty host cache, the host rendered all three again and transferred zero | Possessing output bytes at one location does not tell another worker which operations have finished |
| Two requests to encode the same icon produced two encodes equal to stored PNG bytes | Measure delivery and conversions after measuring rendering |

Shared knowledge also matters for built-in mod identification and signal category lookup. The audit found these rules in multiple paths. A common definition of each rule keeps acquisition, the reader, and diagnostic capture from disagreeing. Preserve independent reference checks in [capture](../shared-capture.md).

## What would justify moving a consumer?

| Migration step | Evidence needed before retiring an existing path |
|---|---|
| Own verified sources and pin definitions | Replaced archive, removed source path, and standalone new-combination checks pass |
| Supply revision-aware graphical selection | Compare selected frame, tint, role, and placement with a reference, including mod overrides |
| Expose coverage and retain active work | A missing shadow leaves valid layers available. Old reads finish while stale current-selection actions are blocked |
| Share preparations and deliver them through the client | Instrument actual operations under simultaneous callers, warm reads, and cross-pack reuse |
| Move Chat Relay | Verify category coverage, actual composed previews, stale approval protection, and text fallback across all icon call sites |
| Move Atlas and Factograph | Compare original identities, variation and crop pixels, anchors, connected rails, scene order, and complete rendered examples |

A [connected reader test](../../packages/plugin/test/graphics.test.js) currently protects against stale results by invalidating readers on a switch. Preserve the intent of that check for current actions when introducing [pinned reads](10-revisions.md). A passing suite for the existing behavior does not prove that a long render can finish.

**What remains unverified.** Library tests and guides establish a contract. They cannot certify all external application call sites or all production workflows. Use the [two independent checks](12-acceptance.md#two-questions-with-different-evidence) before claiming success. Package publication and deployment are separate decisions.

---

Discussion records 01–04, 15, 18, 27–29. See the [source note](README.md#how-to-read-these-chapters).

[← Acceptance criteria and evidence](12-acceptance.md) · [Architecture](README.md) · [Open design decisions →](b-open-decisions.md)
