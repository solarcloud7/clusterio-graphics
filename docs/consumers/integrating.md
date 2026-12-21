# Add a consumer

[Consumer guides](README.md) · [TypeScript contract](../../packages/asset-library/index.d.ts) · [Generated contract tests](../../test/contracts.test.js)

Install the [published package](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library) in a Node 24 application. Keep optional dependencies enabled on build machines. An application that only reads images can omit Sharp.

```sh
npm install @solarcloud7/clusterio-asset-library
```

The Clusterio plugin is optional. Install it when you want a host to build and distribute enhanced catalogs. For a local library change, [test the packed candidate](../../README.md#test-a-candidate-in-all-three-consumers) before publishing.

## Choose a reader

| What you have | How to open it | Who refreshes it? |
| --- | --- | --- |
| A controller plugin context | `await AssetLibrary.connect(context)`, then `connection.forInstance(id)` or `connection.forPack(id)` | The connection tracks the selected pack, standard assets and enhanced publication |
| Clusterio’s parsed metadata and PNG Buffer | `await AssetLibrary.openStandard({metadata, spritesheet})` | Your code reopens after replacing the pair |
| An enhanced catalog directory | `await AssetLibrary.openCatalog({directory, packId, revision})` | Your code chooses the revision and reopens after a rebuild |
| An original texture referenced by a prototype | `await AssetLibrary.openSources(roots)` | Your renderer owns the roots and closes the source |

The first three paths return or select an **asset pack**. A catalog is the index and sheets for a whole pack. An **image** is one result from that pack or from the original files.

## Read from a controller plugin

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export async function watchDestination(context, instanceId, refresh) {
  const connection = await AssetLibrary.connect(context);
  const pack = connection.forInstance(instanceId);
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

Create a connection once at plugin startup and share it across requests. Use IDs from the controller’s authorized packs and instances. The connection retains a small record for each ID it reads until shutdown so it can distinguish removal from restoration. `forInstance` follows the **configured** `factorio.mod_pack_id`, falling back to `controller.default_mod_pack_id` only when unset. A running game may need a restart before it loads that configuration. Use `forPack` to pin the ID regardless of instance changes. A deleted instance or missing pack supplies no icons.

- The library discovers the optional `graphics` provider through the plugin registry. Standard reads still work with the provider absent or disabled. The controller reads the hashed metadata and spritesheet files in its `static` directory.
- `onChange` signals a refresh when the effective selection changes, including loss and restoration. Unsubscribe when a view closes. Connection shutdown detaches hooks.
- `snapshot.identity` identifies the current selection. Treat it as opaque and scoped to the open pack. A stale read or `assertCurrent()` throws. Discard late work and start again with a new snapshot. An image already selected keeps its own pixels.
- Missing artwork returns `undefined`. Corrupt files or a failed integrity check can reject the operation. Keep an ordinary label available while waiting for valid art.

## Select an image

These [four test cases](../../test/selection.test.js) use `await pack.getIcon({category: "item", name})`. The library checks the name across both sources before it chooses the artwork.

![A shared item uses enhanced art, a standard-only item uses its 32 px tile, and a colliding item and tool require a concrete type.](../images/icon-selection.svg)

| Request | Meaning |
| --- | --- |
| `await pack.getIcon({type: "planet", name: "nauvis"})` | Exact prototype type |
| `await pack.getIcon({category: "space-location", name: "nauvis"})` | Unique name in the category, including planets |
| `await pack.getSignalIcon({type: "virtual", name: "signal-A"})` | Blueprint namespace, defaulting to item when omitted |
| `await pack.listIcons("item")` | Available concrete rows with category, type, name and chosen source |
| `await pack.getInventory(["item", "quality"])` | Unambiguous rows plus a visual digest, without encoding PNGs |

- **Automatic selection** prefers enhanced art and falls back to standard artwork in the same pack. An ambiguous category match stays unresolved even when just one of the matching entries has artwork.
- **Forced selection** with `source: "standard"` or `source: "enhanced"` restricts matching and artwork to that source. A direct forced lookup can still work if the other source fails validation. A combined snapshot requires all available sources to open successfully.
- **Prototype names** must be nonempty and at most 200 characters for category lookup and inventory. Use the exact prototype type for a concrete lookup.

| Image property or call | Value |
| --- | --- |
| `image.width`, `image.height` | Pixel dimensions without encoding. Standard tiles are 32 × 32. Enhanced tiles are [up to 64 or 128 px](../graphics.md#icon-sizes). Textures retain their original dimensions. |
| `image.source` | `standard`, `enhanced` or `original` |
| `await image.toPNG()` | Fresh PNG Buffer. Its `length` is the encoded byte count. Original textures retain the exact file bytes. |
| `await image.toRGBA()` | Fresh row-major, straight-alpha RGBA Buffer of `width × height × 4` bytes |

## Try a lookup without Factorio

After `pnpm install --frozen-lockfile`, run this example as an ES module at the workspace root.

```js
import {readFile} from "node:fs/promises";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const {legacy} = JSON.parse(await readFile("test/fixtures/chat-relay-v1.json"));
const pack = await AssetLibrary.openStandard({
  metadata: legacy.metadata, spritesheet: Buffer.from(legacy.png, "base64"),
});
const image = await pack.getIcon({type: "item", name: "iron-plate"});
console.log(image.source, image.width, image.height, (await image.toPNG()).length);
```

Expect `standard 32 32` followed by the PNG size in bytes. Pass `tolerant: true` for partial standard metadata to skip broken rows and preserve valid neighbors. Named entries without artwork still count when checking ambiguity.

## Read a finished catalog

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const pack = await AssetLibrary.openCatalog({
  directory: ".local/catalog", packId: 42, revision: "example-pack-export-1",
});
const locations = await pack.listIcons("space-location");
```

Use the identifiers from the [build](../../README.md#export-an-entire-mod-pack). Add `fingerprint` to require the exact index SHA-256. The reader validates the entire layout and all sheets before returning. Reuse it for the batch. For animation frames use the [original texture workflow](blueprints.md#keep-the-entire-texture-for-the-scene).
