import {ExportRequest} from "../index.js";

export const pairKey = ({packId, version}) => version + "/" + packId;

// Prepare one Factorio version with one mod pack. Every pair has its own selection in the library, so an export
// never disturbs the default pack or another pair. The library reuses whatever it already has.
export function exporter({controller, logger, connection, describe, supply}) {
  const jobs = new Map();
  const nameOf = pair => connection().name + ":" + pair.version + ":" + pair.packId;

  async function run(pair) {
    const {client} = connection(), name = nameOf(pair), spec = describe(pair);
    if (!client) throw new Error("The Asset Library isn't running.");
    if (!spec) throw new Error("This mod pack no longer exists.");
    const {game, mods, settings, packId} = spec;
    const before = await client.pointer(name);
    let result = await client.select(name, {game, mods, settings}, {packId, expected: before.generation ?? null});
    if (await supply(client, result, mods)) result = await client.retry(name, result.generation);
    if (!result.revision) {
      const [missing] = result.missing ?? [];
      throw new Error(result.error ?? (missing?.kind === "installation" ? "Download Factorio " + game + " first."
        : missing ? "The mod file " + missing.name + " " + missing.version + " is missing." : "The export didn't finish."));
    }
    return result;
  }

  function start(pair) {
    const key = pairKey(pair), running = jobs.get(key);
    if (running?.task) return running.task;
    const job = {...pair, error: undefined};
    jobs.set(key, job);
    job.task = run(pair).then(result => {
      if (jobs.get(key) === job) jobs.delete(key);
      return result;
    }, error => {
      job.task = undefined;
      job.error = error.message.slice(0, 300);
      logger.warn("Asset Library export failed. " + error.message);
      throw error;
    });
    return job.task;
  }

  controller.handle(ExportRequest, async pair => {
    if (!connection().client) return {error: "The Asset Library isn't running."};
    try {
      if (!describe(pair)) return {error: "This mod pack no longer exists."};
    } catch (error) { return {error: error.message}; }
    // The status reports the rest.
    start(pair).catch(() => {});
    return {};
  });

  return {
    nameOf, jobs: () => [...jobs], jobOf: pair => jobs.get(pairKey(pair)),
    // Find what to show for a pair. An export made as the default pack is only registered under its own name.
    async open(pair) {
      const saved = await connection().client.pointer(nameOf(pair));
      if (saved.revision) return saved;
      // Looking never repeats a failed export. Only the Export button does.
      const {error} = jobs.get(pairKey(pair)) ?? {};
      if (error) throw Object.assign(new Error(error), {exportFailed: true});
      return start(pair);
    },
    clear() { jobs.clear(); },
  };
}
