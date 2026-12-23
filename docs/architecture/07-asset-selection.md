# 07 · Asset selection and mod overrides

[Architecture](README.md) · [Diagrams](diagrams.md)

A name describes what the caller wants. The effective prototype in the pinned revision determines which path, rectangle and layers supply it. A different mod can change that choice without touching a PNG.

## From definitions to files

```mermaid
flowchart LR
    subgraph Definitions[Effective Mod Pack Definitions]
        I[Iron Plate]
        R[Rail Signal]
        M[Maraxsis Machine]
    end

    subgraph Originals[Verified original artwork]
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

An icon query uses a concrete type and name or an unambiguous category and name. For a reference such as `__base__/graphics/icons/iron-plate.png`, the selector looks up the base root of the pinned installation, then the relative path. A mod path resolves against its own enabled tree. A missing file or a frame outside the recorded PNG dimensions produces a gap.

## Resolve a request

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

    K --> N["Return individual layers<br/>with order and placement metadata"]
    N --> O["Atlas draws its scene"]

    style A fill:#245b91,color:#fff
    style H fill:#176b4a,color:#fff
    style M fill:#176b4a,color:#fff
    style O fill:#245b91,color:#fff
```

For a rail signal, the caller supplies the state it knows. The [sprite selector](../../packages/service/src/assets/sprites.js) chooses the ground or elevated picture set, maps the signal color to a structure frame and uses the direction and alignment table for rotation. If the possible alignment entries disagree, the caller must supply an alignment index.

In the illustration the picture set contains separate shadow, body and light layers. Their source regions and drawing roles come from that definition. A renderer receives the layers in order with their source identities, regions, shifts, scale, tint, blend and available render-layer names. It positions them in the scene.

## Graphical coverage

| Request | What the service can return |
|---|---|
| Original | The verified PNG, including its full strip and original bit depth. |
| Icon | A named or layered square icon. Space locations prefer usable starmap art. Direct reads use the first layer's native geometry up to 2,048 px. The controller and offline catalog apply [category limits](../graphics.md#icon-sizes). |
| Sprite | Supported single-file pictures, directional sets, animation frames and layers. Frame and variation indices are zero-based. |
| Rail signal | Structure and supported static track pieces from the selected picture set. |
| Rail body | Pieces in a concrete picture row with one variation for the request. An empty reverse direction can be unsupported. |

Striped and multi-file animations and runtime tints are unsupported. The selector does not reconstruct a whole entity. It can omit attachments such as fences, rail endings, reflections or pipe covers without adding a gap. A successful body or family check therefore cannot certify these parts. The application owns connections, scene ordering and any preview convention.

## An icon override

```mermaid
flowchart LR
    A["Pack A<br/>Iron plate"] --> I[("Iron plate artwork")]
    B["Pack A<br/>Copper plate"] --> C[("Copper plate artwork")]
    D["Pack B<br/>Iron plate"] --> C
    E["Pack B<br/>Copper plate"] --> C

    style I fill:#176b4a,color:#fff
    style C fill:#176b4a,color:#fff
```

Pack B redefines iron plate to use copper plate artwork. A lookup by name alone would return the wrong asset. The [selector](../../packages/service/src/assets/selection.js) follows B's definition and the [processor](08-processing.md) can reuse the existing copper pixels if the operations match.
