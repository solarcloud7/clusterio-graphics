# Add a consumer

[Consumer guides](README.md) · [TypeScript contract](../../packages/asset-library/index.d.ts) · [Selection tests](../../test/selection.test.js)

Install the [published package](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library) in a Node 24 application. Keep optional dependencies enabled on build machines. An application that only reads images can omit Sharp.

```sh
npm install @solarcloud7/clusterio-asset-library
```

For [direct service access](service.md), use the published library from 0.5.0 onward. The optional Clusterio plugin synchronizes the controller default. For a local library change, [test the packed candidate](../../README.md#verify-a-candidate) before publishing.

## Choose a reader

| What you have | How to open it | Who refreshes it? |
| --- | --- | --- |
| A service URL and token | `AssetLibrary.connectService({url, token}).forPack(name)` | The service retains old revisions. Pin a new snapshot for each job |
| A controller plugin context | `await AssetLibrary.connect(context)`, then `connection.principal()` | The connection tracks the controller default and its publication |
| An enhanced catalog directory | `await AssetLibrary.openCatalog({directory, packId, revision})` | Your code chooses the revision and reopens after a rebuild |
| An original texture referenced by a prototype | `await AssetLibrary.openSources(roots)` | Your renderer owns the roots and closes the source |

The first two paths return or select an **asset pack**. A catalog is the index and individual images for a pack. An **image** is one result from that pack or from the original files.

## Read from a controller plugin

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export async function watchCluster(context, refresh) {
  const connection = await AssetLibrary.connect(context);
  const pack = connection.principal();
  const unsubscribe = pack.onChange(refresh);
  return {
    async preview(name) {
      const snapshot = await pack.snapshot();
      const image = await snapshot.getIcon({category: "space-location", name});
      if (!image) return;
      const png = await image.toPNG();
      snapshot.assertCurrent();
      return {png, width: image.width, height: image.height, source: image.source};
    },
    async close() {
      unsubscribe();
      await connection.close();
    },
  };
}
```

Create a connection once at plugin startup and share it across requests. Use IDs from the controller’s authorized packs and instances. The connection retains a small record for each ID it reads until shutdown so it can distinguish removal from restoration. Use `principal()` for cluster-wide access. A scoped `forInstance(id)` resolves the configured assignment and inherits the default when unset. A running game may still require a restart. Both `forInstance(id)` and `forPack(id)` return no icons for an explicit non-default selection. Check `snapshot.definitionIdentity` for the resolved game, enabled mod versions and input checksums.

- The library discovers the optional `asset_library` provider through the plugin registry. Without a provider or publication, icon lookups return `undefined` and inventories are empty. `await pack.status()` [says why](#say-why-there-is-no-artwork).
- `onChange` signals a refresh when the effective selection changes, including loss and restoration. Unsubscribe when a view closes. Connection shutdown detaches hooks.
- `snapshot.identity` identifies the current selection. Treat it as opaque and scoped to the open pack. A stale read or `assertCurrent()` throws. Discard late work and start again with a new snapshot. An image already selected keeps its own pixels.
- Missing artwork returns `undefined`. Corrupt files or a failed integrity check can reject the operation. Keep an ordinary label available while waiting for valid art.

## Say why there is no artwork

An empty inventory looks the same whether nothing was published, the service is loading or something failed. Ask the pack for its state.

```js
export async function explainArtwork(pack) {
  // Test doubles and plugins from before this method have no status.
  const status = await pack.status?.();
  if (!status || status.available) return;
  return status.reason ?? status.state;
}
```

| State | Meaning |
| --- | --- |
| `unavailable` | No plugin or service is set up, or this pack is not the controller's default |
| `checking`, `resolving` | The first check or the preparation has not finished |
| `acquiring` | The service waits for a Factorio client or for mods. `reason` names them |
| `waiting` | The service can't be reached or a file is missing. The plugin tries again by itself |
| `resolved`, `ready`, `incomplete` | Icons can be read. `resolved` means that no application declared what it needs, and `incomplete` that some of it is missing |
| `failed` | `reason` says what to repair |
| `incompatible` | Upgrade the service |
| `unknown` | The plugin is too old to say, or its state is newer than your copy of this library. `reason` can still help |

`available` tells whether icons can be read now. Artwork that was already published stays available during an outage, so `waiting` and `available` can be true together. `packStates` lists all states, and TypeScript users can import `AssetPackState`.

When artwork changes or goes away, `snapshot.assertCurrent()` throws from then on and `onChange` calls your listener. In a listener, `available` is always current. `state` and `reason` describe the last check, so they can still be the earlier ones while a new version or mod pack is being checked. The call that found the failure rejects with its own error, or with `STALE` if the artwork was replaced meanwhile.

One damaged icon does not withdraw a pack. It is missing from `getInventory`, and the connection that reads the service reports it once with the code `INCOMPLETE_INVENTORY`, so it does not look as if a mod removed the item. A direct connection passes that error to `onError`. In a controller plugin it appears in the log of the Asset Library plugin.

## Tell errors apart

Each error of a service or controller connection has a `code`. Compare the code, not the message, because the wording can change.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export async function readIcon(options, query) {
  const client = AssetLibrary.connectService(options);
  try {
    const image = await client.forPack("clusterio.default").getIcon(query);
    return image && await image.toPNG();
  } catch (error) {
    if (error.code === "SELECTION_UNAVAILABLE") return {phase: error.phase, reason: error.reason};
    if (["UNREACHABLE", "TIMEOUT", "SERVICE_UNAVAILABLE"].includes(error.code)) return {retry: true};
    throw error;
  } finally {
    await client.close();
  }
}
```

| Code | Meaning |
| --- | --- |
| `INVALID_ARGUMENT` | An option, name or query of this call is wrong. The message names it, but never repeats a token |
| `SELECTION_UNAVAILABLE` | The selection has no artwork yet. `phase` is `unselected`, `acquiring`, `resolving` or `failed`. `reason` explains it, and `missing` lists files it waits for |
| `STALE` | Newer artwork replaced this snapshot, or its artwork was withdrawn. Take a new snapshot |
| `CONFLICT` | The selection changed in the meantime |
| `UNREACHABLE`, `TIMEOUT` | The request did not get through, or took longer than `timeoutMs`. `cause` has the network error |
| `SERVICE_UNAVAILABLE` | The service can't answer right now. Try again later |
| `SERVICE_FAILED` | The service failed. Its log says why |
| `UNAUTHORIZED`, `FORBIDDEN` | The token is unknown, or does not allow this |
| `NOT_FOUND`, `REQUEST_REFUSED` | The service does not know this, or refused it. The message says why |
| `INCOMPATIBLE_SERVICE` | The service is too old for this request |
| `INVALID_RESPONSE` | An answer or image is damaged, or does not belong to the request |
| `CLOSED` | The connection was closed |
| `INCOMPLETE_INVENTORY` | Only for `onError`. `icons` lists what `getInventory` left out |

A refused request also has the HTTP `status`. File readers and offline builds throw ordinary errors without these codes. TypeScript users can import `AssetError` and `AssetErrorCode`.

## Select an image

These [four test cases](../../test/selection.test.js) use `await pack.getIcon({category: "item", name})`. The library checks for a unique match within the catalog.

![The names shared and solo have one match each. An item and a tool named gear require a concrete type. A missing name returns undefined.](../images/icon-selection.svg)

| Request | Meaning |
| --- | --- |
| `await pack.getIcon({type: "planet", name: "nauvis"})` | Exact prototype type |
| `await pack.getIcon({category: "space-location", name: "nauvis"})` | Unique name in the category, including planets |
| `await pack.getSignalIcon({type: "virtual", name: "signal-A"})` | Blueprint namespace, defaulting to item when omitted |
| `await pack.listIcons("item")` | Available concrete rows with category, type, name and chosen source |
| `await pack.getInventory(["item", "quality"])` | Unambiguous rows plus a visual digest, without encoding PNGs |

- **Category lookup** requires a single concrete type for that name. If an item and tool share a name, use the exact type.
- **Catalog images** carry `source: "enhanced"`. The lookup always uses the current catalog.
- **Prototype names** must be nonempty and at most 200 characters for category lookup and inventory. Use the exact prototype type for a concrete lookup.

| Image property or call | Value |
| --- | --- |
| `image.width`, `image.height` | Pixel dimensions without encoding. Catalog tiles are [up to 64 or 128 px](../graphics.md#icon-sizes). Textures retain their original dimensions. |
| `image.source` | `enhanced` for icons or `original` for textures |
| `await image.toPNG()` | Fresh PNG Buffer. Its `length` is the encoded byte count. Original textures retain the exact file bytes. |
| `await image.toRGBA()` | Fresh row-major, straight-alpha RGBA Buffer of `width × height × 4` bytes |

## Try a lookup without Factorio

After `pnpm install --frozen-lockfile`, run this example as an ES module at the workspace root.

```js
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {buildFixture} from "./test/fixtures/open-chat-relay.mjs";

const directory = await mkdtemp(join(tmpdir(), "catalog-example-"));
try {
  await buildFixture(directory);
  const pack = await AssetLibrary.openCatalog({directory, packId: 42, revision: "a1"});
  const image = await pack.getIcon({type: "item", name: "iron-plate"});
  console.log(image.source, image.width, image.height, (await image.toPNG()).length);
} finally {
  await rm(directory, {recursive: true, force: true});
}
```

Expect `enhanced 64 64` followed by the PNG size in bytes.

## Read a finished catalog

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const pack = await AssetLibrary.openCatalog({
  directory: ".local/catalog", packId: 42, revision: "example-pack-export-1",
});
const locations = await pack.listIcons("space-location");
```

Use the identifiers from the [build](../../README.md#export-an-entire-mod-pack). Add `fingerprint` to require the exact index SHA-256. The reader validates the entire layout and all sheets before returning. Reuse it for the batch. For animation frames use the [original texture workflow](blueprints.md#keep-the-entire-texture-for-the-scene).
