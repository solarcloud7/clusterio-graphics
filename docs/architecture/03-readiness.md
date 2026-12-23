# 03 · Requirements, readiness, and partial availability

[Architecture](README.md) · [Diagrams](diagrams.md)

A pack can be ready with an empty image cache. Readiness answers whether the service can locate the declared inputs for the states it understands. It cannot guarantee that a later decode will succeed or that an application can draw a complete scene.

## Acquisition, coverage and preparation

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
        S -->|On request| P[Prepare and reuse layers]
        P --> I[Compose Factorio icons]
        S -->|Check definitions and files| R[Determine availability and readiness]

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

- **Acquisition** retains a complete verified source tree even when no application has declared a need.
- **Coverage** expands each applicable declaration against the resolved prototypes and checks the selected regions and originals. A client can declare a family, a name, a particular state or a PNG path. A required name with no match or an empty required family produces a gap.
- **Preparation** begins when a caller requests an image, layers or a visual digest. Discovery and coverage do no image processing.

## What status means

| Status | Meaning |
|---|---|
| `unselected` | The name has no assignment. |
| `acquiring` | A required installation or archive is missing. |
| `resolving` | The service is establishing the revision. |
| `available` | The selection pointer has a revision. Request status for its coverage. |
| `resolved` | Definitions are available and no needs have been checked. Coverage is `untested`. |
| `ready` | At least one need was checked and no required gaps remain. Optional gaps can still be present. |
| `incomplete` | Required gaps remain. Other verified layers are available. |
| `failed` | Resolution failed. The status includes a reason. |

The [coverage calculation](../../packages/service/src/assets/library.js) counts shared outputs once overall and once for each application that requests them. It records known preparation failures. A later successful request can clear a failure. A selector that omits an attachment cannot report its absence in coverage. See [graphical coverage](07-asset-selection.md#graphical-coverage).

## When a new renderer connects

A connection alone changes nothing. [Register a declaration](../service.md#declare-installed-applications) for the relevant selections. The service persists it and rechecks affected revisions. A renderer can request a verified signal body even if a missing shadow makes the pack incomplete. It decides whether to draw the partial result. Disconnecting leaves the declaration installed.

A direct status request checks current coverage. The [dashboard](../clusterio.md#dashboard-access) reads saved observations, so a refresh does not walk the pack or start a Factorio run.
