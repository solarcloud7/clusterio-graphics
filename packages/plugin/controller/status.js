import {hash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {Value} from "@sinclair/typebox/value";
import {announcer, defaultReadMs, reader} from "./events.js";
import {editionOf} from "./pack.js";
import {finished, pairKey} from "./exports.js";
import {explain, isUnanswered, plain} from "./failures.js";
import {missingMods as listMissing} from "./mods.js";
import {AccountCheckRequest, ClientDownloadRequest, GameFolderRequest, LibraryStatusEvent, LibraryStatusRequest, isUnread} from "../index.js";

const failure = (code, reason) => ({schema: 1, ok: false, code, reason});
const incompatible = () => failure("incompatible", "The service does not support this status format.");

function pending(job, pack) {
  return {
    selection: job.name, packId: pack.id, name: pack.name, declaredTarget: pack.factorioVersion,
    runtimeVersion: job.spec?.game ?? null, clientId: null, generation: null,
    state: job.spec ? "checking" : "failed",
    reason: job.spec ? "Waiting for the current selection."
      : job.unpinned ? "Choose which Factorio " + pack.factorioVersion + " release to use." : job.detail || "Check the pack version, startup settings and mod pins.",
    missingMods: [], revision: null, previousRevision: null, applications: [],
    coverage: {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0},
    resolution: {finishedAt: null, outcome: null, runMs: null, reused: null},
  };
}

// One answer for each Factorio version with one mod pack. Finished artwork stays usable while a newer export runs.
export function exportStates({exports = [], prepared = []}, inputKey, jobOf, isDefault, supplying = false) {
  const rows = new Map();
  for (const [key, {packId, version, preparedAt, current}] of finished(prepared, inputKey)) {
    rows.set(key, {packId, version, state: current ? "ready" : "changed", exportedAt: preparedAt, reason: null});
  }
  for (const pair of exports) {
    const {packId, version, state, reason, missingMods = []} = pair, key = pairKey(pair), row = rows.get(key);
    if (row?.state === "ready") continue;
    const base = row ?? {packId, version, exportedAt: null, reason: null};
    // Only the default pack carries on by itself after a restart.
    const running = isDefault(pair) || jobOf(pair)?.task;
    if (state === "failed") rows.set(key, {...base, state: "failed", reason});
    else if (state.startsWith("waiting")) {
      // The controller is still sending the default pack's mods.
      if (missingMods.length && supplying && isDefault(pair)) rows.set(key, {...base, state: "working"});
      else rows.set(key, {...base, state: "waiting", reason: listMissing(missingMods) || reason});
    }
    else if (["checking", "resolving"].includes(state)) {
      rows.set(key, running ? {...base, state: "working"} : {...base, state: "failed", reason: "The export was interrupted. Start it again."});
    }
  }
  return rows;
}

// Work that is still going on in the library.
export function isActive(status) {
  if (!status.ok) return false;
  const phase = status.downloads?.current?.phase;
  return !!status.downloads?.accountChecking || !!phase && !["ready", "failed"].includes(phase) || status.clients.some(client => client.verification === "checking" && !isUnread(client))
    || status.exports?.some(({state}) => state === "working")
    || ["checking", "resolving"].includes(status.selected?.state) || status.selected?.coverage.state === "checking";
}

// What a page keeps up to date. Without an answer of the library, the other parts stay as they were.
export function partsOf({ok, code, reason, clients, missingClients, exports = [], choices = [], downloads = null, selected}) {
  return ok ? {library: {ok}, clients, missingClients, exports, choices, downloads, selected} : {library: {ok, code, reason}};
}

const progressMs = 1_000;
const withoutProgress = downloads => downloads?.current ? {...downloads, current: {...downloads.current, received: 0}} : downloads;

const same = account => account && hash("sha256", JSON.stringify([account.username, account.token]));

// `folder` checks a new place for Factorio versions, if this controller decides that. `setup` says what the connection still needs. `target` names the release an account is tested with, `saving` says that the saved account is only half of a new one,
// and `inputKey` identifies a pack as it is now with one Factorio version.
export function attachStatus(controller, failures, current, account = () => undefined, {setup = () => undefined, audit = () => {}, target = async () => undefined,
  saving = () => false, inputKey = () => undefined, jobs = () => [], jobOf = () => undefined, choices = () => [],
  folder = () => undefined, retestMs = 5 * 60_000, readMs = defaultReadMs} = {}) {
  let tested, testing;
  const events = announcer(controller, LibraryStatusEvent, () => changed());
  const {changed, stop} = reader({
    read: compose, watched: events.watched,
    // Nobody keeps this up to date now, so the next page waits for a new answer.
    rest: events.forget,
    use(status) {
      const parts = partsOf(status), known = events.row("downloads");
      // Progress alone waits until the next read if a page has just heard about it.
      if (known && parts.downloads?.current && Date.now() - known.updatedAtMs < progressMs
        && isDeepStrictEqual(withoutProgress(parts.downloads), withoutProgress(known.value))) parts.downloads = known.value;
      events.set(parts);
    },
    pause: status => status && isActive(status) ? readMs.busy : readMs.idle,
    failed: error => failures.failed("status", error),
  });

  // Ask factorio.com. Remember the answer for the saved account until it changes or somebody tests it again.
  async function test(client, credentials) {
    const key = same(credentials);
    let error, refused = false;
    try {
      // Ask for a release that is surely offered. What a pack needs says nothing about the account.
      const wanted = await target();
      if (!wanted) {
        if (key === same(account())) tested = {key};
        return "Choose a Factorio version first, so the test knows what to ask for.";
      }
      const {version, edition = "expansion"} = wanted;
      const {ok, reason, refused: denied} = await client.checkAccount({version, edition, username: credentials.username, token: credentials.token});
      failures.worked("account test");
      if (!ok) [error, refused] = [reason, !!denied];
    } catch (failure) {
      failures.failed("account test", failure);
      error = failure.status === 404 ? "Upgrade the Asset Library service. It can't test an account."
        : "The Asset Library couldn't test the account.";
    }
    if (!error || key === same(account())) tested = {key, at: new Date().toISOString(), error, refused};
    return error;
  }

  // Somebody who opens the page sees whether the saved account works. An answer is kept. Without one, such as
  // while factorio.com limits requests, ask again after a few minutes.
  function testSaved(client, saved) {
    const key = same(saved);
    const unanswered = tested?.error && !tested.refused && Date.now() - Date.parse(tested.at) > retestMs;
    if (!key || saving() || tested?.key === key && !unanswered || testing === key) return;
    testing = key;
    void test(client, saved).finally(() => {
      if (testing === key) testing = undefined;
      changed();
    });
  }

  async function compose() {
    const {client, job, pack, problem} = current();
    if (!client) return failure("not_configured", setup());
    if (job?.state === "incompatible") return failure("incompatible", job.detail);
    try {
      const {requestKey, ...snapshot} = await client.dashboard();
      const now = current();
      if (now.job !== job || now.client !== client || now.pack !== pack) {
        return failure("unavailable", "The selected pack changed. Checking again.");
      }
      if (snapshot.downloads) {
        const saved = account();
        testSaved(client, saved);
        const known = tested && tested.key === same(saved) ? tested : undefined;
        Object.assign(snapshot.downloads, {account: !!saved, username: saved?.username ?? null, movable: !!folder(),
          accountTestedAt: known?.at ?? null, accountError: known?.error ?? null, accountRefused: !!known?.refused, accountChecking: !known && (!!testing || saving())});
      }
      const rows = exportStates(snapshot, inputKey, jobOf, pair => pair.packId === pack?.id && pair.version === job?.spec?.game, !!job?.busy);
      if (problem && job.spec) {
        const {packId, spec: {game: version}} = job, key = pairKey({packId, version});
        rows.set(key, {exportedAt: null, ...rows.get(key), packId, version, state: "failed", reason: problem});
      }
      for (const [key, {packId, version, task, error}] of jobs()) {
        const row = rows.get(key) ?? {packId, version, exportedAt: null, reason: null};
        if (task) rows.set(key, {...row, state: "working", reason: null});
        else if (row.state !== "ready") rows.set(key, {...row, state: "failed", reason: error});
      }
      snapshot.exports = [...rows.values()];
      snapshot.choices = choices();
      delete snapshot.prepared;
      if (!Value.Check(LibraryStatusRequest.Response.jsonSchema, snapshot) || !snapshot.ok) {
        failures.failed("status", plain("The service answered in a format this plugin doesn't know."));
        return incompatible();
      }
      failures.worked("status");
      const selected = snapshot.selected;
      if (!pack || pack.isDeleted) snapshot.selected = null;
      else if (!job.spec || requestKey !== job.spec.inputKey || selected?.packId !== pack.id ||
          selected.selection !== job.name || selected.runtimeVersion !== job.spec.game) {
        snapshot.selected = pending(job, pack);
      } else {
        selected.name = pack.name;
        selected.declaredTarget = pack.factorioVersion;
      }
      if (problem && snapshot.selected) Object.assign(snapshot.selected, {state: "failed", reason: problem});
      return snapshot;
    } catch (error) {
      failures.failed("status", error);
      if (error.status === 404) return incompatible();
      return failure(isUnanswered(error) ? "unreachable" : "unavailable", explain(error));
    }
  }

  controller.handle(LibraryStatusRequest, compose);

  controller.handle(AccountCheckRequest, async ({account: entered}, src) => {
    const {client} = current(), credentials = entered ?? account();
    if (!client) return {error: setup()};
    if (!credentials) return {error: "Enter the Factorio username and token."};
    audit(src, "tested " + (entered ? "a" : "the saved") + " Factorio account.");
    const error = await test(client, credentials);
    // An account that isn't saved yet doesn't change the status.
    if (same(credentials) === same(account())) changed();
    return error ? {error} : {};
  });

  controller.handle(GameFolderRequest, async ({path}) => {
    const check = folder(), {client} = current();
    if (!check) return {error: "This folder is set where the Asset Library runs."};
    const {phase} = (await client?.dashboard().catch(() => undefined))?.downloads?.current ?? {};
    if (phase && !["ready", "failed"].includes(phase)) return {error: "Wait until the download has finished."};
    const error = await check(path);
    return error ? {error} : {};
  });

  controller.handle(ClientDownloadRequest, async ({version, packId}, src) => {
    const {client} = current(), credentials = account();
    if (!client) return {error: setup()};
    if (!credentials) return {error: "Set the Factorio username and token in the controller's settings."};
    try {
      const edition = packId === undefined ? "expansion" : editionOf(controller.modPacks.get(packId));
      await client.downloadClient({version, edition, ...credentials});
      audit(src, "started the download of Factorio " + version + ".");
      failures.worked("download");
      changed();
      return {};
    } catch (error) {
      failures.failed("download", error);
      return {error: error.status === 400 ? error.message : "The Asset Library couldn't start the download."};
    }
  });

  return {changed, stop};
}
