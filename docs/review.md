# Clusterio Asset Library measurements

[Consumer guides](consumers/README.md) · [How the Asset Library extends the standard export](graphics.md)

## Blueprint signal coverage

Rebuilding the archived pack below with asteroid chunks enabled produced **2,413 entries**. All 15 chunk icons matched the visible pixels of the leading 64 × 64 frame in their original PNGs. The other 2,398 icons retained identical decoded RGBA bytes. The archived standard sheet had no asteroid chunk entries. This comparison covers icon artwork only.

## First independent exporter run

The offline exporter produced **18,742.4 KB** of supplemental PNG data and a **465.0 KB** index. The original installed sheet plus this supplemental sheet total **22,278.6 KB** before the index. The installed baseline omits achievements. The nine-category comparison below uses a reconstructed baseline for equivalent coverage.

The named lookup test found all 2,308 existing references and 90 achievements. Pixel deduplication reduced 2,398 entries to 1,643 distinct tiles on a single 2,048 × 5,400 sheet. The original host-based experiment below used a different renderer and deduplication scheme, so the sizes are separate measurements.

| Category | References |
| --- | ---: |
| Items | 400 |
| Fluids | 41 |
| Recipes | 532 |
| Virtual signals | 157 |
| Entities | 853 |
| Quality | 6 |
| Technologies | 303 |
| Achievements | 90 |
| Space locations | 16 |

The Atlas movers catalog used in that experiment supplied a 64 × 64 Spidertron reference inside a one-pixel guard. Looking up `spider-vehicle/spidertron` in the new catalog matched every alpha value. The 73 visible pixels with differing RGB values were within one level per channel. This checks one map marker. The [Atlas build](consumers/atlas.md) uses an exact RGBA comparison when considering an optional catalog tile. Blueprint rendering and whole-map parity remain unverified.

The local test used archived gateway graphics matching the original snapshot. The pack ID and revision were isolated test identifiers. The test did not change the running cluster.

### Reading a full inventory

Local probes found 64 px iron plate, legendary quality and Spidertron, and 128 px Nauvis and mining productivity in place of their 32 px tiles. A 128 px achievement was available only in the new export. Some mod icons retained their 56 px source size.

These historical measurements use the original internal reader. See the [current API](consumers/integrating.md) for application code.

On Node 24.22.3, opening the existing local catalog with the standalone reader took 311 ms. The 2,048 × 5,400 sheet alone occupies 44,236.8 KB decoded as RGBA. For all 2,398 entries, the raw crop matched every byte of the decoded named PNG, including transparent pixels.

| Operation on an open offline reader | Three full passes (ms) | Median (ms) |
| --- | --- | ---: |
| `getPixels(type, name)` | 26, 14, 27 | 26 |
| `PNG.sync.read(getIcon(type, name).png)` | 1,471, 1,418, 1,382 | 1,418 |

These local timings exclude enumeration, controller freshness checks, consumer hashing, overlays and Discord. Use the raw copy when reviewing many tiles and encode PNGs only when needed. See the [consumer contract](chat-relay.md) for the fixture and fallback checks.

### Opening a controller reader

Three local Windows runs used Node 24.22.3 and a temporary copy of the 2,398-entry transport catalog. Each run started a fresh Asset Library controller plugin with a simulated offline host, waited for startup verification, then called `openReader(snapshot)` twice. A 4 ms interval ran from 12 ms before each call until 12 ms after it returned. The table reports median elapsed time and the longest gap between timer callbacks across the three runs.

| Controller path | Median open | Longest timer gap |
| --- | ---: | ---: |
| Original cold open | 312.1 ms | 308.9 ms |
| Original repeat open | 305.5 ms | 298.7 ms |
| Worker cold open | 365.3 ms | 16.6 ms |
| Cached repeat open | 0.7 ms | 15.7 ms |

The timer’s longest gap during an idle sample was 17.6 ms on this machine. Starting a worker added latency to the first request while allowing the controller to keep processing events. Repeat opens reused the same reader after file checks. These figures exclude plugin startup, builds, transfer and Chat Relay processing. CI checks which thread decodes the PNGs and whether readers are reused, without timing thresholds.

## Earlier sizing experiment

**24,064.1 KB with all nine categories enabled**, including the unchanged 32 px sheet. That is 6.32× the storage of the equivalent 32 px export. The optional sheet accounts for 20,256.7 KB. The existing web UI would still fetch only the 32 px sheet.

| Pack coverage | 32 px PNG alone | Optional PNG added | Total PNGs with both | Increase |
| --- | ---: | ---: | ---: | ---: |
| Installed export, 8 categories | 3,536.1 KB | 17,019.2 KB | **20,555.3 KB** | +481.3% |
| Same pack including achievements, 9 categories | 3,807.4 KB | 20,256.7 KB | **24,064.1 KB** | +532.0% |

These are measured file sizes from a local rendering experiment using Factorio 2.1.25 and a modded Space Age pack. The installed sheet has 2,308 icon references. Its reconstruction matched the original PNG byte for byte. The second row includes 90 achievement icons from the same prototype data on both sides. Each row compares identical coverage. The nine-category result is a local benchmark for the optional Asset Library plugin.

All sizes use decimal KB. Totals cover complete PNG files only and exclude metadata, transport overhead and Discord uploads. Results depend on the mod pack, packing layout and encoder.

### Decoded pixel memory

| Pack coverage | 32 px sheet | Optional sheet | Both decoded |
| --- | ---: | ---: | ---: |
| 8 categories | 6,815.7 KB | 44,236.8 KB | **51,052.5 KB** |
| 9 categories | 7,209.0 KB | 50,528.3 KB | **57,737.2 KB** |

Calculated as width × height × 4 for RGBA pixels, divided by 1,000. Actual peak memory will also include the decoder, caches and any working buffers. Disk size and decoded memory are separate costs.

### Full-pack measurement method

1. Read the installed Clusterio metadata, prototypes and PNG. Reuse the host’s simple and layered icon loaders with Factorio 2.1.25 client graphics and matching mod artwork. Four gateway icons required the archived 0.7.11 graphics because those paths are absent from the installed 0.8.3 mod.
2. Reproduce the existing 1,024 × 1,664 PNG with the same row growth and compositing order. Check all 2,308 references, their 1,664 tile positions and exact PNG equality. Add the 90 achievements from the pack’s prototype data for the 1,024 × 1,760 comparison baseline.
3. Render one additional sheet with the caps in the [icon size table](graphics.md#icon-sizes). Use starmap sources where available, clamp sizes to the base artwork, reuse simple icons by source and size, and compose layered icons individually. Pack like-sized tiles together in rows on a 2,048 px wide canvas. Encode with the host’s Jimp PNG encoder. No icons failed to load.
4. Measure the resulting 2,048 × 5,400 and 2,048 × 6,168 PNGs on disk. The nine-category optional sheet has 403 tiles at 128 px, 1,346 at 64 px, three at 56 px and one at 32 px. The PNG totals above include row padding. Keep full mod-pack exports local.

## Planet examples at Discord upload size

The original comparison images remain local.

These samples illustrate how the choice of artwork affects detail. All three rows display 128 × 128 output. The current pipeline enlarges 32 px tiles with nearest neighbor and encodes with pngjs. The other rows use Sharp with Lanczos3 for the visual comparison. The full-pack benchmark above uses the Clusterio host renderer.

| Five-planet sample | PNG file size |
| --- | ---: |
| 32 px current sheet | 14.0 KB |
| 64 px ordinary artwork | 49.8 KB |
| 128 px proposed detail | 169.3 KB |
| 512 px starmap source | 2,589.2 KB |

Each strip contains the same five planets without padding. The proposed 128 px strip is 93.5% smaller than the full starmap source strip. For the individual [Discord emoji uploads](https://docs.discord.com/developers/resources/emoji#create-guild-emoji), the five 128 px examples range from 36.1 KB to 42.9 KB each. Subsequent messages reference the emoji ID. These samples are separate from the full-pack totals.
