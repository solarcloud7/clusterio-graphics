// FROZEN. Programs written for version 0.8.0, which use every member of its interface.
// Programs like these are in use and nobody updates them together with the library. Never edit this file to make a test pass.
import {AssetLibrary, pixelDigestV1} from "@solarcloud7/clusterio-asset-library";

// A program waits for what it needs, and gives up after ten seconds.
async function until(happened) {
  for (const end = Date.now() + 10_000; !happened();) {
    if (Date.now() > end) throw new Error("Nothing happened");
    await new Promise(resolve => { setTimeout(resolve, 5); });
  }
}

async function describe(image) {
  const {width, height, source} = image;
  const data = await image.toRGBA();
  return {width, height, source, digest: pixelDigestV1({width, height, data}), png: (await image.toPNG()).toString("latin1", 1, 4)};
}

// A controller plugin such as Chat Relay. `change` has to withdraw the artwork.
export async function controllerPlugin({controller, plugins, logger}, {instance, icon, signal, categories, change}) {
  const connection = await AssetLibrary.connect({controller, plugins, logger});
  let refreshed = 0;
  const pack = connection.principal(), other = connection.forPack(999), assigned = connection.forInstance(instance);
  const unsubscribe = pack.onChange(() => { refreshed++; });
  try {
    const snapshot = await pack.snapshot();
    const {identity, packId, definitionIdentity} = snapshot;
    const rows = await snapshot.getInventory(categories);
    snapshot.assertCurrent();
    const row = rows.find(({type, name}) => type === icon.type && name === icon.name);
    const image = await snapshot.getIcon({type: row.type, name: row.name, source: row.source});
    const result = {
      packId, game: definitionIdentity.game, mods: definitionIdentity.mods.map(({name}) => name),
      row: {category: row.category, type: row.type, name: row.name, source: row.source},
      image: await describe(image),
      sameDigest: (await describe(image)).digest === row.digest,
      sameIdentity: (await pack.snapshot()).identity === identity,
      signal: (await snapshot.getSignalIcon(signal)).source,
      listed: (await snapshot.listIcons(icon.category)).some(({type, name}) => type === icon.type && name === icon.name),
      direct: [(await pack.getIcon(icon.lookup)).width, (await pack.getSignalIcon(signal)).source,
        (await pack.listIcons(icon.category)).length > 0, (await pack.getInventory(categories)).length === rows.length],
      assigned: (await assigned.getIcon(icon.lookup))?.width,
      absent: await pack.getIcon({type: "item", name: "never-heard-of-it"}),
      other: await other.getInventory(categories),
    };
    await change();
    let stale;
    try { snapshot.assertCurrent(); } catch (error) { stale = error.message; }
    return {...result, stale, refreshed, afterwards: await pack.getInventory(categories)};
  } finally {
    unsubscribe();
    await connection.close();
  }
}

// A renderer with its own connection to the service, such as Atlas. The token needs every permission.
export async function renderer({url, token}, {name, spec, archive, item, sprite, original}) {
  const errors = [];
  const client = await AssetLibrary.connect({url, token, pollMs: 5, cacheBytes: 1024 ** 2, timeoutMs: 60_000,
    onError: error => errors.push(error)});
  try {
    const unselected = await client.pointer(name);
    const wanted = await client.inspect(spec);
    const uploaded = await client.upload(archive.pin, archive.bytes);
    const selected = await client.select(name, spec, {packId: 7, expected: null});
    const again = await client.retry(name, selected.generation);
    const declared = await client.declare("renderer", {required: [item], optional: [sprite]});
    const pack = client.forPack(name);
    const status = await pack.status();
    const {phase, revision, generation, packId, ready, gaps, definitionIdentity, coverage, applications} = status;
    const snapshot = await pack.snapshot({capped: true});
    await snapshot.assertCurrent();
    const [icon, layered, texture] = await snapshot.batch([{...item, digest: true}, sprite, {kind: "original", path: original}]);
    const layers = await snapshot.getLayers(sprite);
    const [layer] = layers.layers;
    const saved = client.openRevision(revision);
    const sources = await client.listSources();
    const artwork = await client.listArtwork(sources.find(({kind}) => kind === "installation").id, {search: "lights", offset: 0, limit: 5});
    const {bytes} = await client.getSourceOriginal(artwork.id, artwork.files[0]);
    const board = await client.dashboard();
    let changed, more = 0;
    const {requests} = client.stats(), unsubscribe = pack.onChange(value => { changed ??= value; });
    pack.onChange(() => { more++; });
    // The second check starts after the first one ended, and only then is there something to compare.
    await until(() => client.stats().requests > requests + 1);
    await client.declare("renderer", {required: [{...item, name: "never-heard-of-it"}]});
    await until(() => changed && more);
    unsubscribe();
    const refusals = [], stranger = await AssetLibrary.connect({url, token: "wrong", pollMs: 5, onError: error => refusals.push(error)});
    stranger.principal().onChange(() => {});
    await until(() => refusals.length);
    refusals.push(await stranger.pointer(name).catch(error => error));
    await stranger.close();
    const result = {
      before: [unselected.phase, wanted.missing.map(({kind}) => kind), uploaded.name],
      selected: [phase, packId, ready, gaps.length, revision === again.revision, declared.installed, coverage.state, applications.map(({name}) => name)],
      snapshot: [snapshot.name === name, snapshot.identity === generation, snapshot.revision === revision, snapshot.packId,
        snapshot.definitionIdentity.inputKey === definitionIdentity.inputKey, await snapshot.isCurrent()],
      icon: [icon.kind, icon.name, icon.type, icon.digest?.length, icon.gaps.length, await describe(icon.image)],
      layered: [layered.layers.length, layers.layers.length, layer.role, layer.order, layer.source.path, layer.source.sha256.length,
        layer.image.sha256.length, layer.region.width, layer.tint, layer.scale, layer.shift, layer.renderLayer],
      original: [texture.image.width, (await (await snapshot.getOriginal(original)).toPNG()).length, bytes.length],
      lookups: [(await snapshot.getIcon({category: item.category, name: item.name})).width,
        (await snapshot.getSignalIcon({name: item.name})).width, (await snapshot.listIcons(item.category)).length,
        (await snapshot.getInventory([item.category])).length, (await pack.getIcon({category: item.category, name: item.name})).width,
        (await pack.batch([item])).length, (await pack.getLayers(sprite)).layers.length, (await pack.getOriginal(original)).width,
        (await pack.listIcons(item.category)).length, (await pack.getInventory([item.category])).length,
        (await pack.getSignalIcon({name: item.name})).width],
      saved: [saved.revision === revision, (await saved.getIcon({category: item.category, name: item.name})).width,
        (await saved.batch([item])).length, (await saved.listIcons(item.category)).length, (await saved.getInventory([item.category])).length,
        (await saved.getLayers(sprite)).layers.length, (await saved.getOriginal(original)).width, (await saved.getSignalIcon({name: item.name})).width],
      board: [board.schema, board.clients[0].verification, Array.isArray(board.prepared), Array.isArray(board.missingClients)],
      names: await client.list(), counted: Object.keys(client.stats()).sort(),
      changed: [changed.name === name, changed.phase, changed.ready, changed.gaps.map(({application, required, query, missing}) => [application, required, query.name, missing.length])],
      refused: refusals.slice(-2).map(error => [error instanceof Error, error.status, error.message]),
      withdrawn: (await client.declare("renderer", null)).installed, removed: (await client.remove(name, generation)).phase,
    };
    // These need a Factorio account. Only their presence is part of the promise here.
    return {...result, account: [typeof client.downloadClient, typeof client.checkAccount, typeof snapshot.railProfile], errors};
  } finally {
    await client.close();
  }
}

// An offline tool such as Factograph. `build` needs the optional renderer.
export async function offlineTool({directory, packId, revision, roots, texture, prototypes, defines, icon}) {
  await AssetLibrary.build({directory, packId, revision, roots, prototypes, defines});
  const pack = await AssetLibrary.openCatalog({directory, packId, revision});
  const sources = await AssetLibrary.openSources(roots);
  try {
    const image = await sources.getTexture(texture);
    return {icon: (await (await pack.snapshot()).getIcon(icon)).width, texture: [image.width, image.source, (await image.toPNG()).length],
      absent: await sources.getTexture(texture.replace(".png", "-absent.png")),
      others: [typeof AssetLibrary.buildFromGame, typeof AssetLibrary.resolveDefinitions, typeof AssetLibrary.connectService]};
  } finally {
    await sources.close();
  }
}

export const entries = {
  "@solarcloud7/clusterio-asset-library": ["AssetLibrary", "pixelDigestV1"],
  "@solarcloud7/clusterio-asset-library/provider": ["createReaders", "digest", "readPublication", "validateIndex"],
  "@solarcloud7/clusterio-asset-library/offline": ["artwork", "categories", "color", "composite", "createVerified",
    "factorioBuild", "isModRoot", "layoutIcon", "limits", "resolveVerified", "textureSize", "texturePath", "withArchives"],
  "@solarcloud7/clusterio-asset-library/rails": ["groundColumns", "profileGap", "ruleVersion", "uniformColumns"],
  "@solarcloud7/clusterio-asset-library/rails/elevated": ["deckPictures", "elevatedRuleVersion", "fenceSections",
    "rampFenceEnd", "selectDeck", "selectTransition", "transitionDirection", "transitionPictures"],
  "@solarcloud7/clusterio-asset-library/rails/signals": ["selectSignal", "signalAlignment", "signalPictures",
    "signalRuleVersion", "signalSites"],
};
