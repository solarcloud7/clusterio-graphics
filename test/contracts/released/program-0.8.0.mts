// FROZEN. A TypeScript program written for version 0.8.0, which calls every public function once with only what is
// required and once with every option. It is only compiled. Never edit this file to make a test pass.
import {AssetLibrary, pixelDigestV1, type AssetConnection, type AssetContext, type AssetImage, type AssetPack, type AssetReader, type AssetRequirements,
  type AssetService, type AssetSnapshot, type BuildOptions, type DefinitionOptions, type IconEntry, type InventoryIcon, type PackSpec, type PackStatus,
  type ServiceImage, type ServiceOptions, type ServiceReader} from "@solarcloud7/clusterio-asset-library";
import {groundColumns, profileGap, ruleVersion, uniformColumns, type RailProfile} from "@solarcloud7/clusterio-asset-library/rails";
import {deckPictures, elevatedRuleVersion, fenceSections, rampFenceEnd, selectDeck, selectTransition, transitionDirection,
  transitionPictures, type HasTrack, type Sheet} from "@solarcloud7/clusterio-asset-library/rails/elevated";
import {selectSignal, signalAlignment, signalPictures, signalRuleVersion, signalSites} from "@solarcloud7/clusterio-asset-library/rails/signals";

const text = (value: string) => value, count = (value: number) => value, flag = (value: boolean) => value;

export async function pixels(image: AssetImage) {
  const data: Buffer = await image.toRGBA(), png: Buffer = await image.toPNG();
  const source: "enhanced" | "original" = image.source;
  return [text(pixelDigestV1({width: image.width, height: image.height, data})), png.length, source];
}

export async function reader(from: AssetReader) {
  const images: (AssetImage | undefined)[] = [await from.getIcon({type: "item", name: "iron-plate"}),
    await from.getIcon({category: "item", name: "iron-plate", source: "enhanced"}), await from.getSignalIcon({name: "iron-plate"}),
    await from.getSignalIcon({name: "signal-A", type: "virtual", quality: "legendary"})];
  const listed: readonly IconEntry[] = await from.listIcons("item");
  const rows: readonly InventoryIcon[] = await from.getInventory(["item", "quality"]);
  return [images.length, ...listed.map(({type, category, name, source}) => [type, category, name, source]), ...rows.map(row => text(row.digest))];
}

export async function controllerPlugin(context: AssetContext) {
  const connection: AssetConnection = await AssetLibrary.connect(context);
  await AssetLibrary.connect({controller: context.controller});
  for (const pack of [connection.principal(), connection.forPack(1), connection.forInstance(20)] satisfies AssetPack[]) {
    const unsubscribe: () => void = pack.onChange(() => {});
    const snapshot: AssetSnapshot = await pack.snapshot();
    snapshot.assertCurrent();
    const {packId, definitionIdentity} = snapshot;
    await Promise.all([reader(pack), reader(snapshot)]);
    unsubscribe();
    console.log(text(snapshot.identity), packId?.toFixed(), definitionIdentity?.mods.map(({name, version, sha1}) => name + version + sha1), definitionIdentity?.build);
  }
  await connection.close();
}

export async function serviceReader(from: ServiceReader) {
  await reader(from);
  const [first] = await from.batch([{kind: "icon", type: "item", name: "a"}, {kind: "original", path: "__base__/a.png"},
    {kind: "icon", category: "item", name: "a", digest: true, layersOnly: true, capped: true}, {kind: "sprite", type: "rail-signal", name: "a"}]);
  const {layers, gaps, digest, bodyDirection, kind, revision, name, type, size, state} = await from.getLayers({type: "rail-signal", name: "rail-signal",
    state: {direction: "east", elevation: "elevated", color: "green", alignment: 0, frame: 1, variation: 2}});
  await from.getLayers({category: "entity", name: "straight-rail"});
  await from.getLayers({type: "straight-rail", name: "straight-rail", state: {direction: 4, columns1: uniformColumns(1)}});
  const original: ServiceImage | undefined = await from.getOriginal("__base__/a.png");
  const icon: ServiceImage | undefined = await from.getIcon({type: "item", name: "a"});
  for (const {role, order, section, source, image, region, tint, left, top, side, scale, shift, blend, renderLayer} of layers) {
    console.log(text(role), count(order), section, source.path, source.sha256, await pixels(image), region.left + region.top + region.width + region.height, tint[3],
      left, top, side, scale, shift?.[1], blend, renderLayer);
  }
  for (const {inputs, gaps} of await from.listIcons("item")) console.log(text(inputs), gaps.length);
  return [first.image?.sha256, original?.sha256, icon?.sha256, digest, bodyDirection, kind, revision, name, type, size, state, gaps.map(({role, order, path, sha256, reason}) => [role, order, path, sha256, reason])];
}

const required: ServiceOptions = {url: "http://127.0.0.1", token: "test"};
const wanted: PackSpec = {game: "2.1.25", mods: [{name: "base", version: "2.1.25"}]};
const complete: PackSpec = {...wanted, settings: "", installation: "a", build: 1};
const needs: AssetRequirements = {required: [{kind: "icon", type: "item"}, {kind: "original", path: "__base__/a.png"}],
  optional: [{kind: "sprite", type: "rail-signal", name: "a", state: {color: "red"}}, {kind: "icon", category: "item", capped: true}], selections: ["default"]};

export async function renderer() {
  const client: AssetService = AssetLibrary.connectService(required);
  await AssetLibrary.connect(required);
  AssetLibrary.connectService({url: new URL("http://127.0.0.1"), token: "test", cacheBytes: 1, timeoutMs: 1, pollMs: 1, onError: error => console.warn(error)});
  for (const pack of [client.principal(), client.forPack("default")]) {
    const unsubscribe: () => void = pack.onChange(({phase, gaps, ready}: PackStatus) => console.log(phase, gaps, ready));
    unsubscribe();
    const {phase, revision, generation, packId, missing, error, checked, coverage, applications, outdated, iconLimits} = await pack.status();
    console.log(phase === "ready", revision, generation, packId, missing?.map(source => source.kind === "archive" ? source.sha1 : source.game), error, checked,
      coverage?.state, coverage?.requiredGaps, applications?.map(({name, coverage}) => name + coverage.optionalGaps), outdated, iconLimits);
    await serviceReader(pack);
    await pack.snapshot({});
    await pack.snapshot({capped: true});
    const snapshot = await pack.snapshot();
    await serviceReader(snapshot);
    await snapshot.assertCurrent();
    const profile: RailProfile = await snapshot.railProfile();
    console.log(flag(await snapshot.isCurrent()), snapshot.name, snapshot.identity, snapshot.revision, snapshot.packId, snapshot.definitionIdentity.inputKey, profile);
  }
  const {revision, ...saved} = client.openRevision("a");
  client.openRevision("a", {capped: true});
  await serviceReader(saved);
  const [{id, kind, name, version, count: files}] = await client.listSources();
  await client.listArtwork(id);
  const {files: [entry], total, offset} = await client.listArtwork(id, {search: "a", offset: 0, limit: 1});
  const {bytes, work} = await client.getSourceOriginal(id, entry);
  const pointer = await client.pointer("default"), names: readonly string[] = await client.list();
  const {application, installed} = await client.declare("renderer", needs);
  await client.declare("renderer", null);
  await client.declare("renderer", {});
  const {mods, missing} = await client.inspect(wanted);
  await client.select("default", wanted);
  const selected: PackStatus = await client.select("default", complete, {packId: 1, expected: null});
  await client.retry("default", selected.generation ?? "");
  await client.remove("default");
  await client.remove("default", "a");
  const pin = {name: "a", version: "1.0.0", sha1: "a"};
  const {sha256} = await client.upload(pin, new Uint8Array());
  const {selected: row, clients, missingClients, downloads, exports, prepared} = await client.dashboard();
  const account = {version: "2.1.25", edition: "alpha", username: "a", token: "a"} as const;
  const {blocked, problem, storage, current} = await client.downloadClient(account);
  const {ok, reason, refused} = await client.checkAccount(account);
  const {requests, downloads: loaded, imageBytes, hits, joined} = client.stats();
  await client.close();
  return [revision, kind, name, version, files, total, offset, bytes.length, work?.decodes, pointer.phase, names, application, installed, mods[0].id, missing.length,
    sha256, row?.state, row?.resolution.outcome, clients[0].verification, missingClients[0].selections, downloads?.current?.phase, exports?.[0].packId, prepared?.[0].requestKey,
    blocked, problem, storage?.freeBytes, current?.received, ok, reason, refused, requests + loaded + imageBytes + hits + joined];
}

export async function offlineTool(roots: Record<string, string>) {
  const target = {directory: "a", packId: 1, revision: "a"}, identity: DefinitionOptions = {roots, game: "2.1.25", mods: wanted.mods, directory: "a"};
  const {defines, prototypes, definitionIdentity, dumpPath, cached} = await AssetLibrary.resolveDefinitions(identity);
  await AssetLibrary.resolveDefinitions({...identity, executable: "a", settings: new Uint8Array(), timeoutMs: 1});
  const built = await AssetLibrary.buildFromGame({...identity, packId: 1, cacheDirectory: "a"});
  await AssetLibrary.buildFromGame({...identity, packId: 1, cacheDirectory: "a", revision: "a"});
  const least: BuildOptions = {...target, defines, prototypes, roots};
  const {entries, sheets} = await AssetLibrary.build(least);
  await AssetLibrary.build({...least, cacheDirectory: "a", game: "2.1.25", mods: wanted.mods, definitionIdentity, width: 1, maxHeight: 1,
    onBuildStats: ({rendered, reused, unique, created}) => console.log(rendered + reused + unique + created)});
  await reader(await AssetLibrary.openCatalog(target));
  await AssetLibrary.openCatalog({...target, fingerprint: "a"});
  const sources = await AssetLibrary.openSources(roots);
  const texture: AssetImage | undefined = await sources.getTexture("__base__/a.png");
  await sources.close();
  return [dumpPath, cached, built.catalog.schema, built.stats.unique, entries[0].sources, sheets[0].bytes, texture?.width];
}

export async function rails(profile: RailProfile, prototype: Sheet, has: HasTrack) {
  const placement = {type: "straight-rail", name: "straight-rail", direction: 0, x: 1, y: 1}, both = [true, false] as const;
  const ground = profileGap(profile) ?? groundColumns(profile, placement);
  const deck = await deckPictures("elevated-straight-rail", 0, prototype, (sprite, column, frames) => [Object.keys(sprite).length + column + frames]);
  const ramp = await transitionPictures("rail-ramp", 0, prototype, ({layers, index, columns, offset, cutY}) => [[layers.length + index + columns + offset[0] + (cutY ?? 0)], []]);
  const table = await signalPictures("rail-signal", prototype, 0, ({layers, index, columns, offset, role, renderLayer}) => [layers.length, index, columns, offset, role, renderLayer]);
  const state = {x: 1, y: 1, direction: 0};
  return [ruleVersion, elevatedRuleVersion, signalRuleVersion, "reason" in ground ? ground.reason : ground.columns1.ties, transitionDirection("rail-ramp", 0),
    fenceSections("elevated-straight-rail", 0, both, has), fenceSections("elevated-straight-rail", 0, undefined, has, {mode: "first-draw", earlier: [true, true]}),
    rampFenceEnd(both), rampFenceEnd(both, {mode: "settled"}), selectDeck(deck, "elevated-straight-rail", 0, both, has)?.metals,
    selectDeck(deck, "elevated-straight-rail", 0, both, has, {mode: "settled"}), selectTransition(ramp)?.object, selectTransition(ramp, both, {mode: "settled"}),
    signalSites([[0, 0, 0, 0]])?.map(({x, y, direction, layer, turn}) => x + y + direction + layer + turn), signalAlignment(state)?.alignmentIndex0,
    signalAlignment({...state, turns: [0, 1]}), selectSignal(table, state)?.["elevated-rail-screw"], selectSignal(table, {...state, layer: 1, color: "red", turns: [2]})];
}

// What a program's own tests put in place of the library.
const image: AssetImage = {width: 64, height: 64, source: "enhanced", toPNG: async () => Buffer.alloc(0), toRGBA: async () => Buffer.alloc(0)};
const empty = {getIcon: async () => image, getSignalIcon: async () => undefined, listIcons: async () => [], getInventory: async () => []};
export const double: AssetConnection = {principal: () => pack, forPack: () => pack, forInstance: () => pack, close: async () => {}};
const pack: AssetPack = {...empty, onChange: () => () => {}, snapshot: async (): Promise<AssetSnapshot> => ({...empty, identity: "a", assertCurrent() {}})};
