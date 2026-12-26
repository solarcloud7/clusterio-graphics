import {join} from "node:path";
import {categories, resolveVerified} from "@solarcloud7/clusterio-asset-library/offline";
import {limitConcurrency, once} from "../concurrency.js";
import {count} from "../work.js";
import {accept} from "../refusal.js";
import {check, digest, identity, isDigest, readRecord, writeRecord} from "../storage/store.js";
import {views} from "./views.js";

function sourceRoots(game, mods, enabled) {
  const roots = new Map([["core", {source: game, prefix: "data/core/"}]]);
  for (const {name} of enabled) {
    if (game.builtins.includes(name)) roots.set(name, {source: game, prefix: "data/" + name + "/"});
  }
  for (const source of mods) roots.set(source.name, {source, prefix: ""});
  return roots;
}

export function definitions(store, sources, {run, timeoutMs} = {}) {
  // One resolver per service. Dumps and measurements share the same process limit.
  const schedule = limitConcurrency(1);
  const stats = {runs: 0, hits: 0, joined: 0, workspaces: 0, links: 0, privateCopies: 0};
  const materializer = views(store, stats, sources.registry);
  const pending = new Map(), recent = new Map();
  const file = revision => join(store.root, "revisions", revision + ".json");

  async function resolve(spec, {game, mods}, attempt = {}, cacheOnly = false) {
    const enabled = spec.mods.map(({name, version}) => ({name, version}));
    const settings = spec.settings ? Buffer.from(spec.settings, "base64") : undefined;
    const pins = {installation: game.id, mods: mods.map(mod => mod.id), enabled, settings: spec.settings};
    const binary = game.entries.get(game.binary), api = game.entries.get("doc-html/runtime-api.json");
    const inputs = {game: game.game, mods: enabled, executableSha256: binary.sha256, runtimeApiSha256: api.sha256,
      scriptsSha256: identity(["retained-folders-v1", game.id, pins.mods]), settingsSha256: digest(settings ?? "")};
    const inputKey = identity(inputs);
    let result = recent.get(inputKey);
    if (result) { stats.hits++; attempt.outcome = "reused"; }
    else {
      const job = cacheOnly ? "read/" + inputKey : inputKey;
      if (pending.has(job)) { stats.joined++; attempt.outcome = "joined"; }
      result = await once(pending, job, async () => {
        const defines = categories(await store.read(api), game.game);
        const names = new Set(enabled.map(mod => mod.name));
        const manifest = [...new Set([...game.builtins, ...names])].map(name => ({name, enabled: names.has(name)}));
        const request = {inputs, inputKey, cacheOnly, defines, manifest, schedule, requireFull: true, privateHome: game.external,
          measured: ms => { attempt.runMs = ms; }, prepare: async dir => {
          const paths = await materializer.prepare(game, mods, dir);
          stats.runs++;
          count("definitionRuns");
          return paths;
        }};
        const resolved = await resolveVerified({directory: join(store.root, "definitions"), request,
          settings, timeoutMs, run});
        if (resolved.cached) stats.hits++;
        attempt.outcome = resolved.cached ? "reused" : "ran";
        const {definitionIdentity, prototypes} = resolved;
        const record = {pins, definitionIdentity};
        const revision = identity(record);
        if (!cacheOnly) await writeRecord(file(revision), record);
        const roots = sourceRoots(game, mods, enabled);
        const value = {revision, roots, prototypes, defines, definitionIdentity, dumpPath: resolved.dumpPath};
        // Full data dumps can be very large. Pinned readers outside this
        // window reopen the same immutable revision from disk.
        if (recent.size >= 3) recent.delete(recent.keys().next().value);
        recent.set(inputKey, value);
        return value;
      });
    }
    check(spec.build === undefined || result.definitionIdentity.build === spec.build, "Unexpected Factorio build");
    return result;
  }

  // Already identified bytes require a valid revision. Only interpreting
  // a new prototype query requires reopening a Factorio definition dump.
  async function open(revision, scope = "definitions") {
    accept(isDigest(revision), "Invalid revision");
    for (const item of recent.values()) if (item.revision === revision) return item;
    const record = await readRecord(file(revision), revision);
    accept(record, "Unknown revision", 404);
    if (scope === "prepared") return {revision};
    const {installation, mods: ids, enabled, settings} = record.pins;
    const game = await sources.load(installation);
    const mods = await Promise.all(ids.map(id => sources.load(id)));
    if (scope === "originals") return {revision, roots: sourceRoots(game, mods, enabled)};
    const result = await resolve({mods: enabled, settings}, {game, mods}, {}, scope === "cached");
    check(result.revision === revision, "Resolved definitions changed under a pinned revision");
    return result;
  }

  // Explicit local diagnostics use the already resolved inputs. This never
  // crosses the HTTP boundary, which exposes no executable or storage paths.
  async function withInputs(revision, use) {
    return useInputs(await open(revision), use);
  }

  function withMeasurementInputs(pack, use) {
    // The caller has already opened the revision. Never wait for a dump inside
    // the slot, and verify the installation only after earlier jobs finish.
    return schedule(() => useInputs(pack, use));
  }

  async function useInputs(pack, use) {
    const record = await readRecord(file(pack.revision), pack.revision);
    const game = pack.roots.get("core").source;
    check(game.platform === process.platform && game.arch === process.arch, "No compatible diagnostic worker");
    const install = await materializer.view(game);
    const roots = Object.create(null), mods = [];
    for (const [name, {source, prefix}] of pack.roots) {
      if (source === game) roots[name] = join(install, prefix);
      else {
        roots[name] = await materializer.view(source);
        mods.push(source);
      }
    }
    const {definitionIdentity, prototypes, defines, dumpPath} = pack;
    return use({directory: store.root, game: game.game, executable: join(install, game.binary),
      mods: definitionIdentity.mods, builtins: game.builtins, roots, settings: record.pins.settings && Buffer.from(record.pins.settings, "base64"),
      definitions: {definitionIdentity, prototypes, defines, dumpPath}, attachMods: dir => materializer.attach(mods, dir)});
  }

  return {resolve, open, stats, withInputs, withMeasurementInputs};
}
