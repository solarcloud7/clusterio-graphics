# 12 · Acceptance criteria and evidence

[Architecture](README.md) · [Diagrams](diagrams.md)

**Measure the complete user workflow.** The original failure survived passing tests because the tests started after another exporter had already processed the artwork. Evidence has to begin with selecting a new pack and end with the result an application uses.

These are acceptance checks for the target architecture. The [implementation report](implementation.md) links the checks to current evidence and lists remaining gaps. [Appendix A](a-migration.md) records the evidence available from the earlier review.

## Two questions with different evidence

1. **Does Chat Relay get every Factorio icon through the Asset Library?** Trace ordinary messages, previews, inventory, approval, and synchronization, including quality badges and fallbacks. A library-side fixture can prove the supplied contract. It cannot establish coverage of every call site in a separate application.
2. **Does a complete fresh pack workflow process the same source artwork more than once?** Start before pack selection. Observe both the library and Clusterio's export path, plus preparation in consumers. An independent catalog and zero transferred images can coexist with redundant rendering.

A correct answer to either question leaves the other open. Clusterio's separate operator-initiated export remains available. Identify such a run independently of work caused by the library.

## Establish a repeatable baseline

Use generated images with distinguishable frames, a shared background, and an optional shadow. Include an original strip whose full contents differ from its first frame. Use a mod that can redirect iron plate to copper plate and a startup setting that changes the mapping. Store test work in temporary directories. For engine comparisons, use a matching full client outside Git.

Record the exact revision, verified inputs, expected frame or visible pixels, original byte identity where required, and any application presentation. Begin with empty caches. Keep them for repeat runs. Compare actual outputs as well as counters. A renderer that skips all work and serves the wrong frame is still broken.

## Exercise the six lifecycle scenarios

| Scenario | Action | Observable result that must hold |
|---|---|---|
| New pack | Select a never-seen pack with no previously exported graphics | Acquire all original sources, including unused art. Resolve definitions without starting or reading the standard export. Coverage can be ready with zero image transformations |
| First use | Disconnect the controller and acquisition host after readiness. Have two clients request an unseen frame with the same tint concurrently | Both receive the correct verified layer. One shared crop and one shared tint run. A warm repeat adds neither |
| New app | Add a renderer requiring rails and a missing signal, then restore the signal | Rails are available immediately. Only the required gap blocks readiness. An optional absence alone does not. No complete reimport occurs |
| Missing layer | Damage the required shadow with no other verified copy | The response identifies the shadow and returns the valid body and light. Unrelated icons remain usable |
| ZIP mismatch | Replace the external ZIP after verification and before image access | The old revision serves its retained original or reports the exact dependency unavailable. Replacement pixels under the old pin always fail the check |
| Pack switch | Pin A, select B with green remapped, then request green from both | A completes with the left frame, B uses the right. If both were prepared, zero new crops or tints run. A stale approval cannot authorize a current upload |

```mermaid
sequenceDiagram
    participant A as Atlas
    participant L as Asset Library
    participant W as Processing Worker
    participant F as Factograph

    A->>L: Request green signal
    L->>L: Check prepared artwork
    L->>W: Prepare missing layer
    F->>L: Request same green signal
    L->>L: Existing preparation in progress
    W-->>L: Prepared layer
    L->>L: Store result once
    L-->>A: Return layers
    L-->>F: Return layers
```

The two clients can still draw two different scenes. Count the shared preparation and the two placements separately.

## Check reuse beyond a single job

- Import A, then B with Maraxsis, then C with an additional mod. Inventory growth should match distinct new files. Existing manifests and unchanged layer operations remain reusable. Import B under another name and expect no new definition run.
- With Clusterio and original import paths unavailable, use a compatible resolver to build a previously unseen combination of retained sources. Compare the effective prototypes, selected artwork, and startup behavior against a reference run. This tests more than serving a cached revision.
- Compare original archives and reconstructed mod directories. Verify matching executable and modules, settings, and graphical selections. Run concurrent jobs with different settings. Shared inputs must remain unchanged and private output must not cross jobs.
- Change only an offset, then only a tint, then one layer's source. Expect no new layer pixels, one new tint, then only missing work for the new source. Account separately for a requested flattened composite.
- Attempt cleanup while two revisions share an object and one render is active. Confirm the remaining revision and active job keep the exact source they need.

## Record the work separately

| Measure | Why it needs its own line |
|---|---|
| Source transfers, verification reads, and newly stored bytes | A new archive may need inspection even when all its images already exist |
| Definition runs, cache hits, and workspace creation | New settings can change meaning without changing any artwork |
| Decodes, crops, tints, resizes, composites, and encodes by operation | A completed icon cache can hide repeated preparation of a common layer |
| Verified cached reads, concurrent callers sharing a job, and repair attempts | Distinguishes reuse from retries and repeated decoding |
| Network payloads and client cache hits | Two downloads can share one preparation. Zero transfers can hide two renders |
| Thumbnails, Discord badges, map and blueprint drawing | Presentation work is expected. Reimplementing Factorio frame selection in each application is a regression |

For every run record what was tested locally, what was deployed, and what remains unverified. A useful failure report connects the unexpected work or pixels to a specific source, revision, operation, and caller.

---

Discussion records 03–04, 11–18, 21–29. See the [source note](README.md#how-to-read-these-chapters).

[← Failure, recovery, and administration](11-recovery.md) · [Architecture](README.md) · [Current implementation and migration gaps →](a-migration.md)
