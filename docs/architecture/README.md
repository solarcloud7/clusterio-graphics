# Factorio Asset Library architecture

Clusterio's 32 px icons had already lost detail that the applications needed. The first design still depended on that export. A damaged standard sheet could block valid high-resolution artwork. Removing the sheet reader fixed that symptom, yet getting definitions through the same export still caused a second render.

That history explains why we trace a fresh pack **from selection to final use**. If we start measuring at the catalog, we can miss a full render upstream. If we stop at the texture reader, we can miss Atlas and Factograph each selecting and cropping the same frame downstream.

**Acquire each original once. Resolve what it means for each pack revision. Share each distinct image operation across the connected applications.** An application still decides how to use the result.

```mermaid
flowchart TB
    A["Original artwork<br/>What files do we own?"]
    B["Resolved definitions<br/>What does this pack mean?"]
    C["Prepared artwork<br/>What work have we already performed?"]
    D["Shared client interface<br/>What does the application need?"]

    D --> B
    B --> A
    B --> C
    A --> C
    C --> D

    style A fill:#176b4a,color:#fff
    style B fill:#805c23,color:#fff
    style C fill:#176b4a,color:#fff
    style D fill:#245b91,color:#fff
```

See the [implementation report](implementation.md) for the current code, the local checks and what still needs external evidence. Start operating the service with the [standalone setup](../service.md) or [controller guide](../clusterio.md).

## Reading order

### Part I · What the library promises

- **[01 · The lifetime of an asset](01-asset-lifetime.md)** — What changes when another pack or application arrives?
- **[02 · Ownership and service boundaries](02-service-boundaries.md)** — What belongs to the service, the plugin, and the applications?
- **[03 · Requirements, readiness, and partial availability](03-readiness.md)** — How can a pack be ready before the first crop?

### Part II · How a mod pack becomes usable

- **[04 · Source acquisition and verification](04-source-acquisition.md)** — How do we know the art came from the files Factorio used?
- **[05 · Content-addressed storage and retention](05-storage.md)** — What can two versions share, and what must we preserve?
- **[06 · Materialization and definition resolution](06-definition-resolution.md)** — Can we resolve a new combination without the original host or controller?

### Part III · How applications get artwork

- **[07 · Asset selection and mod overrides](07-asset-selection.md)** — Which pixels represent this state in this revision?
- **[08 · On-demand processing and reuse](08-processing.md)** — Have we already done the work to produce those pixels?
- **[09 · The shared client and its consumers](09-shared-client.md)** — What do Chat Relay, Atlas, and Factograph need to know?

### Part IV · What happens when things change or fail

- **[10 · Revision changes and active work](10-revisions.md)** — Can an old job finish after the default changes?
- **[11 · Failure, recovery, and administration](11-recovery.md)** — What remains usable, and who can remove originals?
- **[12 · Acceptance criteria and evidence](12-acceptance.md)** — Which observations would disprove the design?

### Reference

- **Appendix A · [Pre-service audit and migration gaps](a-migration.md).** What the earlier implementation did, what the audit observed, and what needs proof before moving consumers.
- **Appendix B · [Open design decisions](b-open-decisions.md).** Choices that still need evidence or a decision.
- **[Diagram guide and earlier designs](diagrams.md).** Find the original diagrams and see where later decisions changed an earlier sketch.

For a quick tour, open the [six interactive scenarios](../asset-library-lifecycle.html) in a browser and the [service overview](../service-architecture.md). Chapter 1 also walks through the scenarios in plain text.

## How to read these chapters

The chapters describe the agreed direction. Each opens with a decision and the reason for it. Examples illustrate the behavior. Proposals and unresolved details are called out explicitly. The [current catalog guide](../graphics.md) and [consumer guides](../consumers/README.md) describe the existing software. A design diagram alone provides no evidence that the software already works that way.

The numbered discussion records at the foot of each chapter refer to the original architecture conversation. Records 01–04 establish the motivation, 05–17 cover the lifecycle, 18 is the audit, 19–29 work through the design, and 30 sets the reading order. The transcript stays local. The reasoning, diagrams, and checks here can be read without access to it.

When a decision changes, record the problem it solves and the observation that would show it failed. Keep the [two independent audit questions](12-acceptance.md#two-questions-with-different-evidence) visible throughout migration.
