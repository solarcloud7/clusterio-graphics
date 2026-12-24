# Chat Relay controller contract

[Chat Relay usage](consumers/chat-relay.md) · [Add a consumer](consumers/integrating.md) · [Clusterio setup](clusterio.md)

Chat Relay’s `lib/graphics.ts` and [provider fixture](#shared-synthetic-fixture) define the behavior used here. New consumers can implement it through one package. Keep Discord state and approval policy in the bot.

## When artwork changes

The [controller plugin](clusterio.md) follows the default pack. The [independent service](service.md) verifies retained files, resolves the definitions and prepares artwork on request. Clusterio's standard export is outside this path.

The client and plugin in this workspace support the existing synchronous controller guard. Direct service snapshots support long reads and require an asynchronous freshness check before a current-selection action. See the [service examples](consumers/service.md#chat-relay) and [snapshot guards](architecture/10-revisions.md#before-an-external-action).

The provider contract covers the calls routed through it. Whether every Chat Relay view uses those calls depends on the bot. Separately, a manual Clusterio export or a consumer crop can repeat [work outside the service](architecture/08-processing.md#where-work-can-repeat).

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
| Inventory | The inventory includes unambiguous names with a concrete type, selected source and available visual digest. The service caches the visible digest by image identity. Use `listIcons` for discovery without preparing every result. |
| Preview | Read the exact row with `await snapshot.getIcon({type, name, source})`. Use `await image.toRGBA()` to composite a quality badge from the same snapshot. |
| Approval | Compare the reviewed identity to a new snapshot, verify the selected pixels and any overlay, then call `snapshot.assertCurrent()` immediately before the write. Drop stale work. |
| Refresh | An identical visual digest can preserve an existing verified mapping across repacks. New or altered artwork needs review. Refreshing alone makes no Discord changes. |

`pixelDigestV1({width, height, data})` includes the image dimensions and normalizes RGB only where alpha is zero. It leaves the input buffer untouched. The original file hashes still protect publication integrity. A digest of an individual tile cannot describe a finished composite.

## Shared synthetic fixture

Copy [chat-relay-v1.json](../test/fixtures/chat-relay-v1.json) unchanged into public consumer tests. It contains only generated shapes and sample labels. The top-level `icons` array records real reader results with category, concrete type, name, dimensions and base64 `png`. Decode with `Buffer.from(row.png, "base64")`. Public tests need no private modules or credentials.

The [generator](../test/fixtures/open-chat-relay.mjs) builds a temporary mod ZIP and uses the exporter with 128 px wide sheets capped at 256 px high. It covers aliases, a 56 px item, a 32 px quality badge, layered artwork, a 120 × 64 strip, asymmetric corners, transparency and item, fluid and virtual signals named `shared`. Regenerate and compare from the Clusterio Asset Library repository root with Node 24.

```sh
node test/fixtures/open-chat-relay.mjs
git diff -- test/fixtures/chat-relay-v1.json
pnpm test
```

The paired Chat Relay integration uses `test/lib/graphicsContract.test.ts` against the adjacent Asset Library package during development. From its repository root, run the focused test with Node 24.

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run test/lib/graphicsContract.test.ts
```

The two-plugin integration test in `ci/graphics.test.mjs` uses the Asset Library plugin and fixture generator. Prepare both checkouts and build the plugin as described in [setup](clusterio.md#setup). In PowerShell at the **Chat Relay** root, set `GRAPHICS_CHECKOUT` to the absolute path of the Asset Library checkout.

```powershell
$env:GRAPHICS_CHECKOUT = 'C:\path\to\clusterio-graphics'
pnpm run test:graphics
```

The command builds Chat Relay, regenerates and compares the fixture, runs the consumer contracts and validates both controller plugins over a virtual link. It checks publication withdrawal, pack deletion and independence from Clusterio’s icon files.

New integrations should use the [test kit](consumers/integrating.md#test-your-program), the [public types](../packages/asset-library/index.d.ts) and [connection tests](../test/connection.test.js). Use `{revision: "a2", seed: 41}` or `{packId: 43, seed: 42}` when calling `buildFixture(directory, options)` to vary iron plate pixels across revisions and packs. Use `{seed: 43}` to change pixels for the same revision.

## Contract tests across repositories

| Owner | Exercise and expected behavior |
| --- | --- |
| Asset Library | Build twice and repack across sheet boundaries. Preserve named pixels, dimensions and aliases. Reject damaged hashes, missing sheets and invalid schemas. Verify startup, interrupted transfers, stale opens, removal, same-revision replacement and failed rebuilds over virtual links. |
| Both | Delay pack A’s first read, switch revisions and then select B. Only current results may win. Finish a build after the initial scan and refresh without a restart. Repacking identical art must preserve bindings. |
| Chat Relay without a catalog | Test an absent, disabled or failed provider and missing tiles. Expect text, no borrowed images and zero Discord writes, even with a valid Clusterio sheet present. |
| Chat Relay image processing | Prepare 32, 56, 64 and 128 px tiles for 128 × 128 upload. Check all corners, alpha, lower-left quality placement, dimensions in new hashes and unchanged input buffers. Compare PNG and raw paths. |
| Chat Relay review | Select all items, locations and qualities. Preview achievements and technologies. CLI and dashboard must show matching pixels. Keep paths and sheet coordinates private. A changed image requires fresh approval. Mock Discord and verify one approved upload per distinct new image, none on preview or refresh. |

Use synthetic inputs for contract tests. The [other consumer guides](consumers/README.md) cover marker geometry, signal namespaces and destination icons.
