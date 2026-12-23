# 02 · Ownership and service boundaries

[Architecture](README.md) · [Diagrams](diagrams.md)

**The Factorio Asset Library is an independent service.** Clusterio integrates through a controller-only plugin. A controller restart should not take already acquired graphics away from Atlas or Factograph. A standalone user should be able to supply the same inputs without installing Clusterio.

The reason for having a shared dependency is that every application otherwise has to learn how Factorio packages, overrides, and draws the same graphics. Moving file reads into a common package solves only the first of those problems.

## Who owns each step

```mermaid
flowchart TD
    subgraph C[Clusterio]
        CP[Controller]
        MS[Mod Store]
        MP[Mod Packs]
        PL[Asset Library Plugin]

        CP --> PL
        MS --> PL
        MP --> PL
    end

    subgraph F[Factorio Asset Library Service]
        API[Service API]
        AC[Source Acquisition]
        DR[Definition Resolution]
        OS[Original Artwork Storage]
        DS[Pack Definitions]
        PW[Processing Workers]
        PC[Prepared Artwork Cache]

        API --> AC
        AC --> OS
        AC --> DR
        DR --> DS
        API --> DS
        API --> PW
        OS --> PW
        PW --> PC
        API --> PC
        API --> OS
    end

    PL <-->|Pack synchronization| API
    FC[Factorio Client Installation] --> AC

    subgraph A[Consuming Applications]
        CR[Chat Relay]
        AT[Atlas]
        FG[Factograph]
        EX[Third-party Applications]
    end

    CR --> CL[Shared Asset Library Client]
    AT --> CL
    FG --> CL
    EX --> CL

    CL <-->|Asset requests| API

    style PL fill:#805c23,color:#fff
    style API fill:#176b4a,color:#fff
    style CL fill:#245b91,color:#fff
```

The [short service overview](../service-architecture.md) shows the same boundary. The boxes inside the service describe responsibilities. Their process layout is [open](b-open-decisions.md).

| Owner | Responsibilities | Boundary |
|---|---|---|
| Clusterio | Manage its mod store, configured packs, defaults, and assignments | Core and its standard exporter stay untouched |
| Controller plugin | Report selection and configuration, serialize startup settings, provide access to missing archives, reconcile changes, and surface status | The plugin can disappear after acquisition without taking the originals with it |
| Asset Library service | Verify and retain sources, resolve definitions, interpret state, calculate coverage, coordinate image work, and serve results | Own the association between every answer and its revision |
| Shared client | Give every application the same way to declare requirements, select a revision, request assets, and receive changes | Hide transport and repeat transfers where verified local bytes suffice |
| Applications | Supply message, world, or blueprint context and decide how to present available results | Keep authorization for external actions, layout, and final scene composition here |

## What the plugin does on a change

On controller startup or reconnection, reconcile the effective selection with the service. On a change to game build, enabled mods, or startup settings, submit the updated description. A selection change can point to an already known revision. Removing a pack withdraws the Clusterio association. Source deletion requires a separate administrative action.

```mermaid
sequenceDiagram
    participant C as Clusterio
    participant P as Plugin
    participant L as Asset Library

    C->>P: Default mod pack changed
    P->>L: Submit pack description
    L->>L: Check verified source inventory
    L-->>P: Maraxsis archive required
    P->>C: Obtain existing mod archive
    C-->>P: Archive
    P->>L: Supply missing archive
    L->>L: Verify and acquire original artwork
    L->>L: Resolve graphical definitions
    L-->>P: Pack availability and readiness
```

Here the service lacks one archive. If it already owns the verified contents for that archive, the middle transfer disappears. If the controller cannot supply it, the library identifies what is missing. The controller can display that answer without reimplementing readiness.

## Why the service talks directly to applications

Chat Relay runs inside the controller but has the same art needs as an external consumer. Routing all reads through a plugin would make the controller a delivery dependency again. Applications use the shared client directly. There is no requirement for an application to mount a mod store, run Factorio, know the worker location, or invoke a Clusterio export.

Operators can still run Clusterio's own export for its own purposes. It can process overlapping art independently. The acceptance check is that selecting a fresh pack for the library never triggers or consumes that export, including indirectly to acquire definitions.

---

Discussion records 03–04, 18, 21–24. See the [source note](README.md#how-to-read-these-chapters).

[← The lifetime of an asset](01-asset-lifetime.md) · [Architecture](README.md) · [Requirements, readiness, and partial availability →](03-readiness.md)
