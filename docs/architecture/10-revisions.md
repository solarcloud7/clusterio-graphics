# 10 · Revision changes and active work

[Architecture](README.md) · [Diagrams](diagrams.md)

**A revision can remain readable after it stops being the default.** An Atlas render might take long enough for an operator to change packs during the job. Revoking every old reader loses valid work. Letting each request follow the newest default can quietly produce a map that never existed.

## Three kinds of identity

| Question | Answer | When it can change |
|---|---|---|
| What should a new job use? | The selected pack or default | When the operator changes the selection |
| Which definitions and sources belong to my job? | The revision pinned when that job began | A new operation can choose another revision |
| Which prepared pixels can I reuse? | The resolved operation and verified output | When an input affecting pixels changes |

A pack can keep its name while startup settings change. Conversely, two selections can resolve to identical inputs. Scope selection and any change notification to the relevant assignment. A controller's numeric ID has meaning within that controller.

## The green signal changes sides

Both frames of a strip have been prepared. In A, green selects the left frame. A script in B changes green to select the right one. This is the **Pack switch** case in the [lifecycle diagram](../asset-library-lifecycle.html).

```mermaid
sequenceDiagram
    participant A as Atlas
    participant L as Asset Library
    participant P as Controller plugin
    participant F as Factograph
    A->>L: Begin map with current default
    L-->>A: Pin revision A
    P->>L: Select B
    L->>L: Resolve B and its mapping for green
    F->>L: Begin blueprint with current default
    L-->>F: Pin revision B
    A->>L: Green signal for A
    L-->>A: Left frame with A placement
    F->>L: Green signal for B
    L-->>F: Right frame with B placement
    A->>L: Finish map and release A
```

The old job can even request a layer it has never read before. Keeping its downloaded images would be insufficient. The service must retain its definitions and verified sources, plus access to preparation, for the duration of the job.

If B is incomplete, report B's availability and gaps for new default requests. Do not silently substitute A. A late completion for A must never undo the newer selection. If the client loses its connection, it must not claim a cached selection has just been confirmed.

## Why a Discord approval is different

Chat Relay can still read the pixels a reviewer saw under A. An upload for the current selection is a separate action. Before that action, check the current selection, the reviewed composition including badges, and Discord authorization. A stale approval needs review under the correct revision. Refreshing the pack alone never changes a Discord emoji.

**Can I finish this read?** depends on the pinned revision. **Can I publish this reviewed result now?** also depends on freshness and application policy.

The mechanism for retaining active revisions and recovering abandoned jobs is [open](b-open-decisions.md). A default switch releases no originals by itself.

---

Discussion records 13, 15–16, 22–23, 28–29. See the [source note](README.md#how-to-read-these-chapters).

[← The shared client and its consumers](09-shared-client.md) · [Architecture](README.md) · [Failure, recovery, and administration →](11-recovery.md)
