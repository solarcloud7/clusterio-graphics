# Atlas • map artwork

[Consumer guides](README.md) · [Atlas adapter](https://github.com/solarcloud7/clusterio-atlas/blob/fce396106c352e00ce44e05f07171ecdf1e44c18/tools/sprites/graphics.mjs) · [Atlas contract](https://github.com/solarcloud7/clusterio-atlas/blob/fce396106c352e00ce44e05f07171ecdf1e44c18/docs/graphics-contract.md)

Atlas uses the Asset Library in its **offline sprite build**. The browser and mounted plugin read the generated Atlas sheets and placement data. They load neither the library nor the client files. The links above show the earlier adapter. The diagram describes the locally tested unified package.

## One texture reader, two kinds of output

```mermaid
flowchart TD
  R["Verified game directories or mod ZIPs"] --> S["AssetLibrary.openSources → getTexture → toPNG"]
  S --> M["Atlas crops the 64 × 64 Spidertron marker"]
  S --> W["Atlas selects world frames, layers and directions"]
  C["Optional catalog for this pack"] --> B["openCatalog → snapshot → getIcon → toRGBA"]
  M --> V{"Current binding and exact marker pixels?"}
  B --> V
  V -->|Yes| T["Use the catalog tile"]
  V -->|No or unavailable| F["Keep the original crop"]
  T --> P["Atlas pads to 66 × 66 and places the anchor"]
  F --> P
  P --> A["Atlas sheets and placement data"]
  W --> A
```

| Case | What the Asset Library handles | What Atlas decides |
| --- | --- | --- |
| Spidertron marker | Return the original strip as PNG and the optional marker as RGBA | Crop the leading square, add a transparent pixel on all sides, anchor at (33, 33) and keep the existing mover key |
| Animated machine | Return all pixels from the prototype’s texture | Select the frame rectangle, orientation, shifts, masks and shadows |
| Ground and elevated rails | Read each referenced layer from the same roots | Determine connectivity and draw each layer in the right order relative to vehicles |

The shared resolver also supports versioned mod ZIPs. The native sprite build uses extracted directories under the operator’s art root. Runtime artwork comparisons read verified mod archives. That keeps source selection in one place and lets each renderer reuse path validation.

## Why keep the local crop?

Use `await snapshot.getIcon({type: "spider-vehicle", name: "spidertron"})` to request the marker. The catalog cannot infer which runtime pack the map represents. The programmatic builder checks the trusted association between the Atlas pack digest and the catalog’s pack ID, revision and fingerprint before and after opening a reader.

- Missing, stale, transparent or different artwork leaves the local crop in use.
- A 64 × 64 candidate must match **all** local RGBA bytes, including pixels with zero alpha. Other mip sizes keep Atlas’s normal crop.
- A missing world sprite follows Atlas’s missing-key behavior. Substituting an inventory icon would lose the geometry and hide a rendering error.

For the original strip, Atlas passes the result of `await image.toPNG()` to its existing renderer. It requests RGBA directly for the optional catalog comparison. The [generated Atlas contract](../../test/contracts.test.js) checks the complete 120 × 64 texture separately from the 64 × 64 icon. Visible equality is useful for previews. The Atlas substitution rule also compares hidden RGB.

For a full rail sheet, use `await image.toPNG()` when the renderer accepts PNGs. A 4096 × 8192 texture expands to 128 MiB of RGBA. The library checks the PNG structure and chunk checksums and returns the original file bytes without allocating that pixel buffer. Only `toRGBA()` decodes the texture. The [texture limits](../../packages/asset-library/README.md) are independent of the smaller icon sheet limit.

## Verify a change

Prepare the local Asset Library archive referenced by the Atlas lockfile first. From the Atlas root with Node 24, run the [consumer tests](https://github.com/solarcloud7/clusterio-atlas/blob/fce396106c352e00ce44e05f07171ecdf1e44c18/tools/contracts/graphics/published.test.mjs).

```sh
npm ci
node --test tools/contracts/graphics/*.test.mjs
```

Compare original textures byte for byte. Compare decoded marker pixels, padding and anchor separately, since PNG encoders can produce different files for identical pixels. Test a stale publication and a missing key as well as the successful path.

### Local verification with the unified package

| Check | Result |
| --- | --- |
| Stock Factorio 2.1.25 textures | 2,115 of 2,115 identical PNG files |
| PNGs from five mod archives | 353 of 353 identical files |
| Spidertron marker | Exact local mip pixels, placement and padded PNG compared with the previous adapter |
| Consumer contracts | 14 passed, including a 4096 × 8192 rail texture and stale catalog fallback |

The older shipped Spidertron marker differs from the local reference by one RGB level on 73 pixels. Alpha is identical. Both adapters produced the same result from the same inputs. These checks cover the handoff to Atlas. Scene layout and drawing order still need Atlas’s own tests.
