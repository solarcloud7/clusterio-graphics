import {exportName} from "@solarcloud7/factorio-asset-service/packs";
import {ExportRequest, isUnread} from "../index.js";
import {describeError, explain, oneLine, plain, unprepared} from "./failures.js";
import {missingMods} from "./mods.js";
import {patiently} from "./patience.js";

export const pairKey = ({packId, version}) => version + "/" + packId;

// The finished artwork of each version and pack. The default and an instance can both have made a pair.
// Prefer the one that is up to date, then the newer one.
export function finished(prepared = [], inputKey) {
  const rows = new Map();
  for (const row of prepared) {
    const key = pairKey(row), current = row.requestKey === inputKey(row.packId, row.version), known = rows.get(key);
    if (known && (known.current !== current ? known.current : known.preparedAt > row.preparedAt)) continue;
    rows.set(key, {...row, current});
  }
  return rows;
}

// Prepare one Factorio version with one mod pack. Every pair has its own selection in the library, so an export
// never disturbs the default pack or another pair. The library reuses whatever it already has.
export function exporter({controller, logger, audit, connection, describe, supply, inputKey, changed = () => {}}) {
  const jobs = new Map();

  async function run(pair) {
    const {client} = connection(), name = exportName(connection().name, pair), spec = describe(pair);
    if (!client) throw plain("The Asset Library isn't running.");
    if (!spec) throw plain("This mod pack no longer exists.");
    const {game, mods, settings, packId} = spec;
    const wait = request => patiently(client, name, request, () => {
      if (connection().client !== client) throw plain("The Asset Library was restarted. Start the export again.");
    });
    const found = (await client.dashboard()).clients.filter(({version}) => version === game);
    const needed = mods.filter(mod => !mod.sha1), installed = found.filter(({verification}) => verification === "verified");
    if (installed.length && !installed.some(({bundled}) => needed.every(({name}) => bundled.some(mod => mod.name === name)))) {
      throw plain("The installed Factorio " + game + " doesn't include Space Age, which this mod pack needs. "
        + "Delete its folder, restart the controller and download it again.");
    }
    const before = await client.pointer(name);
    let result = await wait(() => client.select(name, {game, mods, settings}, {packId, expected: before.generation ?? null}));
    const {supplied, problem} = await supply(client, result, mods);
    if (supplied) {
      const {generation} = result;
      result = await wait(() => client.retry(name, generation));
    }
    const {revision, missing = [], error} = result;
    if (missing.some(({kind}) => kind === "installation")) {
      throw plain(found.find(isUnread)?.reason ?? "Download Factorio " + game + " first.");
    }
    if (problem && missing.length) throw problem;
    if (error) throw Object.assign(plain(error), {reason: unprepared(error)});
    if (!revision) throw plain(missingMods(missing) || "The export didn't finish.");
    return result;
  }

  function start(pair) {
    const key = pairKey(pair), running = jobs.get(key);
    if (running?.task) return running.task;
    const job = {...pair, error: undefined};
    jobs.set(key, job);
    job.task = run(pair).then(result => {
      if (jobs.get(key) === job) jobs.delete(key);
      changed();
      return result;
    }, error => {
      job.task = undefined;
      job.error = explain(error);
      changed();
      logger.warn("Asset Library export failed. Mod pack " + pair.packId + " with Factorio " + pair.version + ". " + describeError(error));
      throw error;
    });
    changed();
    return job.task;
  }

  controller.handle(ExportRequest, async (pair, src) => {
    if (!connection().client) return {error: "The Asset Library isn't running."};
    try {
      if (!describe(pair)) return {error: "This mod pack no longer exists."};
    } catch (error) { return {error: oneLine(error.message)}; }
    audit(src, "started an export of mod pack " + pair.packId + " with Factorio " + pair.version + ".");
    // The status reports the rest.
    start(pair).catch(() => {});
    return {};
  });

  return {
    jobs: () => [...jobs], jobOf: pair => jobs.get(pairKey(pair)),
    // Find finished artwork for a pair. Looking never starts an export, because it needs less permission.
    // The latest result stays readable while the pair is exported again, and after its pack was deleted.
    async open(pair) {
      const {prepared} = await connection().client.dashboard(), row = finished(prepared, inputKey).get(pairKey(pair));
      if (row) return row;
      const {error, task} = jobs.get(pairKey(pair)) ?? {};
      throw Object.assign(new Error(task ? "This export is still running." : error ?? "This hasn't been exported yet."), {exportFailed: true});
    },
    clear() { jobs.clear(); },
  };
}
