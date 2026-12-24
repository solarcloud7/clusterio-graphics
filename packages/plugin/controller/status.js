import {hash} from "node:crypto";
import {Value} from "@sinclair/typebox/value";
import {editionOf} from "./pack.js";
import {pairKey} from "./exports.js";
import {AccountCheckRequest, ClientDownloadRequest, GameFolderRequest, LibraryStatusRequest} from "../index.js";

const failure = (code, reason) => ({schema: 1, ok: false, code, reason});
const incompatible = () => failure("incompatible", "The service does not support this status format.");

function pending(job, pack) {
  return {
    selection: job.name, packId: pack.id, name: pack.name, declaredTarget: pack.factorioVersion,
    runtimeVersion: job.spec?.game ?? null, clientId: null, generation: null,
    state: job.spec ? "checking" : "failed",
    reason: job.spec ? "Waiting for the current selection."
      : job.unpinned ? "Choose which Factorio " + pack.factorioVersion + " release to use." : "Check the pack version, startup settings and mod pins.",
    missingMods: [], revision: null, previousRevision: null, applications: [],
    coverage: {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0},
    resolution: {finishedAt: null, outcome: null, runMs: null, reused: null},
  };
}

// One answer for each Factorio version with one mod pack. Finished artwork stays usable while a newer export runs.
export function exportStates({exports = [], prepared = []}, inputKey, jobOf, isDefault) {
  const rows = new Map();
  for (const {packId, version, requestKey, preparedAt} of prepared) {
    const key = pairKey({packId, version}), current = requestKey === inputKey(packId, version);
    const known = rows.get(key), knownCurrent = known?.state === "ready";
    // The default and an instance can both have made this pair. Prefer the one that is up to date, then the newer one.
    if (known && (knownCurrent !== current ? knownCurrent : known.exportedAt > preparedAt)) continue;
    rows.set(key, {packId, version, state: current ? "ready" : "changed", exportedAt: preparedAt, reason: null});
  }
  for (const pair of exports) {
    const {packId, version, state, reason} = pair, key = pairKey(pair), row = rows.get(key);
    if (row?.state === "ready") continue;
    const base = row ?? {packId, version, exportedAt: null, reason: null};
    // Only the default pack carries on by itself after a restart.
    const running = isDefault(pair) || jobOf(pair)?.task;
    if (state === "failed") rows.set(key, {...base, state: "failed", reason});
    else if (state.startsWith("waiting")) rows.set(key, {...base, state: "waiting", reason});
    else if (["checking", "resolving"].includes(state)) {
      rows.set(key, running ? {...base, state: "working"} : {...base, state: "failed", reason: "The export was interrupted. Start it again."});
    }
  }
  return rows;
}

const same = account => account && hash("sha256", JSON.stringify([account.username, account.token]));

// `folder` checks a new place for Factorio versions, if this controller decides that. `setup` says what the connection still needs. `target` names the release an account is tested with,
// and `inputKey` identifies a pack as it is now with one Factorio version.
export function attachStatus(controller, current, account = () => undefined, {setup = () => undefined, target = async () => undefined,
  inputKey = () => undefined, jobs = () => [], jobOf = () => undefined, choices = () => [],
  folder = () => undefined, retestMs = 5 * 60_000} = {}) {
  let tested, testing;

  // Ask factorio.com. Remember the answer for the saved account until it changes or somebody tests it again.
  async function test(client, credentials) {
    const key = same(credentials);
    let error, refused = false;
    try {
      const {missingClients = []} = await client.dashboard();
      const wanted = missingClients[0] ?? await target();
      if (!wanted) {
        if (key === same(account())) tested = {key};
        return "Choose a Factorio version first, so the test knows what to ask for.";
      }
      const {version, edition = "expansion"} = wanted;
      const {ok, reason, refused: denied} = await client.checkAccount({version, edition, username: credentials.username, token: credentials.token});
      if (!ok) [error, refused] = [reason, !!denied];
    } catch (failure) {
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
    if (!key || tested?.key === key && !unanswered || testing === key) return;
    testing = key;
    void test(client, saved).finally(() => { if (testing === key) testing = undefined; });
  }
  controller.handle(LibraryStatusRequest, async () => {
    const {client, job, pack} = current();
    if (!client) return failure("not_configured", setup() ?? "Configure the Asset Library connection on the controller.");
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
          accountTestedAt: known?.at ?? null, accountError: known?.error ?? null, accountRefused: !!known?.refused, accountChecking: !known && !!testing});
      }
      const rows = exportStates(snapshot, inputKey, jobOf, pair => pair.packId === pack?.id && pair.version === job?.spec?.game);
      for (const [key, {packId, version, task, error}] of jobs()) {
        const row = rows.get(key) ?? {packId, version, exportedAt: null, reason: null};
        if (task) rows.set(key, {...row, state: "working", reason: null});
        else if (row.state !== "ready") rows.set(key, {...row, state: "failed", reason: error});
      }
      snapshot.exports = [...rows.values()];
      snapshot.choices = choices();
      delete snapshot.prepared;
      if (!Value.Check(LibraryStatusRequest.Response.jsonSchema, snapshot) || !snapshot.ok) return incompatible();
      const selected = snapshot.selected;
      if (!pack || pack.isDeleted) snapshot.selected = null;
      else if (!job.spec || requestKey !== job.spec.inputKey || selected?.packId !== pack.id ||
          selected.selection !== job.name || selected.runtimeVersion !== job.spec.game) {
        snapshot.selected = pending(job, pack);
      } else {
        selected.name = pack.name;
        selected.declaredTarget = pack.factorioVersion;
      }
      return snapshot;
    } catch (error) {
      if (error.status === 404) return incompatible();
      if (error instanceof TypeError && error.cause || error.name === "TimeoutError") {
        return failure("unreachable", "The controller could not reach the Asset Library.");
      }
      return failure("unavailable", "Could not retrieve Asset Library status.");
    }
  });

  controller.handle(AccountCheckRequest, async ({account: entered}) => {
    const {client} = current(), credentials = entered ?? account();
    if (!client) return {error: "Connect the Asset Library first."};
    if (!credentials) return {error: "Enter the Factorio username and token."};
    const error = await test(client, credentials);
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

  controller.handle(ClientDownloadRequest, async ({version, packId}) => {
    const {client} = current(), credentials = account();
    if (!client) return {error: "Configure the Asset Library connection on the controller."};
    if (!credentials) return {error: "Set the Factorio username and token in the controller's settings."};
    try {
      const {missingClients} = await client.dashboard();
      const needed = missingClients.find(item => item.version === version);
      const edition = needed?.edition ?? (packId === undefined ? "expansion" : editionOf(controller.modPacks.get(packId)));
      await client.downloadClient({version, edition, ...credentials});
      return {};
    } catch (error) {
      return {error: error.status === 400 ? error.message : "The Asset Library couldn't start the download."};
    }
  });
}
