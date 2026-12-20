# Using Graphics in Chat Relay

A controller plugin can select an instance’s mod pack, enumerate the available artwork and read one PNG or RGBA tile at a time. The [controller setup](clusterio.md) uses Clusterio’s plugin registry. Chat Relay can keep its public installation independent of the Graphics packages. The catalog is local to the controller. There is no HTTP icon endpoint.

## When artwork changes

Clusterio’s ordinary export supplies defines, prototypes, metadata, locale and any standard sheet. Graphics identifies the input revision from the pack ID, game version, defines and prototype hashes, and enabled mods with versions and checksums. One configured host reads matching client files and mod ZIPs. The result is an index and one or more PNG sheets. Original textures stay on the host.

The controller checks packs at startup, on pack updates, when the host selection changes and when the selected host connects or resumes. It verifies cached catalogs before use and coalesces duplicate jobs. An offline host can leave a build waiting. A verified matching catalog remains usable during a rebuild and after a failed replacement. Edits to client files alone require an explicit `clusterioctl graphics rebuild 42`. Offline exports run on demand. Chat messages, previews and emoji sync never queue builds.

## Controller contract

| Call | Result |
| --- | --- |
| `graphics.catalog(packId)` | Synchronous frozen `{packId, revision, fingerprint, directory}` or `undefined`. Keep the directory private to the controller. |
| `await graphics.openReader(snapshot)` | Reader pinned to the validated publication. Rejects stale snapshots, changed index bytes, bad sheets and invalid bounds. |
| `graphics.onCatalogPublished(listener)` | Returns an unsubscribe function. The listener receives a snapshot after successful startup verification or atomic publication, including same-revision rebuilds. |
| `reader.listIcons(category)` | Synchronous iterator of concrete `{type, name}` pairs. `space-location` includes both planets and other locations. Aliases keep separate names. |
| `reader.inventoryV1(categories)` | Synchronous array of `{category, type, name, digest}` rows. Omits ambiguous names and throws if the snapshot is stale. |
| `reader.getCategoryIcon(category, name)` | PNG and dimensions only when the category identifies a single concrete type. |
| `reader.getPixels(type, name)` | Fresh `{width, height, data}` with a row-major RGBA Buffer, four bytes per pixel. Use for hashing and compositing. |
| `reader.getIcon(type, name)` | Fresh `{width, height, png}` with encoded PNG bytes. An older reader without raw access can supply the PNG for decoding. |

When `inventoryV1` is available, request all categories in one call. The worker hashes each sheet position once when opening the reader. The controller checks the publication before and after the batch. Rows include no PNGs. For older readers, apply `uniqueIcons(reader.listIcons(category))` separately to each category. Use the returned concrete type for selection. If an item and a tool share the name `gear`, `getIcon("item", "gear")` selects the concrete item while `getCategoryIcon("item", "gear")` returns `undefined`.

The [standalone core](../packages/catalog/core.js) and its [types](../packages/catalog/core.d.ts) depend only on Node and pngjs. `isIconName` checks for nonempty string types and names, with a 200-character limit on names. `uniqueIcons` keeps the entire original row when its name occurs once.

`pixelDigestV1` hashes the UTF-8 prefix `rgba:WIDTHxHEIGHT:` followed by RGBA bytes, treating RGB as zero only at zero alpha. This preserves legacy emoji keys without mutating the caller’s buffer. Recheck the revision and the selected pixels, including quality overlays, at upload time.

Check `validSheetHeader(bytes)` before decoding legacy sheets. Then `uniqueIcons(legacyIcons(metadata, sheet, category))` yields the original rows with coordinates and a lazy `crop()` when the 32 px bounds are valid. Missing art and malformed bounds leave a name without a crop. `space-location` falls back to `planet` only when absent or null. Graphics callers can use `openLegacy(metadata, png, {tolerant: true})` for the same behavior. The default strict legacy reader and published catalogs still reject invalid bounds.

The fingerprint is the SHA-256 of the exact validated index bytes, which include each PNG’s digest and layout. Identical rebuilds can emit the same fingerprint. A repack can change it while leaving all displayed pixels identical. Refresh the inventory on a new fingerprint and compare actual tile dimensions and pixels before proposing an upload. Preserve the existing digest for legacy art.

### Watch one pack

```js
const graphics = context.plugins.checkEnabled("graphics")
  ? await context.plugins.waitFor("graphics") : undefined;

function watchPack(packId, refresh) {
  const unsubscribe = graphics?.onCatalogPublished?.(snapshot => {
    if (snapshot.packId === packId) return refresh(packId);
  });
  // Subscribe first so that a build completing during the initial scan is visible.
  refresh(packId);
  return () => unsubscribe?.();
}
```

Use the same refresh path on pack changes and provider disablement. Publication events have no replay and carry no removal signal. Unsubscribe on shutdown. Recheck `catalog(packId)` before using a cached reader or an asynchronous result. Keep one pending open per snapshot and discard a late result if the active pack, revision or fingerprint changed. Evict failed opens and drop readers on invalidation. A restored catalog can have identical bytes. Treat a new publication after removal as ready for a fresh open. An invalidated controller reader stops enumeration and returns `undefined` on lookups. Previously returned buffers remain owned by the caller.

Concurrent opens of one publication share a worker decode. Graphics keeps the most recently opened reader warm. A repeat open checks file identity, size and modification and change times. Changed files require fresh validation and a missing file revokes access. Reuse the reader across inventory, previews and review, especially when alternating packs. See the [controller timings](review.md#opening-a-controller-reader) and [raw pixel comparison](review.md#reading-a-full-inventory).

If Graphics is absent, disabled, building its first catalog, fails validation or lacks the tile, use that pack’s ordinary artwork or text. Retain Clusterio locale and never borrow another pack’s tiles.

## Shared synthetic fixture

Copy [chat-relay-v1.json](../test/fixtures/chat-relay-v1.json) unchanged into public consumer tests. It contains only generated shapes and sample labels. The top-level `icons` array records real reader results with category, concrete type, name, dimensions and base64 `png`. Decode with `Buffer.from(row.png, "base64")`. The `legacy` object supplies metadata, locale and a base64 sheet. Public tests need no private modules or credentials.

The [generator](../test/fixtures/open-chat-relay.mjs) builds a temporary mod ZIP and uses the exporter with 128 px wide sheets capped at 256 px high. It covers aliases, a 56 px item, a 32 px quality badge, layered artwork, a 120 × 64 strip, asymmetric corners, transparency and item, fluid and virtual signals named `shared`. Regenerate and compare from the Graphics root with Node 24.

```sh
node test/fixtures/open-chat-relay.mjs
git diff -- test/fixtures/chat-relay-v1.json
pnpm test
```

With both checkouts prepared, open PowerShell in the **Chat Relay** repository. Set `GRAPHICS_CHECKOUT` to the absolute path of the Graphics checkout and run the consumer test.

```powershell
$env:GRAPHICS_CHECKOUT = 'C:\path\to\clusterio-graphics'
pnpm run test:graphics
```

The command builds Chat Relay, regenerates and compares the fixture, runs the raw-reader contract and validates both controller plugins over a virtual link. To exercise the real reader directly in a local consumer test, import the helper from that checkout.

```js
import {join} from "node:path";
import {pathToFileURL} from "node:url";

const file = join(process.env.GRAPHICS_CHECKOUT, "test/fixtures/open-chat-relay.mjs");
const {openChatRelayFixture} = await import(pathToFileURL(file).href);
const reader = await openChatRelayFixture();
const locations = [...reader.listIcons("space-location")];
const planet = reader.getIcon("planet", "nauvis");
```

The helper removes temporary files before returning. Use `{revision: "a2", seed: 41}` and `{packId: 43, seed: 42}` to vary iron plate pixels across revisions and packs. Use `{seed: 43}` to change pixels for the same revision.

## Contract tests across repositories

| Owner | Exercise and expected behavior |
| --- | --- |
| Graphics | Build twice and repack across sheet boundaries. Preserve named pixels, dimensions and aliases. Reject damaged hashes, missing sheets and invalid schemas. Verify startup, interrupted transfers, stale opens, removal, same-revision replacement and failed rebuilds over virtual links. |
| Both | Delay pack A’s first read, switch revisions and then select B. Only current results may win. Finish a build after the initial scan and refresh without a restart. Repacking identical art must preserve bindings. |
| Chat Relay fallback | Run with Graphics uninstalled, disabled, unavailable and missing a tile. Check the same pack’s ordinary artwork, text without artwork, unchanged legacy digests and zero Discord writes. |
| Chat Relay image processing | Prepare 32, 56, 64 and 128 px tiles for 128 × 128 upload. Check all corners, alpha, lower-left quality placement, dimensions in new hashes and unchanged input buffers. Compare PNG and raw paths. |
| Chat Relay review | Select all items, locations and qualities. Preview achievements and technologies. CLI and dashboard must show matching pixels. Keep paths and sheet coordinates private. A changed image requires fresh approval. Mock Discord and verify one approved upload per distinct new image, none on preview or refresh. |

Run the public fixture checks in consumer CI and the real adapter locally against both checkouts before enabling sync. Surface Export can separately verify destination and display size, Atlas its 66 px marker and centered anchor, and native blueprint renderers their signal namespaces and original PNG frames. Live services and real client art stay outside fixture tests.
