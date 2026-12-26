export {listen} from "./api/http.js";
import {Refusal} from "./refusal.js";
import {changes} from "./changes.js";
import {claim} from "./storage/lease.js";
import {clearStaging} from "./storage/store.js";
import {downloads} from "./acquisition/download.js";
import {sources} from "./acquisition/sources.js";
import {railMeasurements} from "./definitions/rail-ids.js";
import {beltTables} from "./assets/belts.js";
import {pipeTables} from "./assets/pipes.js";
import {machinePictures} from "./assets/machines.js";
import {vehicleTables} from "./assets/vehicles.js";
import {railProfile} from "./assets/rail-profile.js";
import {definitions} from "./definitions/resolve.js";
import {assets} from "./assets/library.js";
import {processor} from "./processing/images.js";
import {selections} from "./packs/selections.js";
import {inventory, parseSpec} from "./packs/spec.js";

export async function openService(options) {
  const {store, release} = await claim(options.directory, options.program);
  try {
    const {api, stop} = await initialize(store, options);
    let closing;
    const active = new Set();
    function guard(fn) {
      return (...args) => {
        if (closing) throw new Refusal("The Asset Library is stopping.", 503);
        const result = fn(...args);
        if (result instanceof Promise) {
          active.add(result);
          const done = () => active.delete(result);
          result.then(done, done);
        }
        return result;
      };
    }
    const functions = Object.entries(api).map(([name, fn]) => [name, guard(fn)]);
    return Object.freeze({...Object.fromEntries(functions),
      close() { return closing ??= Promise.allSettled([...active, stop()]).then(release); }});
  } catch (error) {
    await release();
    throw error;
  }
}

async function initialize(store, options) {
  await clearStaging(store, options.log ?? console.error);
  const {announce, onChange, listening, close: silence} = changes();
  const original = sources(store, options, announce);
  await original.registry.discover();
  const resolver = definitions(store, original, options);
  const measure = railMeasurements(store, resolver, options);
  const images = processor(store, options);
  const library = assets(store, images);
  const clients = await downloads(options, original.registry, announce);
  const {look, ...assignments} = await selections(store, original, resolver, library, clients, {...options, announce, listening});
  // Files can be deleted, damaged or repaired without this library, and a picture can fail to render. Nothing announces
  // that: a system doesn't report it reliably for network drives and folders of a container. So one look for all
  // listeners replaces the checks that each of them would make, and nobody looks while nobody listens.
  let looking;
  const timer = setInterval(() => { looking ??= look().finally(() => { looking = undefined; }); }, options.watchMs ?? 30_000);
  timer.unref();
  const api = Object.freeze({
    onChange,
    downloadClient: clients.start,
    checkAccount: clients.checkAccount,
    importInstallation: original.importInstallation,
    importMod: original.importMod,
    listSources: original.listSources,
    listArtwork: original.listArtwork,
    sourceOriginal: original.sourceOriginal,
    withInputs: resolver.withInputs,
    async inspect(spec) {
      const {game, mods, missing} = await inventory(original, parseSpec(spec));
      for (const source of [game, ...mods]) if (source) await original.verify(source);
      missing.push(...original.repairs(spec, game, mods));
      return {installation: game?.id, mods: mods.map(({id, name, version}) => ({id, name, version})), missing};
    },
    ...assignments,
    async belts(revision) { return beltTables(await resolver.open(revision)); },
    async pipes(revision) { return pipeTables(await resolver.open(revision)); },
    async vehicles(revision) { return vehicleTables(await resolver.open(revision)); },
    async machines(revision, queries) { return machinePictures(await resolver.open(revision), queries); },
    async railProfile(revision) { return railProfile(await resolver.open(revision), measure); },
    async batch(revision, requests) {
      const originals = Array.isArray(requests) && requests.every(query => query?.kind === "original");
      const navigation = Array.isArray(requests) && requests.every(query =>
        query?.kind === "icon" && (query.type === "item-group" || query.category === "item-group"));
      return library.batch(await resolver.open(revision, originals ? "originals" : navigation ? "cached" : "definitions"), requests);
    },
    async iconMenu(revision, categories, options) {
      return library.menu(await resolver.open(revision, "cached"), categories, options);
    },
    async listIcons(revision, category, options) { return library.list(await resolver.open(revision), category, options); },
    async image(revision, sha256, path) {
      const pack = await resolver.open(revision, path ? "originals" : "prepared");
      return library.image(pack, sha256, path);
    },
    stats() {
      return structuredClone({storage: store.stats, acquisition: original.stats, definitions: resolver.stats,
        processing: images.stats});
    },
  });
  return {api, async stop() {
    clearInterval(timer);
    silence();
    await Promise.all([clients.close(), looking]);
  }};
}
