# 11 · Failure, recovery, and administration

[Architecture](README.md) · [Diagrams](diagrams.md)

**Contain a failure to the dependencies it affects.** The first implementation could lose valid high-resolution artwork when an unrelated standard sheet was damaged. Recreating that failure with a single all-or-nothing pack status would defeat the redesign.

## Know what remains usable

```mermaid
flowchart TD
    C[Clusterio mod management]
    F[Factorio client installation]
    M[External mod archives]

    F --> V
    M --> V
    C --> V

    subgraph L[Asset Library]
        V[Verify source contents]
        V --> S[Verified source inventory]
        S --> O[Original artwork]
        S --> D[Resolved graphical definitions]
        O --> A[Asset access]
        D --> A
    end

    A --> CR[Chat Relay]
    A --> AT[Atlas]
    A --> FG[Factograph]

    style O fill:#176b4a,color:#fff
    style S fill:#176b4a,color:#fff
```

Follow references from the failed input to the affected results. A failed verification is a reason to withhold that input. It is never a reason to substitute an unverified source with the same name.

| Failure | What callers can still use | What the service or operator does |
|---|---|---|
| Required name absent from effective definitions | Other assets, including optional ones | Report the missing name and revision. Check the pack selection and declaration |
| Original archive at the import location changes | All revisions whose retained copies still verify | Reject a mismatch against the old pin. Import a deliberate change separately |
| A required shadow is damaged and no verified copy remains | The signal body, light, and unrelated icons | Identify the layer and missing original. Reacquire the exact source and verify it |
| A prepared result is damaged | Other results and verified originals | Discard the invalid result and rebuild the requested operation from those inputs |
| Factorio rejects settings or loads an unexpected mod set | Already verified revisions | Reject the run. Report the failed input and retry only with matching inputs |
| Acquisition or definition worker goes offline | First use and repeat use for resolved, covered revisions | Wait for a compatible worker for missing sources or new definition runs |
| Image preparation is unavailable | Verified originals and independently usable prepared results | Report unfinished work. Retry missing preparation when capacity returns |
| Controller disconnects | Known revisions via the independent service | Label the last confirmed selection and reconcile missed changes on reconnect |
| Application loses contact with the service | Local verified results whose mapping to the pinned revision is known | Report other requests as unavailable. Recheck freshness before claiming a current selection |

If the library cannot establish an asset's relationship to the requested revision, a cached image with a familiar name proves nothing. Where a required dependency is lost, reflect the gap in readiness. An optional gap remains visible without blocking the pack.

## A useful failure report

For a partial rail signal, identify the revision, requested entity and state, each verified layer, and the specific failure. For example, “Pack B · elevated eastbound green signal · body and light available · required shadow failed source verification.” Explain which required declaration is affected. The caller can choose a preview, a label, or a delayed export.

When the exact shadow is restored, recheck the affected mapping and coverage. If the restored inputs and existing preparation verify, reuse that work. Restoring a file should not force a new render of every rail or icon.

## Administrator cleanup

There are three separate operations. Releasing scratch files ends a job. Discarding a derived cache trades future processing for space. Removing retained originals is an explicit administrative decision that can remove the ability to reproduce a revision.

Before permanent removal, identify affected manifests, retained revisions, active workers and renders, and any shared objects still required elsewhere. An unused pack association is insufficient evidence that its bytes are unused. Preserve shared objects and live jobs. A cleanup should explain which future combinations will require reacquisition. The exact preview, authorization, and recovery procedure is an [open operational decision](b-open-decisions.md).

---

Discussion records 03, 08, 13–16, 18–23, 25–28. See the [source note](README.md#how-to-read-these-chapters).

[← Revision changes and active work](10-revisions.md) · [Architecture](README.md) · [Acceptance criteria and evidence →](12-acceptance.md)
