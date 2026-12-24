# 02 · Ownership and service boundaries

[Architecture](README.md) · [Diagrams](diagrams.md)

The Clusterio plugin starts the service as a separate process on the controller. The same service can run on its own. It owns its storage and runs Factorio. The controller plugin follows the default pack and supplies missing archives. A direct client can keep reading a retained revision during a controller outage while the service and its sources remain accessible.

## Where the Clusterio plugin fits

```mermaid
flowchart TB
    subgraph Clusterio[Clusterio]
        C[Default pack and settings] --> P[Asset Library plugin]
        M[Mod store] -->|Requested archives| P
    end

    F[Full Factorio client]

    subgraph Library[Asset Library service]
        S[Verify installation and import mods] --> O[Original artwork]
        S --> D[Resolve pack definitions]
        O --> R[Resolve asset requests]
        D --> R
        R -->|New transformation| W[Image processing]
        W --> K[Prepared artwork cache]
        K -->|Reuse| R
    end

    P <-->|Pack sync and status| S
    F -->|Verified installation| S

    R <-->|Requests and artwork| Client[Shared client interface]
    Client --- CR[Chat Relay example]
    Client --- A[Atlas example]
    Client --- FG[Factograph example]

    style P fill:#805c23,color:#fff
    style R fill:#176b4a,color:#fff
    style Client fill:#245b91,color:#fff
```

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
        PW[Image processing]
        PC[Prepared Artwork Cache]

        API --> AC
        AC --> OS
        AC --> DR
        OS --> DR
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

    subgraph A[Example direct readers]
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

| Owner | Responsibility |
|---|---|
| Administrator | Supply a trusted full client, protect the service directory and grant access to readers. |
| Clusterio | Manage pack configuration, assignments and its mod store. Game servers can stay headless. |
| Controller plugin | Serialize startup settings, send version and archive pins, supply requested archives, expose a default-pack reader and relay authorized dashboard requests. |
| Service | Verify and retain sources, run the resolver, track selections, check declarations, select layers and prepare images. |
| Client and application | Pin a snapshot, retrieve verified bytes and handle partial results. The application controls layout and external actions. |

## What the plugin does on a change

```mermaid
sequenceDiagram
    participant C as Clusterio
    participant P as Plugin
    participant L as Asset Library

    C->>P: Default mod pack changed
    P->>L: Read current selection and submit pack with expected generation
    L->>L: Check verified source inventory
    L-->>P: Maraxsis archive required
    P->>C: Obtain existing mod archive
    C-->>P: Archive
    P->>L: Supply missing archive
    L->>L: Verify and retain the mod tree
    P->>L: Retry the same generation
    L->>L: Reuse or resolve definitions and check declared needs
    L-->>P: Pack availability and readiness
```

The [plugin](../../packages/plugin/controller/index.js) checks that the requested archive belongs to its own selection before opening it. Only a local administrator can supply a missing Factorio installation. The plugin reconciles on startup, on relevant changes and periodically. If the inputs change during synchronization, the old job cannot publish over the new one.

## Two ways to reach the service

```mermaid
flowchart TD
    subgraph External[Example direct clients]
        A[Atlas]
        F[Factograph]
        T[Third-party Application]
    end

    subgraph Clusterio[Clusterio Controller]
        CR[Chat Relay]
        P[Other controller plugins]
    end

    A --> C1[Asset Library Client]
    F --> C1
    T --> C1

    CR --> C2[Asset Library Client]
    P --> C2

    C1 -->|Authenticated HTTP| API
    C2 -->|In process| Bridge[Default pack provider]
    Bridge -->|Authenticated HTTP| API

    subgraph Library[Asset Library]
        API[Shared Asset Interface]
        API --> R[Asset Resolution]
        R --> W[Image processing]
        R --> O[Original Artwork]
        R --> D[Graphical Definitions]
        W --> K[Prepared Artwork Cache]
        R --> K
    end

    style API fill:#176b4a,color:#fff
    style C1 fill:#245b91,color:#fff
    style C2 fill:#245b91,color:#fff
```

`AssetLibrary.connectService` uses a URL and credential. A remote deployment can terminate TLS at a reverse proxy. `AssetLibrary.connect(context)` reaches the controller's provider in process. The provider uses a service connection and restricts reads to the current default. The two paths have different [freshness checks](10-revisions.md).
