import {isDeepStrictEqual} from "node:util";
import {AssetLibrary, errorCodes} from "@solarcloud7/clusterio-asset-library";
import {controllerOf} from "@solarcloud7/factorio-asset-service/packs";
import {ArtworkChangedEvent, LibraryCommand, isDigest} from "../index.js";
import {attachStatus} from "./status.js";
import {attachArtwork} from "./artwork.js";
import {instanceChoices} from "./choices.js";
import {announcer, reader} from "./events.js";
import {exporter} from "./exports.js";
import {describeError, explain, failureLog, isOutage, isRejection, oneLine, tidy, unprepared} from "./failures.js";
import {itemReaders, unavailable} from "./items.js";
import {missingMods, supplyMods} from "./mods.js";
import {describePack} from "./pack.js";
import {patiently} from "./patience.js";
import {checkFolder, localLibrary, selectionName} from "./library.js";

// Check an answer before any upload or publication depends on it. Only an initial acquisition has no revision.
function verify({name, packId, generation, revision, definitionIdentity: id}, job, expected) {
  const {game, settingsSha256, mods} = job.spec;
  if (name !== job.name || packId !== job.packId || typeof generation !== "string" || !generation
    || expected && generation !== expected.generation || expected?.revision && revision !== expected.revision
    || revision !== undefined && (!isDigest(revision) || id?.game !== game
      || id.settingsSha256 !== settingsSha256 || !isDeepStrictEqual(id.mods, mods))) {
    throw Object.assign(new Error("Asset Library returned a different selection"), {status: 409});
  }
}

const failureState = ({status, code}) =>
  code === "INCOMPATIBLE_SERVICE" ? "incompatible" : status === 403 ? "failed" : "waiting";

const checking = "The mod pack is being checked.";

const conflictAttempts = 3;

// The token of a new account follows its name within this time, or it stays the same.
const tokenMs = 1_000;

// The states of a synchronization that ends with artwork.
const finished = new Set(["ready", "resolved", "incomplete"]);
// Without a mod pack there is nothing left to do.
const unfinished = ({spec, state, error}) => !!error || !!spec && !finished.has(state);

// Whether the library says the same about a selection as before. Not all of its answers have the empty lists.
const essence = ({generation, revision, phase, requirementsKey, missing = [], gaps = [], error, outdated = false} = {}) =>
  [generation, revision, phase, requirementsKey, missing, gaps, error, outdated];
const sameAnswer = (a, b) => isDeepStrictEqual(essence(a), essence(b));

// Name what the library still needs.
function absence(missing = []) {
  const games = missing.filter(({kind}) => kind === "installation").map(({game}) => "Factorio " + game + " is missing.");
  return [...games, missingMods(missing.filter(({kind}) => kind === "archive"))].filter(Boolean).join(" ");
}

export default async function setupController({controller, plugin, logger: output}, {
  token = process.env.FACTORIO_ASSET_CONTROLLER_TOKEN, retryMs = 30_000, listRetryMs, pollMs, service,
} = {}) {
  const {config, hooks} = controller, logger = tidy(output);
  const principal = () => config.get("controller.default_mod_pack_id");
  const changes = new Set(), publications = new Set(), failures = failureLog(logger);
  // Coverage describes the publication. The job's state describes synchronization.
  let coverage = "";
  // Sources absent from the current publication.
  let absent = [];
  let current, publication, session, followed, endpoint, timer, saving, stopped = false;
  const pack = () => controller.modPacks.get(principal());
  let local;
  // The service would take such a name for an export of another controller.
  function namedLikeExport() {
    const name = selectionName(config);
    return controllerOf(name) !== name;
  }
  // An external address wins. Otherwise use the library this plugin runs, once it answers.
  function connection() {
    if (namedLikeExport()) return {};
    const url = config.get("asset_library.service_url");
    return url ? {url, token} : local ? {...local.state, local: true} : {};
  }
  // What a connection still needs. Only the status page may name a folder of this controller.
  function setup(withFolder = false) {
    if (namedLikeExport()) return "Choose another service selection in the controller settings. A name that ends with a version and a number belongs to an export.";
    const {url, token, local: own, error, folder} = connection();
    if (own) return error ? "The Asset Library isn't running. " + error + (withFolder && folder ? " The folder is " + folder + "." : "") : "The Asset Library is starting.";
    if (url && token) return "The address or token of the Asset Library is invalid.";
    return url ? "Set FACTORIO_ASSET_CONTROLLER_TOKEN for the controller and restart it."
      : "Turn on “Run the Asset Library on this controller” in the controller settings and restart it.";
  }
  const describe = ({packId, version}) => describePack(controller.modPacks.get(packId), {gameVersion: version, modStore: controller.modStore});
  function inputKey(packId, version) {
    try { return describe({packId, version})?.inputKey; }
    catch { return undefined; }
  }
  // Clusterio knows who sent a message.
  function audit(src, text) {
    logger.audit((controller.wsServer?.controlConnections.get(src?.id)?.user.name ?? "A user") + " " + text);
  }
  const exports = exporter({controller, logger, audit, describe, supply, inputKey, changed,
    connection: () => ({client: stopped ? undefined : session, name: selectionName(config)})});
  const items = itemReaders(() => ({job: current, pack: pack(), publication: catalog(principal())}),
    // Someone looking at icons never withdraws them from the consumers. The next synchronization decides that.
    value => openSnapshot(value, () => {}), openPair);
  changes.add(items.clear);
  const clearArtwork = attachArtwork(controller, failures, () => stopped ? undefined : session, items, () => setup(),
    () => {
      unlisted = true;
      retryFiles();
    });

  // The library can't know why this controller withdrew its artwork, or what is wrong with a file here.
  function problem() {
    if (current?.error && (current.error.local || !catalog(principal()))) return current.detail;
  }

  const {changed: statusChanged, stop: stopStatus} = attachStatus(controller, failures, () => stopped ? {} : {client: session, job: current, pack: pack(), problem: problem()}, () => {
    const username = config.get("controller.factorio_username"), token = config.get("controller.factorio_token");
    return username && token ? {username, token} : undefined;
  }, {
    setup: () => setup(true), audit,
    folder: () => local && !config.get("asset_library.service_url") ? path => checkFolder(config, path) : undefined,
    async target() {
      const releases = await Promise.resolve(controller.factorioVersions?.get()).catch(() => undefined);
      const version = releases?.find(({stable}) => stable)?.version ?? current?.spec?.game;
      return version && {version};
    },
    saving: () => !!saving, inputKey,
    jobs: exports.jobs, jobOf: exports.jobOf,
    choices: instanceChoices(config, logger), listRetryMs,
  });

  // What a page lists. Only the fact that it changed is announced, and the page then asks for its own list.
  const artwork = announcer(controller, ArtworkChangedEvent, () => filesChanged());
  let listed = [], turn = 0, unlisted = false, attempt = 0;
  function itemsChanged() {
    const published = session && catalog(principal());
    const now = [published, !session ? setup() : !published && unavailable({job: current, pack: pack()}).error];
    if (now.some((value, i) => value !== listed[i])) turn++;
    listed = now;
    artwork.set({items: [turn, attempt]});
  }
  const {changed: filesChanged, retry: retryFiles, stop: stopFiles} = reader({
    watched: artwork.watched, retryMs: listRetryMs,
    // A failure here only counts as another list. A page that asks for it as well gets and logs the reason.
    read: async () => session ? session.listSources().then(sources => ({sources}), error => ({error: explain(error)})) : {error: setup()},
    use(found) {
      // The library answers again, so a list that failed is worth another try.
      if (found.sources && unlisted) {
        unlisted = false;
        attempt++;
      }
      artwork.set({items: [turn, attempt], files: [attempt, found]});
    },
    failed: ({error}) => !!error && !!session,
    broke: error => failures.failed("files", error),
  });

  // The page saves the name of an account and then its token. The new name isn't tested with the old token in between.
  // Clusterio says nothing when the token is the same, so the name alone counts after a moment.
  function saved(field) {
    clearTimeout(saving);
    saving = undefined;
    if (field === "controller.factorio_token") return changed();
    saving = setTimeout(() => {
      saving = undefined;
      changed();
    }, tokenMs);
    saving.unref();
  }

  // Something on the page could be different now.
  function changed() {
    if (stopped) return;
    itemsChanged();
    filesChanged();
    statusChanged();
  }

  function notify(listeners, value) {
    const failed = error => logger.error("Asset Library listener failed.", error);
    for (const listener of [...listeners]) {
      try { Promise.resolve(listener(value)).catch(failed); } catch (error) { failed(error); }
    }
  }

  // Take back the publication at once, and return it. Its listeners may ask for the status, so they are
  // told after the state that explains the change is in place.
  function withdraw(reason, level = "info") {
    const previous = publication;
    if (previous && reason) logger[level]("The artwork of mod pack " + previous.packId + " is withdrawn. " + reason);
    publication = undefined;
    coverage = "";
    absent = [];
    return previous;
  }

  function announce(withdrawn) {
    if (withdrawn) notify(changes, withdrawn.packId);
    changed();
  }

  // Wait before another attempt at unfinished work. Nothing announces that it would work now. That is also true for a
  // mod file or a Factorio version that somebody put into a folder: it is only found when the pack needs it again.
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => refresh(true), retryMs);
    timer.unref();
  }

  // Withdraw the publication for a synchronization or a reader alike. Replacing the job stops a pending
  // synchronization. The next one holds back partial artwork until it is over.
  function reject(error) {
    current = {...current, busy: false, held: true, state: failureState(error), detail: explain(error), error};
    schedule();
    return withdraw(describeError(error), "warn");
  }

  function catalog(id) {
    if (stopped || !publication || publication.packId !== id || id !== principal()) return;
    const pack = controller.modPacks.get(id);
    if (pack && !pack.isDeleted) return publication;
  }

  // Without artwork, `state` and `detail` say why.
  function status(packId) {
    const without = (state, detail) => ({packId, state, available: false, coverage: "", revision: "", detail});
    if (stopped) return without("unavailable", "The controller is stopping.");
    if (packId !== principal()) return without("unavailable", "Only the controller's default mod pack has artwork.");
    const published = catalog(packId);
    // Somebody can ask before this plugin has heard about a change.
    if (current?.packId !== packId || !published && finished.has(current.state)) return without("checking", "The default mod pack has just changed.");
    return {packId, state: current.state, available: !!published, coverage,
      revision: published?.revision ?? "", detail: current.detail.slice(0, 300)};
  }

  function publish(job, result) {
    if (job !== current || stopped) return;
    if (result.phase === "failed") failures.tell("pack", "The artwork of mod pack " + job.packId + " couldn't be prepared. " + result.error);
    else failures.forget("pack");
    job.state = result.phase;
    job.error = undefined;
    job.detail = result.error ? unprepared(result.error) : (absence(result.missing) || (result.gaps?.length ? result.gaps.length + " coverage gaps" : ""));
    if (!result.revision) {
      job.detail ||= "The mod pack is being prepared.";
      return announce(withdraw(job.detail));
    }
    coverage = result.phase;
    const missing = (result.missing ?? []).map(source => JSON.stringify(source));
    const restored = absent.some(source => !missing.includes(source));
    absent = missing;
    // A repair can bring artwork back under the same revision. A new publication makes consumers read it again.
    // New damage keeps the publication, so whatever is still readable stays approved.
    if (!restored && publication?.fingerprint === result.generation && publication.revision === result.revision) return;
    publication = Object.freeze({packId: job.packId, revision: result.revision, fingerprint: result.generation});
    failures.forget("inventory");
    notify(changes, job.packId);
    notify(publications, publication);
    changed();
  }

  function supply(client, {missing}, mods, live = () => !stopped) {
    return supplyMods({client, store: controller.modStore, missing, mods, live});
  }

  // Any exported pair can be looked at. Only the default pack is published to other plugins.
  async function openPair(pair) {
    const client = session, {revision} = await exports.open(pair);
    const pack = controller.modPacks.get(pair.packId) ?? {id: pair.packId};
    return {pack: {id: pack.id, name: (pack.name || "Mod pack " + pack.id) + " · Factorio " + pair.version},
      publication: {revision, fingerprint: revision, open: async () => client.openRevision(revision, {capped: true})}};
  }

  // A repair can still fail while other layers are already usable. After a refusal they wait for the end of the
  // attempt, because the library could refuse the rest of it as well.
  function offer(job, result) {
    if (!result.revision || !result.missing?.length) return;
    if (job.held) job.partial = result;
    else publish(job, result);
  }

  // An earlier change can still be on its way to the library, so its answer to the next one is a conflict. Read the
  // selection again then. Two controllers with the same selection must not go on like that forever.
  async function synchronize(job) {
    for (let attempt = 1;; attempt++) {
      try { return await reconcile(job); } catch (error) {
        if (error?.code !== "CONFLICT" || attempt === conflictAttempts || stopped || job !== current) throw error;
      }
    }
  }

  async function reconcile(job) {
    const {client, name, spec} = job;
    const live = () => !stopped && job === current;
    const before = await client.pointer(name);
    if (!live()) return;
    if (!spec) {
      job.result = before.generation ? await client.remove(name, before.generation) : before;
      return;
    }
    if (!before.iconLimits) {
      throw Object.assign(new Error("Upgrade the Asset Library service. It does not support icon size limits"),
        {code: "INCOMPATIBLE_SERVICE"});
    }
    // The library answers again, so the reason of the last failure is over. If it isn't, this attempt fails as well.
    // Whether a mod file is still missing here turns out below.
    const recovered = {error: undefined, detail: checking};
    if (!job.error?.local) Object.assign(job, recovered);
    const {game, settings, mods, packId} = spec;
    const known = publication && publication.fingerprint === before.generation && publication.revision === before.revision;
    // The service already names another selection. An outage from here on cannot retain this one.
    if (known) verify(before, job);
    else announce(withdraw("The Asset Library has another selection for this controller.", "warn"));
    const keep = known && !before.outdated;
    const wait = request => patiently(client, name, request, () => { if (!live()) throw new Error("Replaced by a newer synchronization"); });
    let result = await wait(() => keep ? client.retry(name, before.generation)
      : client.select(name, {game, settings, mods}, {packId, expected: before.generation ?? null}));
    if (!live()) return;
    verify(result, job, keep ? before : undefined);
    job.result = result;
    offer(job, result);
    // The library works on a new selection that has nothing to show before it gets these files. The old artwork
    // doesn't belong to it.
    if (publication && !result.revision && result.missing?.length) announce(withdraw(absence(result.missing)));
    const {supplied, problem} = await supply(client, result, mods, live);
    if (!live()) return;
    if (!problem && job.error) {
      Object.assign(job, recovered);
      changed();
    }
    if (supplied) {
      const {generation, revision} = result;
      result = await wait(() => client.retry(name, generation));
      if (!live()) return;
      verify(result, job, {generation, revision});
      job.result = result;
      if (problem) offer(job, result);
    }
    if (problem && result.missing?.length) throw problem;
    job.held = false;
    publish(job, result);
  }

  function failed(job, error) {
    failures.failed("synchronization", error);
    if (!error.local && !isOutage(error)) return announce(reject(error));
    // The inputs are unchanged, or refresh would have revoked them. Keep the last verified publication.
    // If only this controller lacks a good file, the rest of the selection stays usable. One file that never
    // comes back must not hide the whole pack.
    if (error.local && job.partial) publish(job, job.partial);
    if (!error.local || !publication) job.state = "waiting";
    job.detail = explain(error);
    job.error = error;
  }

  // Artwork that is finished has no attempt planned, so make one and see what is wrong. It tells an outage from a
  // refusal and keeps or withdraws the artwork accordingly.
  function doubt() {
    if (!stopped && !unfinished(current)) refresh(true);
  }

  // The library says something else than at the end of the last synchronization. This can be older than that end, so
  // read it again before anything happens.
  async function compare() {
    const job = current, {client, name} = job;
    if (stopped || !client) return;
    if (job.busy) return void (job.unsure = true);
    // After a failure the next attempt is planned already.
    if (job.error && !job.error.local) return;
    let status;
    try { status = await client.forPack(name).status(); } catch {
      if (job === current) doubt();
      return;
    }
    if (job !== current || job.busy || stopped) return;
    if (sameAnswer(status, job.result)) return;
    if (job.spec) {
      // Somebody else selected something for this controller. Taking that back at once would never end between two
      // controllers with the same selection, so it waits like any other attempt.
      try { verify(status, job, job.result); } catch (error) {
        failures.failed("synchronization", error);
        return announce(reject(error));
      }
    }
    // Its end is announced as well.
    if (status.phase !== "resolving") refresh(true);
  }

  // Everything the library announces. A new connection starts with every part, so nothing is missed in between.
  function heard({parts, selections}) {
    if (parts.includes("dashboard")) statusChanged();
    if (parts.includes("sources")) filesChanged();
    if (!parts.includes("selections") || selections) return;
    // Without names, other Factorio versions can be used now. One of them can be what the pack waits for, or replace
    // the one it was prepared with. The subscription of the selection says neither.
    if (!current.busy && current.result?.missing?.some(({kind}) => kind === "installation")) refresh(true);
    else void compare();
  }

  // Closing the session also ends everything that listens to it.
  function open(url, token) {
    const client = AssetLibrary.connectService({url, token, pollMs,
      onError(error) {
        // Icons that a list leaves out, or a mistake in this plugin. Everything else is a check of the selection that
        // failed, such as after a lost connection, and says nothing about the artwork.
        if (error?.code === "INCOMPLETE_INVENTORY" || !errorCodes.includes(error?.code)) {
          failures.tell("inventory", "Asset Library: " + describeError(error));
        } else doubt();
      },
      onRestored() {
        if (!stopped && current.error && !current.error.local) refresh(true);
      }});
    client.onChange(heard);
    followed = undefined;
    return client;
  }

  function follow(name) {
    if (followed?.name === name) return;
    followed?.leave();
    followed = {name, leave: session.forPack(name).onChange(status => {
      // The controller's own attempts are announced too. `resolving` is only their start.
      if (status.phase !== "resolving" && !sameAnswer(status, current.result)) void compare();
    })};
  }

  function connect(job, url, token) {
    try {
      job.client = session ??= open(url, token);
    } catch (error) {
      job.state = "failed";
      job.detail = setup();
      failures.tell("connection", job.detail);
    }
  }

  function refresh(force = false) {
    if (stopped) return;
    const packId = principal();
    const {url, token, local: own} = connection();
    const name = selectionName(config);
    let spec, detail = "", unpinned = false;
    try {
      spec = describePack(controller.modPacks.get(packId),
        {gameVersion: config.get("asset_library.game_version"), modStore: controller.modStore});
      if (!spec) detail = "No default mod pack is set in Clusterio.";
      if (!url || !token) detail = setup();
    } catch (error) {
      detail = oneLine(error.message);
      unpinned = error.code === "UNPINNED";
    }
    // A library this plugin runs gets another port and token at each start. Its artwork stays the same.
    const key = JSON.stringify([packId, own ? "local" : url, name, spec?.inputKey, own && !url ? "" : detail]);
    if (url === endpoint && current?.key === key && (current.busy || !force && ["ready", "resolved"].includes(current.state))) return;
    const withdrawn = current?.key === key ? undefined : withdraw(detail || "The mod pack, its settings or the library has changed.");
    clearTimeout(timer);
    // Until the library answers, the reason of the last failure still counts.
    const {held, error, detail: known} = current?.key === key ? current : {};
    const job = current = {key, packId, name, spec, unpinned, held, error, // Published artwork stays while a library this plugin runs restarts.
      state: !detail ? "checking" : publication ? "waiting" : "unavailable",
      detail: detail || (error ? known : checking)};
    if (url !== endpoint) {
      clearArtwork();
      items.reset();
      exports.clear();
      void session?.close();
      session = undefined;
      failures.forget("connection");
      endpoint = url;
    }
    if (url && token) connect(job, url, token);
    announce(withdrawn);
    if (!job.client) return;
    job.busy = true;
    follow(name);
    void synchronize(job).then(() => {
      if (job === current && !stopped) failures.worked("synchronization");
    }, error => {
      if (job === current && !stopped) failed(job, error);
    }).finally(() => {
      job.busy = false;
      if (job !== current || stopped) return;
      if (unfinished(job)) schedule();
      if (job.unsure) void compare();
      changed();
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
    const picture = image => image && Object.freeze({...image, toPNG: observe(image.toPNG), toRGBA: observe(image.toRGBA)});
    const icon = read => observe(async query => picture(await read(query)));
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
      ...(snapshot.getIconMenu && {getIconMenu: observe(snapshot.getIconMenu)}),
      ...(snapshot.getIcons && {getIcons: observe(async queries => (await snapshot.getIcons(queries)).map(picture))}),
    });
  }

  hooks.modPacksUpdated.attach(plugin.name, async packs => {
    if (packs.some(pack => pack.id === principal())) refresh();
    // Every exported pack shows whether it is still up to date.
    changed();
  });
  hooks.modsUpdated?.attach(plugin.name, async () => {
    refresh();
    changed();
  });
  hooks.controllerConfigFieldChanged.attach(plugin.name, async field => {
    // The library learns both when it starts. Its restart synchronizes by itself.
    if (local && ["asset_library.game_directory", "asset_library.service_selection"].includes(field)) {
      void local.restart();
      if (!config.get("asset_library.service_url")) return;
    }
    if (["controller.default_mod_pack_id", "asset_library.service_url", "asset_library.service_selection",
      "asset_library.game_version"].includes(field)) refresh();
    if (field === "asset_library.instance_artwork") changed();
    if (["controller.factorio_username", "controller.factorio_token"].includes(field)) saved(field);
  });
  hooks.shutdown.attach(plugin.name, async () => {
    stopped = true;
    stopStatus();
    stopFiles();
    clearArtwork();
    clearTimeout(timer);
    clearTimeout(saving);
    announce(withdraw());
    publications.clear();
    changes.clear();
    await session?.close();
    await local?.stop();
  });
  controller.handle(LibraryCommand, async ({action, packId}, src) => {
    if (packId === principal() && action === "rebuild") {
      audit(src, "asked for a rebuild of mod pack " + packId + ".");
      failures.again();
      refresh(true);
    }
    return status(packId);
  });
  if (!config.get("asset_library.service_url") && config.get("asset_library.run_library")) {
    local = localLibrary({config, logger, failures, service, onChange: () => refresh(true)});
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
    // The caller learns from its own error first. The other listeners hear about the withdrawal afterwards.
    openSnapshot: value => openSnapshot(value, error => setImmediate(announce, reject(error))),
    // Other plugins find the library by this property, whatever this plugin is called.
    get assetLibraryProvider() { return this; },
  };
}
