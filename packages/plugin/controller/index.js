import {open} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {LibraryCommand} from "../index.js";
import {attachStatus} from "./status.js";
import {attachArtwork} from "./artwork.js";
import {exporter} from "./exports.js";
import {itemReaders} from "./items.js";
import {describePack} from "./pack.js";
import {checkFolder, localLibrary} from "./library.js";

// Check an answer before any upload or publication depends on it. Only an initial acquisition has no revision.
function verify({name, packId, generation, revision, definitionIdentity: id}, job, expected) {
  const {game, settingsSha256, mods} = job.spec;
  if (name !== job.name || packId !== job.packId || typeof generation !== "string" || !generation
    || expected && generation !== expected.generation || expected?.revision && revision !== expected.revision
    || revision !== undefined && (!/^[a-f0-9]{64}$/.test(revision) || id?.game !== game
      || id.settingsSha256 !== settingsSha256 || !isDeepStrictEqual(id.mods, mods))) {
    throw Object.assign(new Error("Asset Library returned a different selection"), {status: 409});
  }
}

// Name each network failure. An unrecognized failure says nothing about the service.
const networkErrors = new Set(["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH",
  "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT"]);

const isOutage = ({status, name, cause}) =>
  status >= 500 || status === 408 || status === 429 || name === "TimeoutError" || networkErrors.has(cause?.code);
const isRejection = ({status, code}) => [401, 403, 409].includes(status) || code === "INCOMPATIBLE_SERVICE";
const failureState = ({status, code}) =>
  code === "INCOMPATIBLE_SERVICE" ? "incompatible" : status === 403 ? "failed" : "waiting";

export default async function setupController({controller, plugin, logger}, {
  token = process.env.FACTORIO_ASSET_CONTROLLER_TOKEN, retryMs = 30_000, service,
} = {}) {
  const {config, hooks} = controller;
  const principal = () => config.get("controller.default_mod_pack_id");
  const changes = new Set(), publications = new Set();
  // Coverage describes the publication. The job's state describes synchronization.
  let coverage = "";
  // Sources absent from the current publication.
  let absent = [];
  let current, publication, session, endpoint, timer, stopped = false;
  const pack = () => controller.modPacks.get(principal());
  let local;
  // An external address wins. Otherwise use the library this plugin runs, once it answers.
  function connection() {
    const url = config.get("asset_library.service_url");
    return url ? {url, token} : local ? {...local.state, local: true} : {};
  }
  const describe = ({packId, version}) => describePack(controller.modPacks.get(packId), {gameVersion: version, modStore: controller.modStore});
  function inputKey(packId, version) {
    try { return describe({packId, version})?.inputKey; }
    catch { return undefined; }
  }
  const exports = exporter({controller, logger, describe, supply, inputKey,
    connection: () => ({client: stopped ? undefined : session, name: config.get("asset_library.service_selection") ?? "clusterio.default"})});
  const items = itemReaders(() => ({job: current, pack: pack(), publication: catalog(principal())}),
    // Someone looking at icons never withdraws them from the consumers. The next synchronization decides that.
    value => openSnapshot(value, () => {}), openPair);
  changes.add(items.clear);
  const clearArtwork = attachArtwork(controller, () => stopped ? undefined : session, items);

  attachStatus(controller, () => stopped ? {} : {client: session, job: current, pack: pack()}, () => {
    const username = config.get("controller.factorio_username"), token = config.get("controller.factorio_token");
    return username && token ? {username, token} : undefined;
  }, {
    setup() {
      const {url, token, local: own, error} = connection();
      if (own) return error ? "The Asset Library couldn't start. " + error : "The Asset Library is starting.";
      return url && !token ? "Set FACTORIO_ASSET_CONTROLLER_TOKEN for the controller and restart it."
        : "Turn on “Run the Asset Library on this controller” in the controller settings and restart it.";
    },
    folder: () => local && !config.get("asset_library.service_url") ? path => checkFolder(config, path) : undefined,
    async target() {
      const releases = await Promise.resolve(controller.factorioVersions?.get()).catch(() => undefined);
      const version = releases?.find(({stable}) => stable)?.version ?? current?.spec?.game;
      return version && {version};
    },
    inputKey,
    jobs: exports.jobs, jobOf: exports.jobOf,
    choices: () => Object.entries(config.get("asset_library.instance_artwork") ?? {}).map(([id, {packId, version} = {}]) =>
      ({instanceId: Number(id), packId, version})).filter(row => Object.values(row).every(value => value !== undefined)),
  });

  function notify(listeners, value) {
    const failed = error => logger.warn("Asset Library listener failed. " + error.message);
    for (const listener of [...listeners]) {
      try { Promise.resolve(listener(value)).catch(failed); } catch (error) { failed(error); }
    }
  }

  function revoke() {
    const previous = publication;
    publication = undefined;
    coverage = "";
    absent = [];
    if (previous) notify(changes, previous.packId);
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => refresh(true), retryMs);
    timer.unref();
  }

  // Withdraw the publication for a synchronization or a reader alike. Replacing the job stops a pending
  // synchronization. The next one holds back partial artwork, or every retry would publish and withdraw it again.
  function reject(error) {
    current = {...current, busy: false, held: true, state: failureState(error), detail: error.message, error};
    revoke();
    schedule();
  }

  function catalog(id) {
    if (stopped || !publication || publication.packId !== id || id !== principal()) return;
    const pack = controller.modPacks.get(id);
    if (pack && !pack.isDeleted) return publication;
  }

  function status(packId) {
    if (packId !== principal() || current?.packId !== packId || stopped) {
      return {packId, state: "unavailable", available: false, coverage: "", revision: "",
        detail: "Only the controller default is selected"};
    }
    return {packId, state: current.state, available: !!catalog(packId), coverage,
      revision: catalog(packId)?.revision ?? "", detail: current.detail.slice(0, 300)};
  }

  function publish(job, result) {
    if (job !== current || stopped) return;
    job.state = result.phase;
    job.detail = result.error ?? result.missing?.map(m => m.name ?? "Factorio " + m.game).join(", ") ??
      (result.gaps?.length ? result.gaps.length + " coverage gaps" : "");
    if (!result.revision) return revoke();
    coverage = result.phase;
    const missing = (result.missing ?? []).map(source => JSON.stringify(source));
    const restored = absent.some(source => !missing.includes(source));
    absent = missing;
    // A repair can bring artwork back under the same revision. A new publication makes consumers read it again.
    // New damage keeps the publication, so whatever is still readable stays approved.
    if (!restored && publication?.fingerprint === result.generation && publication.revision === result.revision) return;
    publication = Object.freeze({packId: job.packId, revision: result.revision, fingerprint: result.generation});
    notify(changes, job.packId);
    notify(publications, publication);
  }

  // Send the mod files a selection still misses. Says whether there were any.
  async function supply(client, result, mods, live = () => !stopped) {
    let supplied = false;
    for (const missing of result.missing ?? []) {
      if (missing.kind !== "archive") continue;
      // Only open a pin from the controller's own selection. A response
      // from a remote service can never supply a local filesystem path.
      const pin = mods.find(mod => mod.sha1 && mod.sha1 === missing.sha1 &&
        mod.name === missing.name && mod.version === missing.version);
      const store = controller.modStore;
      // Open the file before the request. A missing archive is then never mistaken for a service failure.
      const file = pin && store?.getMod(pin.name, pin.version, pin.sha1) &&
        await open(join(store.modsDirectory, pin.name + "_" + pin.version + ".zip")).catch(() => undefined);
      if (!live()) {
        if (file) await file.close();
        return false;
      }
      if (!file) {
        throw Object.assign(new Error("Selected mod archive unavailable in the controller store"), {local: true});
      }
      const stream = file.createReadStream();
      // The upload reports a read failure. A lost connection can leave the stream unread.
      stream.on("error", () => {});
      try { await client.upload(pin, stream); }
      finally { stream.destroy(); }
      if (!live()) return false;
      supplied = true;
    }
    return supplied;
  }

  // Any exported pair can be looked at. Only the default pack is published to other plugins.
  async function openPair(pair) {
    const client = session, {revision} = await exports.open(pair);
    const pack = controller.modPacks.get(pair.packId) ?? {id: pair.packId};
    return {pack: {id: pack.id, name: (pack.name || "Mod pack " + pack.id) + " · Factorio " + pair.version},
      publication: {revision, fingerprint: revision, open: async () => client.openRevision(revision, {capped: true})}};
  }

  async function synchronize(job) {
    const {client, name, spec} = job;
    const live = () => !stopped && job === current;
    const before = await client.pointer(name);
    if (!live()) return;
    if (!spec) {
      if (before.generation) await client.remove(name, before.generation);
      return;
    }
    if (!before.iconLimits) {
      throw Object.assign(new Error("Upgrade the Asset Library service. It does not support icon size limits"),
        {code: "INCOMPATIBLE_SERVICE"});
    }
    const {game, settings, mods, packId} = spec;
    const known = publication && publication.fingerprint === before.generation && publication.revision === before.revision;
    // The service already names another selection. An outage from here on cannot retain this one.
    if (known) verify(before, job);
    else revoke();
    const keep = known && !before.outdated;
    let result = keep ? await client.retry(name, before.generation)
      : await client.select(name, {game, settings, mods}, {packId, expected: before.generation ?? null});
    if (!live()) return;
    verify(result, job, keep ? before : undefined);
    if (result.revision && result.missing?.length) {
      // A later repair can fail while other layers are already usable.
      if (job.held) job.partial = result;
      else publish(job, result);
    }
    const supplied = await supply(client, result, mods, live);
    if (!live()) return;
    if (supplied) {
      const {generation, revision} = result;
      result = await client.retry(name, generation);
      if (!live()) return;
      verify(result, job, {generation, revision});
    }
    job.held = false;
    publish(job, result);
  }

  function failed(job, error) {
    logger.warn("Asset Library synchronization failed. " + error.message);
    if (!error.local && !isOutage(error)) return reject(error);
    // The inputs are unchanged, or refresh would have revoked them. Keep the last verified publication.
    // If only this controller lacks a file, the rest of the selection stays usable.
    if (error.local && job.partial) publish(job, job.partial);
    if (!error.local || !publication) job.state = "waiting";
    job.detail = error.message;
    job.error = error;
  }

  function refresh(force = false) {
    if (stopped) return;
    const packId = principal();
    const {url, token, local: own} = connection();
    const name = config.get("asset_library.service_selection") ?? "clusterio.default";
    let spec, detail = "", unpinned = false;
    try {
      spec = describePack(controller.modPacks.get(packId),
        {gameVersion: config.get("asset_library.game_version"), modStore: controller.modStore});
      if (!spec) detail = "No controller default";
      if (!url || !token) detail = own ? "The Asset Library is starting" : "Configure the Asset Library URL and controller token";
    } catch (error) {
      detail = error.message;
      unpinned = error.code === "UNPINNED";
    }
    // A library this plugin runs gets another port and token at each start. Its artwork stays the same.
    const key = JSON.stringify([packId, own ? "local" : url, name, spec?.inputKey, own && !url ? "" : detail]);
    if (url === endpoint && current?.key === key && (current.busy || !force && ["ready", "resolved"].includes(current.state))) return;
    if (current?.key !== key) revoke();
    clearTimeout(timer);
    const held = current?.key === key && current.held;
    const job = current = {key, packId, name, spec, detail, unpinned, held, state: detail ? "unavailable" : "checking"};
    if (url !== endpoint) {
      clearArtwork();
      items.reset();
      exports.clear();
      void session?.close();
      session = undefined;
      endpoint = url;
    }
    if (!url || !token) return;
    try {
      session ??= AssetLibrary.connectService({url, token,
        onError: error => logger.warn("Asset Library: " + error.message)});
    } catch (error) {
      job.state = "failed";
      job.detail = error.message;
      return;
    }
    job.client = session;
    job.busy = true;
    void synchronize(job).catch(error => {
      if (job === current && !stopped) failed(job, error);
    }).finally(() => {
      job.busy = false;
      if (job === current && !stopped) schedule();
    });
  }

  async function openSnapshot(value, withdraw) {
    if (!value || value !== catalog(value.packId)) throw new Error("Stale asset publication");
    const client = session, job = current;
    // While the library restarts, its published artwork stays approved.
    if (!client) throw Object.assign(new Error("Asset Library is not running"), {status: 503});
    // A late failure cannot affect a newer publication or connection.
    const observe = (read, disproves = isRejection) => async (...args) => {
      try { return await read(...args); } catch (error) {
        if (!stopped && publication === value && session === client && disproves(error)) withdraw(error);
        throw error;
      }
    };
    const icon = read => observe(async query => {
      const image = await read(query);
      return image && Object.freeze({...image, toPNG: observe(image.toPNG), toRGBA: observe(image.toRGBA)});
    });
    // This reads the selection itself, so any failure but an outage counts, as in a synchronization.
    // Afterwards one unusable image says nothing about the selection.
    const snapshot = await observe(async () => {
      const result = await client.forPack(job.name).snapshot({capped: true});
      verify({...result, generation: result.identity}, job,
        {generation: value.fingerprint, revision: value.revision});
      return result;
    }, error => !isOutage(error))();
    if (value !== catalog(value.packId)) throw new Error("Stale asset publication");
    return Object.freeze({
      definitionIdentity: snapshot.definitionIdentity,
      getIcon: icon(snapshot.getIcon), getSignalIcon: icon(snapshot.getSignalIcon),
      listIcons: observe(snapshot.listIcons), getInventory: observe(snapshot.getInventory),
    });
  }

  hooks.modPacksUpdated.attach(plugin.name, async packs => {
    if (packs.some(pack => pack.id === principal())) refresh();
  });
  hooks.modsUpdated?.attach(plugin.name, async () => refresh());
  hooks.controllerConfigFieldChanged.attach(plugin.name, async field => {
    // The library learns both when it starts. Its restart synchronizes by itself.
    if (local && ["asset_library.game_directory", "asset_library.service_selection"].includes(field)) {
      void local.restart();
      if (!config.get("asset_library.service_url")) return;
    }
    if (["controller.default_mod_pack_id", "asset_library.service_url", "asset_library.service_selection",
      "asset_library.game_version"].includes(field)) refresh();
  });
  hooks.shutdown.attach(plugin.name, async () => {
    stopped = true;
    clearArtwork();
    clearTimeout(timer);
    revoke();
    publications.clear();
    changes.clear();
    await session?.close();
    await local?.stop();
  });
  controller.handle(LibraryCommand, async ({action, packId}) => {
    if (packId === principal() && action === "rebuild") refresh(true);
    return status(packId);
  });
  if (!config.get("asset_library.service_url") && config.get("asset_library.run_library")) {
    local = localLibrary({config, logger, service, onChange: () => refresh(true)});
  }
  refresh();
  return {
    principal, status, catalog,
    onCatalogPublished(listener) {
      publications.add(listener);
      return () => { publications.delete(listener); };
    },
    onCatalogChanged(listener) {
      changes.add(listener);
      return () => { changes.delete(listener); };
    },
    openSnapshot: value => openSnapshot(value, reject),
    // Other plugins find the library by this property, whatever this plugin is called.
    get assetLibraryProvider() { return this; },
  };
}
