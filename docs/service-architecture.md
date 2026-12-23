# Factorio Asset Library service

[Asset lifecycle](asset-library-lifecycle.html) · [Current catalog implementation](graphics.md)

The agreed direction is an independent Factorio Asset Library service. Clusterio tells the service which pack it selected. Chat Relay, Atlas and Factograph use the same client interface to request artwork directly from the service. These diagrams preserve the design discussion. See [service setup](service.md) and the [implementation report](architecture/implementation.md) for the current mechanisms and tested scope.

## Where the Clusterio plugin fits

```mermaid
flowchart TB
    subgraph Clusterio[Clusterio]
        C[Default pack and settings] --> P[Asset Library plugin]
        M[Mod store] -->|Requested archives| P
    end

    F[Full Factorio client]

    subgraph Library[Asset Library service]
        S[Import and verify original artwork] --> O[Original artwork]
        S --> D[Pack definitions]
        O --> R[Resolve asset requests]
        D --> R
        R -->|New transformation| W[Processing workers]
        W --> K[Prepared artwork cache]
        K -->|Reuse| R
    end

    P <-->|Pack sync and status| S
    F -->|Files and definitions| S

    R <-->|Requests and artwork| Client[Shared client interface]
    Client --- CR[Chat Relay]
    Client --- A[Atlas]
    Client --- FG[Factograph]

    style P fill:#805c23,color:#fff
    style R fill:#176b4a,color:#fff
    style Client fill:#245b91,color:#fff
```

The shared client is a library each application uses. It does not require a separate gateway. Chat Relay can run inside the controller and still call the service directly.

### When the default pack changes

1. The plugin reports the configured selection on startup, on relevant changes and after reconnecting. It includes the pack ID, exact game version, enabled mod versions, archive checksums and serialized startup settings.
2. The service checks its verified inventory. The plugin supplies access to missing mod archives through Clusterio. A library worker with the matching Factorio installation supplies game files and resolves the pack’s definitions from the verified inputs.
3. The service acquires all original artwork, including files no installed application currently requests. Originals remain available until an administrator explicitly cleans them up. The service prepares individual images on demand.
4. Applications declare requirements directly to the service. The service reports readiness and gaps to the plugin for display in Clusterio. A missing required layer prevents readiness. Independently verified layers remain accessible.
5. New default requests follow the new selection. A render already using the prior revision can finish against it. Retaining the original files alone is insufficient because each revision can assign different meanings to the same frames.

**Independence check.** With a pack acquired, stop the controller and the build host. Two external applications requesting the same previously unused layer of that known revision should receive one shared preparation. The service can report its last confirmed selection while Clusterio is unreachable. On reconnect the plugin reconciles the actual selection, including any changes it missed.

## Avoiding repeat transfers

The service shares preparation across connected applications. Each client can also retain verified bytes locally. Resolve the requested revision and state before reusing an image. A new pack can assign the same signal state to a different frame.

```mermaid
flowchart TD
    A[Application requests asset] --> B[Shared Asset Library Client]
    B --> C{Known current result?}
    C -->|Yes| D{Available locally?}
    C -->|No| E[Resolve through Asset Library]
    E --> D
    D -->|Yes| F[Return local artwork]
    D -->|No| G[Download missing artwork]
    G --> H[Verify and retain locally]
    H --> F

    style F fill:#176b4a,color:#fff
    style G fill:#245b91,color:#fff
```

## Original shared client diagram

This earlier sketch illustrates how different applications use the same asset interface. It assumed the service ran inside the controller. With the independent service, controller plugins also cross the service boundary. The in-process connection shown here belongs to the earlier proposal.

```mermaid
flowchart TD
    subgraph External[External Applications]
        A[Atlas]
        F[Factograph]
        T[Third-party Application]
    end

    subgraph Clusterio[Clusterio Controller]
        CR[Chat Relay]
        P[Other Plugins]
    end

    A --> C1[Asset Library Client]
    F --> C1
    T --> C1

    CR --> C2[Asset Library Client]
    P --> C2

    C1 -->|HTTPS| API
    C2 -->|In-process| API

    subgraph Library[Asset Library]
        API[Shared Asset Interface]
        API --> R[Asset Resolution]
        R --> W[Processing Workers]
        R --> O[Original Artwork]
        R --> D[Graphical Definitions]
        W --> K[Prepared Artwork Cache]
        R --> K
    end

    style API fill:#176b4a,color:#fff
    style C1 fill:#245b91,color:#fff
    style C2 fill:#245b91,color:#fff
```
