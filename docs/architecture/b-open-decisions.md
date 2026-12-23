# B · Open design decisions

[Architecture](README.md) · [Diagrams](diagrams.md)

The [implementation report](implementation.md) records the mechanisms chosen for this version and the evidence still missing. The original open questions below explain their tradeoffs.

**Keep the guarantees stable while evaluating mechanisms.** The library owns complete original files and their structure, resolves definitions from verified inputs, and shares on-demand processing. The controller-only plugin and the shared client both connect to the independent service. These choices constrain the questions below.

Each row names a real consequence of choosing one approach. Treat the possible mechanisms as proposals until evidence or an explicit decision settles them.

## Acquisition, storage, and execution

| Open question | Reason it matters | Evidence that would help decide |
|---|---|---|
| How is the first standalone installation or archive trusted? | A content digest will faithfully identify an unintended file too | Demonstrate registration, a mismatched expected identity, and the provenance reported to the administrator |
| Which filesystem mechanisms present shared files safely? | Hard links can share mutations and permissions. Directory mappings and copy-on-write support depend on the platform | Exercise reconstructed mod folders against ZIP inputs. Check file identities, actual disk usage, permissions, and isolated writes on supported workers |
| Where can a compatible definition worker run? | Serving known revisions must continue without the machine that imported them | Disconnect the original machine, test first use, then resolve a new combination on another compatible worker using retained inputs |
| How should retention and cleanup be administered? | Deleting a shared object can break other revisions | Preview affected manifests and active jobs. Verify that explicit cleanup preserves other references and can report any lost coverage |

## Shared work and revision lifetime

| Open question | Reason it matters | Evidence that would help decide |
|---|---|---|
| How do workers coordinate identical requests and recover from interruption? | Two workers can both miss a cache before either publishes | Request one frame concurrently through independent clients, then interrupt the worker. Check retries, waiters, and integrity of the published result |
| Which intermediate frames stay cached, and for how long? | Retaining common crops saves work but costs space | Measure reuse, decode count, storage, and latency across representative packs. Show that eviction cannot affect originals |
| How does a long job keep its revision active? | A default switch and an abandoned client must have different effects | Interleave a switch, a delayed first read, a disconnection, and cleanup. Verify both completion and eventual release |
| How does the service handle unsupported states or an empty required family? | A named gap is clear. An empty match could mean a valid pack or an incomplete interpreter | Compare a genuinely absent family with an unresolved modded member and identify what an operator can distinguish |

## Application interface

| Open question | Reason it matters | Evidence that would help decide |
|---|---|---|
| What transport, authorization, and change notifications should clients use? | An external renderer needs the same results as a controller plugin without acquiring administrative access | Exercise both clients, batching, a reconnect, and restricted access to originals and administration |
| How are requirement declarations installed and retired? | A disconnected application may still be installed | Compare a restart with deliberate removal and show the effect on readiness |
| Can Chat Relay browse inventory before computing visual digests? | Rendering every entry during listing would recreate eager processing | Test an unchanged mapping, a path-only change, a change with equal output, and a changed badge. Verify what needs review |
| What preview state should Factograph request when live state is absent? | Different valid states can yield different scenes | Compare an explicit preview with a missing-state response. Decide what the caller and operator should see |
| What source and placement metadata travels with a prepared layer? | A native rail record may require the complete source identity even when it uses one crop | Verify the original file identity and placement without requiring another sheet download or consumer-side crop |

When settling a question, record the result, why the rejected option failed the same check, and which [acceptance scenario](12-acceptance.md) protects the outcome. Keep superseded diagrams identified as earlier designs.

---

Discussion records 06–15, 19–29. See the [source note](README.md#how-to-read-these-chapters).

[← Current implementation and migration gaps](a-migration.md) · [Architecture](README.md)
