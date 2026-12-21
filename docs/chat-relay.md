# Chat Relay controller contract

[Chat Relay usage](consumers/chat-relay.md) · [Add a consumer](consumers/integrating.md) · [Clusterio setup](clusterio.md)

The [earlier adapter](https://github.com/PHIDIAS0303/chat_relay/blob/5706ee6dce4f1778bd9057a59bab435ad7d51254/lib/graphics.ts) and [provider fixture](#shared-synthetic-fixture) define the behavior used here. New consumers can implement it through one package. Keep Discord state and approval policy in the bot.

## When artwork changes

Clusterio’s ordinary export supplies defines, prototypes, metadata, locale and any standard sheet. The plugin identifies the input revision from the pack ID, game version, defines and prototype hashes, and enabled mods with versions and checksums. One configured host reads matching client files and mod ZIPs. The result is an index and one or more PNG sheets. Original textures stay on the host.

The controller checks packs at startup, on pack updates, when the host selection changes and when the selected host connects or resumes. It verifies cached catalogs before use and coalesces duplicate jobs. An offline host can leave a build waiting. A verified matching catalog remains usable during a rebuild and after a failed replacement. Edits to client files alone require an explicit `clusterioctl graphics rebuild 42`. Offline exports run on demand. Chat messages, previews and emoji sync never queue builds.

## Controller contract

Start with [one connection](consumers/integrating.md#read-from-a-controller-plugin). Chat Relay already resolves the effective mod pack, so it selects `connection.forPack(packId)`. A plugin starting with an instance ID can use `connection.forInstance(instanceId)` instead. Listen for changes with `pack.onChange(refresh)`. Rebuild the inventory after a change and unsubscribe on shutdown.

```js
export async function review(pack) {
  const snapshot = await pack.snapshot();
  const rows = await snapshot.getInventory([
    "item", "quality", "space-location", "technology", "achievement",
  ]);
  return {identity: snapshot.identity, rows};
}
```

| Step | Check |
| --- | --- |
| Inventory | A batch returns one row per unambiguous category name with its concrete type, selected source and visual digest. The worker hashes each distinct tile once. |
| Preview | Read the exact row with `await snapshot.getIcon({type, name, source})`. Use `await image.toRGBA()` to composite a quality badge from the same snapshot. |
| Approval | Compare the reviewed identity to a new snapshot, verify the selected pixels and any overlay, then call `snapshot.assertCurrent()` immediately before the write. Drop stale work. |
| Refresh | An identical visual digest can preserve an existing verified mapping across repacks. New or altered artwork needs review. Refreshing alone makes no Discord changes. |

`pixelDigestV1({width, height, data})` includes the image dimensions and normalizes RGB only where alpha is zero. It leaves the input buffer untouched. The original file hashes still protect publication integrity. A digest of an individual tile cannot describe a finished composite.

## Shared synthetic fixture

Copy [chat-relay-v1.json](../test/fixtures/chat-relay-v1.json) unchanged into public consumer tests. It contains only generated shapes and sample labels. The top-level `icons` array records real reader results with category, concrete type, name, dimensions and base64 `png`. Decode with `Buffer.from(row.png, "base64")`. The `legacy` object supplies metadata, locale and a base64 sheet. Public tests need no private modules or credentials.

The [generator](../test/fixtures/open-chat-relay.mjs) builds a temporary mod ZIP and uses the exporter with 128 px wide sheets capped at 256 px high. It covers aliases, a 56 px item, a 32 px quality badge, layered artwork, a 120 × 64 strip, asymmetric corners, transparency and item, fluid and virtual signals named `shared`. Regenerate and compare from the Clusterio Asset Library repository root with Node 24.

```sh
node test/fixtures/open-chat-relay.mjs
git diff -- test/fixtures/chat-relay-v1.json
pnpm test
```

The linked [reader contracts](https://github.com/PHIDIAS0303/chat_relay/blob/5706ee6dce4f1778bd9057a59bab435ad7d51254/test/lib/graphicsContract.test.ts) show the earlier adapter. For the unified package, prepare the tarball referenced by the consumer lockfile and install dependencies before running the focused test at the Chat Relay root.

```sh
pnpm exec vitest run test/lib/graphicsContract.test.ts
```

The separate [two-plugin integration test](https://github.com/PHIDIAS0303/chat_relay/blob/5706ee6dce4f1778bd9057a59bab435ad7d51254/ci/graphics.test.mjs) uses the Asset Library plugin and fixture generator. Prepare both checkouts and build the plugin as described in [setup](clusterio.md#setup). In PowerShell at the **Chat Relay** root, set `GRAPHICS_CHECKOUT` to the absolute path of the Asset Library checkout.

```powershell
$env:GRAPHICS_CHECKOUT = 'C:\path\to\clusterio-graphics'
pnpm run test:graphics
```

The command builds Chat Relay, regenerates and compares the fixture, runs the consumer contracts and validates both controller plugins over a virtual link. The local unified package passed all 21 consumer contracts and both plugin tests, including publication withdrawal, same-pack fallback and pack deletion.

The fixture helper retains the original test adapter for that checkout. New integrations should use the [public package contracts](../test/contracts.test.js). Use `{revision: "a2", seed: 41}` or `{packId: 43, seed: 42}` when calling `buildFixture(directory, options)` to vary iron plate pixels across revisions and packs. Use `{seed: 43}` to change pixels for the same revision.

## Contract tests across repositories

| Owner | Exercise and expected behavior |
| --- | --- |
| Asset Library | Build twice and repack across sheet boundaries. Preserve named pixels, dimensions and aliases. Reject damaged hashes, missing sheets and invalid schemas. Verify startup, interrupted transfers, stale opens, removal, same-revision replacement and failed rebuilds over virtual links. |
| Both | Delay pack A’s first read, switch revisions and then select B. Only current results may win. Finish a build after the initial scan and refresh without a restart. Repacking identical art must preserve bindings. |
| Chat Relay fallback | Run with the Asset Library plugin uninstalled, disabled, unavailable and missing a tile. Check the same pack’s ordinary artwork, text without artwork, unchanged legacy digests and zero Discord writes. |
| Chat Relay image processing | Prepare 32, 56, 64 and 128 px tiles for 128 × 128 upload. Check all corners, alpha, lower-left quality placement, dimensions in new hashes and unchanged input buffers. Compare PNG and raw paths. |
| Chat Relay review | Select all items, locations and qualities. Preview achievements and technologies. CLI and dashboard must show matching pixels. Keep paths and sheet coordinates private. A changed image requires fresh approval. Mock Discord and verify one approved upload per distinct new image, none on preview or refresh. |

Use synthetic inputs for contract tests. The [other consumer guides](consumers/README.md) cover marker geometry, signal namespaces and destination icons.
