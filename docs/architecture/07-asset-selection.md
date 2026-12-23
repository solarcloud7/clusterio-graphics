# 07 · Asset selection and mod overrides

[Architecture](README.md) · [Diagrams](diagrams.md)

**First establish which pixels mean “green” in this revision.** Only then ask whether those pixels are already prepared. Looking up a cached image by prototype name alone can return a perfectly valid image of the wrong state.

A pack revision binds effective definitions to its verified sources. Definitions can reference several originals, and many definitions can point to one file. A “source” in an asset response is the verified file supplying the pixels. A different mod may have written the rule that selected it.

```mermaid
flowchart LR
    subgraph Definitions[Effective Mod Pack Definitions]
        I[Iron Plate]
        R[Rail Signal]
        M[Maraxsis Machine]
    end

    subgraph Originals[Permanent Original Artwork]
        P1[Iron Plate PNG]
        P2[Signal Texture]
        P3[Signal Shadow]
        P4[Machine Texture]
        P5[Shared Shadow]
    end

    I --> P1
    R --> P2
    R --> P3
    M --> P4
    M --> P5

    style P1 fill:#176b4a,color:#fff
    style P2 fill:#176b4a,color:#fff
    style P3 fill:#176b4a,color:#fff
    style P4 fill:#176b4a,color:#fff
    style P5 fill:#176b4a,color:#fff
```

## Resolve a request

Suppose Atlas asks for an elevated rail signal facing east and showing green. Atlas knows the state of the world. The service knows how this revision draws that state.

1. Pin the revision. Resolve the requested representation and the prototype in its category or exact type. A rail signal item icon and a placed rail signal have different meanings. If a name matches several prototypes, report the ambiguity.
2. Use that revision's effective definition. Interpret direction, elevation, animation or variation, and any other supplied context. If a state is missing, explain what is needed. An application should never have to calculate a spritesheet coordinate to resolve an ambiguity.
3. Resolve each referenced path through its source manifest. Select the correct frames and separate pixel operations from placement instructions. An image reference can cross module boundaries.
4. Ask the [shared processing service](08-processing.md) for the requested representations. For exact originals, return verified file bytes. For a layered result, include layer roles, dimensions, offsets, scale, order, and relevant drawing instructions alongside each available image. Identify missing parts individually.

```mermaid
flowchart TD
    A["Atlas<br/>Green eastbound elevated rail signal"]
    A --> B["Shared Asset Library Client"]
    B --> C["Resolve against Pack A's revision"]
    C --> D["Interpret graphical definitions"]

    D --> E["Shadow layer"]
    D --> F["Body layer"]
    D --> G["Light layer"]

    E --> H["Verified original artwork"]
    F --> H
    G --> H

    H --> I["Identify required image operations"]
    I --> J{"Already prepared?"}

    J -->|Yes| K["Reuse prepared artwork"]
    J -->|No| L["Prepare missing artwork"]
    L --> M[("Shared artwork cache")]
    M --> K

    K --> N["Return individual layers<br/>with placement and drawing instructions"]
    N --> O["Atlas draws its scene"]

    style A fill:#245b91,color:#fff
    style H fill:#176b4a,color:#fff
    style M fill:#176b4a,color:#fff
    style O fill:#245b91,color:#fff
```

## A worked selection

The following numbers illustrate the decision. They are not coordinates applications should hard-code.

| Layer | What the library selects | What travels with the result |
|---|---|---|
| Shadow | The shadow frame for this direction | Offset of 12, 8 and its place behind the body |
| Body | A 64 × 64 region starting at 128, 64 | Its anchor and scale |
| Light | A 32 × 32 region starting at 32, 0 with the effective tint | Relative placement above the body |

If a mod moves the light four pixels, return a new offset. If it changes which region represents green, return the frame from the new region. If it only changes a script unrelated to these assets, the new definition run can lead to exactly the same prepared layers. No comparison of one pack's mod list against its predecessor can reliably make these decisions.

## The iron plate test

A startup setting can make the iron plate item use the copper plate icon. The iron plate name is still correct. The source of the requested artwork has changed.

```mermaid
flowchart LR
    A["Pack A<br/>Iron plate"] --> I[("Iron plate artwork")]
    B["Pack A<br/>Copper plate"] --> C[("Copper plate artwork")]
    D["Pack B<br/>Iron plate"] --> C
    E["Pack B<br/>Copper plate"] --> C

    style I fill:#176b4a,color:#fff
    style C fill:#176b4a,color:#fff
```

Resolve the icon from the current revision each time a selection is established. When the copper artwork and transformations already match, the service can return the same result under both names. A mod that only moves or renames an identical file can likewise leave the pixel work unchanged.

If an unchanged name produces the old pixels after a frame remapping, revision selection has failed. If the right pixels arrive only after changing Atlas or Factograph's crop logic, the library still leaves its work to applications.

---

Discussion records 09–10, 13, 19, 24, 28–29. See the [source note](README.md#how-to-read-these-chapters).

[← Materialization and definition resolution](06-definition-resolution.md) · [Architecture](README.md) · [On-demand processing and reuse →](08-processing.md)
