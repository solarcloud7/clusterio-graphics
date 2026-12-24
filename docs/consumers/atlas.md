# Atlas • map artwork

[Consumer guides](README.md) · [Atlas adapter](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/tools/sprites/graphics.mjs) · [Atlas contract](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/docs/graphics-contract.md)

The linked Atlas adapter uses the Asset Library during the **offline sprite build**. It generates sheets and placement data so the viewer can draw without a Factorio installation. The service also offers a [direct reader](service.md#atlas).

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

## Where the handoff happens

| Atlas tool | Shared work | Why Atlas keeps the rest |
| --- | --- | --- |
| [Game art extraction](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/tools/sprites/extract-game-art.mjs) | The library reads the selected module directories after extraction. | Atlas selects the client volume and the subset needed by its prototype dump. A filename cannot establish the pack version. |
| [Runtime comparisons](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/tools/sprites/workflow/runtime-art.mjs) | One source resolver reads the selected versioned ZIPs. | Atlas associates the archive list with the captured pack and compares rendered layers. |
| [Mover build](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/tools/sprites/build-movers-sheet.mjs) | The adapter reads original bytes and optionally checks a catalog tile. | The existing mover key, guard pixels and centered anchor must remain stable. |
| [Frame geometry](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/tools/sprites/native/sprite-frame.mjs) | A complete texture retains every frame. | Frame offsets and row lengths come from the prototype. A square icon crop cannot replace them. |

Omit the optional catalog binding to use the local Spidertron crop. If original texture access fails, keep serving the last accepted sheets and placement metadata together.

## Belts and pipes

The library names the pictures. Atlas knows where a belt is and what is next to it, so it chooses the name.

```mermaid
flowchart LR
  G["Belt definition and original sheet"] --> L["Asset Library<br/>names each direction, curve and end"]
  L -->|"once for each pack"| T["Table and unchanged sheet"]
  T --> A["Atlas<br/>direction, neighbours, tick"]
  A --> D["Any number of belts drawn from one sheet"]
```

```js
import {beltFrame, beltParts} from "@solarcloud7/clusterio-asset-library/belts";
import {pipePicture} from "@solarcloud7/clusterio-asset-library/pipes";

const {rows: belts, gaps} = await snapshot.getBelts();
const belt = belts.find(({name}) => name === "turbo-transport-belt");
const sheet = await belt.layers[0].image.toPNG(); // The game's own file, nothing is cut
const frame = beltFrame(belt, {tick, x, y});
const {parts, unknown} = beltParts(belt, {direction: 4, shape: "straight", inputs: 0, outputs: 1, frame});
for (const {offset, layers} of parts) {
  for (const {role, region, scale, shift, tint, blend, image} of layers) {
    if (role === "body" || role === "glow") draw(image, region, {x: x + offset[0] + shift[0], y: y + offset[1] + shift[1], scale, tint, blend});
  }
}

const {rows: pipes} = await snapshot.getPipes();
const layers = pipes[0].pictures[pipePicture({north: true, east: false, south: true, west: false})];
```

- `beltParts` returns the parts from back to front. An open end reaches onto the next tile, `offset` tiles away.
- Each part and each pipe picture has layers from back to front. Most have one. A mod can add a colored one, so apply `tint` and `blend`. The roles `body` and `glow` are ordinary artwork. The game draws a glow once more as a light. The other roles are `shadow` and `light`.
- Give `inputs` and `outputs` only when they are known. Otherwise the end is listed in `unknown`, and Atlas decides.
- The rules need no network and no Node, so a page can load `belts/index.js` and `pipes/index.js`. Keep the two folders beside each other.
- Without `tick`, a belt shows its first frame. Turbo belts use the other half of their frames on every second tile.
- Belts and pipes that can't be read are listed in `gaps` with the reason, and the others still work.
- The list also has underground belts, splitters and loaders, for the belt inside them. `beltParts` doesn't know their other pictures or their covered half.
- Pipes have two more pictures with a window, `straight_vertical_window` and `straight_horizontal_window`. These tables leave them out.
- A service older than 0.9.0 answers with the error code `INCOMPATIBLE_SERVICE`.

## Tanks, underground pipes and machines beside a pipe

Atlas says which connections are in use. The library returns the picture with the right pipe ends and covers. `drawingOrder` then sorts the layers of the whole map from back to front.

```js
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";

const [tank] = await snapshot.getMachines([{type: "storage-tank", name: "storage-tank", options: {direction: 0, connections: {}}}]);
const connections = Object.fromEntries(tank.connections.map(({path, target: [dx, dy]}) => [path, pipeAt(x + dx, y + dy) ? "connected" : "open"]));
const [picture] = await snapshot.getMachines([{type: tank.type, name: tank.name, options: {direction: 0, connections}}]);

for (const layer of picture.layers) parts.push({x, y, layer});
// The layers of a pipe have no render layer of their own. The game draws them in `object`.
for (const pipe of pipes) for (const layer of pipe.layers) parts.push({x: pipe.x, y: pipe.y, layer: {...layer, renderLayer: "object"}});

for (const {x, y, layer: {image, region, scale, shift, tint, blend}} of parts.sort(drawingOrder)) {
  draw(image, region, {x: x + shift[0], y: y + shift[1], scale, tint, blend});
}
```

- `getMachines` answers like [`machinePicture`](../../packages/asset-library/README.md#pipe-connections), with the original sheet of each layer. Both run the same rule. An offline build can call `machinePicture` with the prototype instead. One call takes any number of machines.
- To build a table once for each pack, ask for every direction with all connections `connected`, all `open` and all `unused`. Each layer of a pipe end or cover names its `connection`, so a page can pick it for each connection.
- Ask for these machines in their exact state instead, because one connection changes other parts of them. With `fluid_boxes_off_when_no_fluid_recipe`, covers depend on the other connections. With `enable_working_visualisations` in a fluid box, such as in a foundry or a thruster, connections switch on parts that name no `connection`.
- One order serves the whole map: [render layer, y, x and secondary order](../../packages/asset-library/README.md#draw-several-entities). The library's guide also says [what is certain about it](../../packages/asset-library/README.md#what-is-certain-about-connections-and-the-order). A renderer that sorts by one number can use the place of each part in the sorted list.
- A connection that Atlas doesn't know is named in `gaps` with the reason `unknown-connection`. So are the window and the fluid of a tank, with `unsupported-fluid`.
- A service without this address answers with the error code `INCOMPATIBLE_SERVICE`.

## Trains

Atlas says where each vehicle is and how it stands. The library chooses the pictures. Ask for the vehicles once for each pack. While the trains move, `vehiclePicture` runs in the application and makes no request.

```js
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const vehicles = new Map((await snapshot.getVehicles()).rows.map(vehicle => [vehicle.name, vehicle]));

// `drawData` is `LuaEntity.draw_data`, and x and y are the position of the entity.
const parts = trains.flatMap(({name, x, y, drawData: {position, orientation, slope, height}, elevated, color}) => {
  const vehicle = vehicles.get(name);
  // The `gaps` beside `rows` name a vehicle that the service couldn't read. The others are still drawn.
  if (!vehicle) return [];
  const {prototype, files} = vehicle;
  const wheels = slope ? rampWheels(prototype, {orientation, slope, height}) : undefined;
  const {layers, gaps} = vehiclePicture(prototype, {orientation, slope, wheels, elevated});
  // What the library can't draw here, such as the wheels on a curve.
  for (const {path, reason} of gaps) console.warn("Missing in the picture:", name, path, reason);
  // The pack can lack a file. The vehicle's own `gaps` say which definition needs it.
  return layers.filter(({filename}) => Object.hasOwn(files, filename)).map(layer => ({x, y, layer, position,
    image: files[layer.filename].image, color: layer.runtimeTint ? color : undefined}));
});

for (const {layer: {region, shift, scale, tint, blend}, position, image, color} of parts.sort(drawingOrder)) {
  draw(image, region, {x: position.x + shift[0], y: position.y + shift[1], scale, tint, blend, color});
}
```

- The result is the same as [without a service](../../packages/asset-library/README.md#locomotives-and-wagons-offline), also what isn't known yet. That page explains the options, the layers and the gaps.
- `files` has every original sheet that the vehicle can need, once. Download it when a layer first uses it, or all of them at the start. Vehicles that share a file share its download.
- One picture outside of a file makes that whole file unusable for the vehicle. `gaps` then names every definition that uses it. If a sheet has several files, the vehicle can miss its body in some headings only.
- The status of a pack doesn't check these files by itself, as for belts and machines. Declare the ones you can't do without as `{kind: "original", path}`.
- `vehicleCells(prototype)` lists every picture once, for a sheet that is built ahead of time.
- A page in a browser can get `prototype` from your own server and run the same rule. Send it the address of each file instead of `image`.
- `gaps` beside `rows` lists vehicles that the service couldn't read at all, such as one with more than 100,000 pictures.
- A service without this address answers with the error code `INCOMPATIBLE_SERVICE`.

## Why keep the local crop?

Use `await snapshot.getIcon({type: "spider-vehicle", name: "spidertron"})` to request the marker. The catalog cannot infer which runtime pack the map represents. The programmatic builder checks the trusted association between the Atlas pack digest and the catalog’s pack ID, revision and fingerprint before and after opening a reader.

- Missing, stale, transparent or different artwork leaves the local crop in use.
- A 64 × 64 candidate must match **all** local RGBA bytes, including pixels with zero alpha. Other mip sizes keep Atlas’s normal crop.
- A missing world sprite follows Atlas’s missing-key behavior. Substituting an inventory icon would lose the geometry and hide a rendering error.

For the original strip, Atlas passes the result of `await image.toPNG()` to its existing renderer. It requests RGBA directly for the optional catalog comparison. The [original texture tests](../../test/images.test.js) check that complete strips survive directory and ZIP access. Use the [shared capture](../shared-capture.md) to verify alignment separately. Visible equality is useful for previews. The Atlas substitution rule also compares hidden RGB.

For a full rail sheet, use `await image.toPNG()` when the renderer accepts PNGs. A 4096 × 8192 texture expands to 128 MiB of RGBA. The library checks the PNG structure and chunk checksums and returns the original file bytes without allocating that pixel buffer. Only `toRGBA()` decodes the texture. The [texture limits](../../packages/asset-library/README.md) are independent of the smaller icon sheet limit.

## Verify a change

From the Atlas inventory checkout with Node 24, install the locked npm release and run the [consumer tests](https://github.com/solarcloud7/clusterio-atlas/blob/4fad942433c06a5b0d5754c35ba3f797e349268b/tools/contracts/graphics/published.test.mjs).

```sh
npm ci
node --test tools/contracts/graphics/*.test.mjs
```

Compare original textures byte for byte. Compare decoded marker pixels, padding and anchor separately, since PNG encoders can produce different files for identical pixels. Test a stale publication and a missing key as well as the successful path.
