# 11 · Failure, recovery, and administration

[Architecture](README.md) · [Diagrams](diagrams.md)

A failed request can affect a single layer, a named assignment or the entire connection. The status and the result's gaps identify different parts of the problem. A missing shadow can leave the body usable.

## Know what remains usable

```mermaid
flowchart TD
    C[Controller mod archives]
    F[Factorio client installation]
    M[External mod archives]

    F --> V
    M --> V
    C --> V

    subgraph L[Asset Library]
        V[Verify source contents]
        V --> S[Verified source inventory]
        S --> O[Original artwork]
        S -->|Selected pack| D[Resolved graphical definitions]
        O --> A[Asset access]
        D --> A
    end

    A --> CR[Chat Relay]
    A --> AT[Atlas]
    A --> FG[Factograph]

    style O fill:#176b4a,color:#fff
    style S fill:#176b4a,color:#fff
```

| Failure | Effect and response |
|---|---|
| Required name absent | Other assets remain available. Check the exact prototype, pack and declaration. Optional gaps do not block readiness. |
| Pinned mod missing or damaged | Supply the matching ZIP. A controller can resupply a matching archive from its mod store. A repaired request can recover without changing the revision. |
| Mounted installation changed or missing | Restore the registered files. The library checks them again by itself. After a disk that couldn't be read, that can take up to 30 minutes, or a restart. An intentionally different build needs its own registration. |
| Definition dump missing | A lookup that needs definitions can run the resolver again. Reads of a known original path or prepared digest can bypass the dump. |
| Prepared image damaged | Repeat the asset request to regenerate it from verified inputs. A direct read of the damaged digest can fail. |
| Controller unavailable | Direct clients can use retained service selections. The service cannot observe a newer controller default until reconciliation. |
| Service unavailable | New service requests fail. The controller can retain a verified publication through a temporary outage if its inputs are unchanged. Retention does not supply missing bytes. |

## Status and recovery

The [dashboard](../clusterio.md#dashboard-access) shows saved observations, including missing clients, pack resolution and per-application coverage. Direct [status and repair commands](../service.md#retention-and-repair) cover the selected inputs. The controller's synchronization state and the available publication's coverage can differ. See [controller recovery](../clusterio.md#status-and-recovery) for withdrawal conditions.

## Administrator cleanup

Removing an assignment or disconnecting an application does not delete originals. The [cleanup command](../../packages/service/src/storage/cleanup.js) requires exclusive local access. Its preview lists blocking selections and saved revisions, shared objects and exclusive bytes. Every saved revision protects its inputs, including former defaults.

Only an explicit `--apply` can remove an unreferenced source. Cleanup removes its associations, local view, exclusive stored objects and manifest. An administrator-managed client directory remains outside the store. There is no automatic expiry or forced retirement of a revision.
