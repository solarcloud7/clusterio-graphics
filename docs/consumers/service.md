# Use the shared service client

[Service setup](../service.md) · [Wire contract](../../contracts/README.md) · [Client types](../../packages/asset-library/client/remote.d.ts)

These examples use the direct service client in `@solarcloud7/clusterio-asset-library` 0.5.0 or newer. The [controller and offline interfaces](integrating.md) use different readers.

```js
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const client = AssetLibrary.connectService({
  url, token, onError: console.warn, onRestored: () => console.log("The Asset Library answers again"),
});
const selected = client.forPack("clusterio.default");
const unsubscribe = selected.onChange(status => console.log(status.phase, status.gaps));
const report = await selected.status();
if (!report.ready) console.warn(report.missing, report.gaps);
```

An application credential can install a [declaration](../service.md#declare-installed-applications) by calling `client.declare(name, value)`. Use the same session across jobs to reuse verified downloads. Keep declarations installed across disconnects. Call `unsubscribe()` and `await client.close()` at shutdown.

A pending selection without a revision cannot yet be pinned. Its error has the code `SELECTION_UNAVAILABLE` and says [how far it is and why](integrating.md#tell-errors-apart). Once it has a revision, a required gap may keep the pack incomplete while other verified images remain usable. Never silently substitute a previous default.

The service [announces its changes](../../contracts/README.md#changes) over one open connection, and the client then reads the status once for all subscribers of that selection. `onChange` reports changes in requirements, coverage gaps, loss and repair even without a revision change. Call `status()` to get the initial report or to check immediately. A file that was deleted, damaged or repaired on the service's disk, a picture that fails to render, and a damaged mod file that a new upload repaired are noticed within about 30 seconds. States that follow each other faster than they can be read can go unobserved.

After a lost connection the client connects again, waits a little longer after each failure, but never longer than `pollMs`, and reads everything once. So a change in the meantime isn't lost. A service up to version 0.9.0 can't announce anything, so the client asks it every `pollMs` instead, which is five seconds by default. Nothing in your program has to know the difference. Listening doesn't keep a program running.

An outage reaches `onError` once, however long it lasts and however many selections you follow. `onRestored` is called once when all of them answer again. A different kind of failure, such as a refused token, is announced on its own. A listener that is still busy does not delay the others. When it is done, it gets the latest state and skips the ones in between. If `onError` itself throws, Node prints a warning and the checks go on.

A pinned original lookup uses the revision's retained manifests. Downloading an already identified prepared image needs a valid revision record and its verified prepared PNG. Both can succeed if the definition dump is unavailable. A new prototype lookup needs the effective definitions.

## Follow everything else

`forPack(name).onChange` follows the status of one selection. To follow the rest, such as a download or the list of sources, listen to the client itself, with a package newer than 0.9.0. Each message only says which parts changed, so read what you need.

```js
const stop = client.onChange(async ({parts, selections}) => {
  if (parts.includes("dashboard")) console.log((await client.dashboard()).downloads);
  if (parts.includes("sources")) console.log((await client.listSources()).length);
  if (parts.includes("selections")) console.log(selections ?? await client.list());
});
```

| Part | What it covers | Credential |
|---|---|---|
| `dashboard` | The answer of `dashboard()`: clients, downloads, exports, the selected pack | Controller or administrator |
| `selections` | The list and the status of the selections, which `selections` names. Without that list, any of them can have changed | Every one |
| `sources` | The answer of `listSources()` | Controller or administrator |

- **The first message names every part.** The same happens whenever something could have been missed, so the listener needs no code of its own for the start, an outage or an older service. During an outage and with an older service that comes again and again, at most `pollMs` apart, and reading is what tells you whether the service answers.
- **The listener isn't awaited.** A message can arrive while it still reads. If two reads at once would disturb you, remember that another one is due and start it afterwards.
- **An error of the listener** reaches `onError`. An outage only does if you also follow a selection.

Call `stop()` when you no longer need it.

## Inspect unassigned artwork

Controller and administrator sessions can verify retained originals independently of a selection. The dashboard uses this interface. Never embed the service credential in browser code.

```js
const sources = await client.listSources();
for (const {id, name, count} of sources) {
  console.log(name, count);
  const {files} = await client.listArtwork(id, {search: "plate", limit: 20});
  const file = files.find(entry => entry.width !== null);
  if (!file) continue;
  const {bytes, work} = await client.getSourceOriginal(id, file);
  console.log(file.path, bytes.length, work);
}
```

Use `offset` to page through the matching paths. The diagnostic read bypasses the client image cache and checks the bytes against the selected file. An absent `work` value means the request was unmeasured.

## Chat Relay

```js
const pinned = await selected.snapshot();
const [plate, quality] = await pinned.batch([
  {kind: "icon", category: "item", name: "iron-plate"},
  {kind: "icon", category: "quality", name: "legendary"},
]);
if (plate.image && quality.image) {
  const base = await plate.image.toRGBA();
  const badge = await quality.image.toRGBA();
  // The application owns the badge placement, review and Discord authorization.
  await pinned.assertCurrent();
}
```

Use `listIcons("item")` to discover names, input identities and gaps. A changed input is a reason to check the result. It does not establish that the visible pixels changed. Request `digest: true` on an individual icon to compute its visible digest. The existing `getInventory` deliberately requests all unambiguous visible digests in the chosen categories. It omits an icon with a missing layer or a failed digest and reports it to `onError`, with the names in `icons`. A final composed badge needs its own review. Use a text fallback for missing art.

## Atlas

```js
const render = await selected.snapshot();
const response = await render.getLayers({
  type: "rail-signal", name: "rail-signal",
  state: {direction: "east", elevation: "elevated", color: "green", alignment: 0},
});
for (const layer of response.layers) {
  const rgba = await layer.image.toRGBA();
  // Place using layer.shift, layer.scale, layer.role and layer.renderLayer.
}
for (const gap of response.gaps) console.warn(gap.role, gap.path, gap.reason);
```

The service selects the correct frame from its effective definitions. The caller knows the signal color, orientation, physical track alignment and world position. A missing shadow need not prevent drawing a body. Keep the snapshot until the job finishes. Switching the default affects the next job.

## Factograph

```js
const blueprint = await selected.snapshot();
const [rail] = await blueprint.batch([
  {kind: "sprite", type: "straight-rail", name: "straight-rail",
   state: {direction: "north", variation: 0}},
]);
const metal = rail.layers.find(layer => layer.role === "metals");
if (metal) {
  const sourceIdentity = metal.source.sha256;
  const frame = await metal.image.toPNG();
  // Request the entire file only when its other frames or original bytes are needed.
  const original = await blueprint.getOriginal(metal.source.path);
}
```

Batch the distinct states and place the returned layer images as many times as necessary. The client splits large batches into requests of up to 256. Raw file identity travels with every layer. A blueprint without live signal state can choose an explicit preview state or show the gap. The service never invents a live signal color.
