# 10 · Revision changes and active work

[Architecture](README.md) · [Diagrams](diagrams.md)

A long render can finish on the revision it opened even when the default changes. A new lookup by selection name can point somewhere else. The [selection manager](../../packages/service/src/packs/selections.js) tracks these identities separately.

## Three kinds of identity

| Identity | What it answers |
|---|---|
| Selection name | Which assignment does a new job follow? |
| Generation | Is this still the same assignment of inputs to that name? |
| Revision | Which verified sources and definitions describe this artwork? |

A different input fingerprint creates a new generation. Repeating the same selection can reuse its generation. A retry checks the generation, and a late result cannot update a superseding assignment. A new generation can resolve to the same revision. The controller pack ID alone cannot identify either the revision or the pixels.

## The green signal changes sides

```mermaid
sequenceDiagram
    participant A as Atlas
    participant L as Asset Library
    participant P as Controller plugin
    participant F as Factograph
    A->>L: Begin map with current default
    L-->>A: Pin revision A
    P->>L: Select B
    L->>L: Resolve B and publish its revision
    F->>L: Begin blueprint with current default
    L-->>F: Pin revision B
    A->>L: Green signal for A
    L-->>A: Left frame with A placement
    F->>L: Green signal for B
    L-->>F: Right frame with B placement
    A->>A: Finish the map using revision A
```

In this example a mod changes the selected frame. Both frames use the same source strip. A direct reader holding A keeps A's interpretation. While B is pending, the new assignment can have no revision. The service does not silently substitute A for B.

## Before an external action

A direct service snapshot's asynchronous `assertCurrent()` checks the name, generation and revision against the service. A controller snapshot's synchronous `assertCurrent()` checks the publication held by the controller connection. Losing or replacing that publication invalidates the controller reader.

A renderer producing a map of A can use its pinned inputs throughout. An approval for the current default needs an additional check immediately before upload. Recheck the selected artwork as well as the snapshot, especially when the application adds [overlays](../chat-relay.md#controller-contract). A change notification tells the application to refresh. It does not authorize a write.
