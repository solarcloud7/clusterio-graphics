import {isDeepStrictEqual} from "node:util";
import {limits} from "@solarcloud7/clusterio-asset-library/offline";
import {accept, passing} from "../refusal.js";
import {identity} from "../storage/store.js";
import {forEachLimit, limitConcurrency} from "../concurrency.js";
import {original} from "../processing/images.js";
import {iconMenu} from "./menu.js";
import {railway} from "./sprites.js";
import {expand, members, planAsset, sourceFile, validName, validateBatch, validateQuery} from "./selection.js";

function publicLayer({entry, path, ...properties}, image) {
  return {...properties, source: {path, sha256: entry.sha256, ...entry.png}, image};
}

function unavailable({role, order, path, entry}, reason) {
  return {role, order, path, sha256: entry.sha256, reason};
}

export function assets(store, engine) {
  const failures = {layers: new Map(), image: new Map(), digest: new Map()};
  // Bound simultaneous image work across all connected clients.
  const execute = limitConcurrency(4);
  // Identify an output by what was planned. A size limit that changes nothing keeps the same output.
  const output = (pack, {kind, path, type, category, name, state}, plan) => identity([pack.revision, kind, path,
    plan.type ?? type, plan.type ? undefined : category, name,
    state?.columns1 ? [state.direction, ...railway.map(([part]) => state.columns1[part])] : state, plan.size]);

  async function verify(plan, checked) {
    const valid = [];
    for (const layer of plan.layers) {
      const {entry} = layer;
      // A busy system says nothing about the artwork, so the caller has to ask again.
      if (!checked.has(entry.sha256)) checked.set(entry.sha256, store.valid(entry).catch(error => {
        if (passing(error)) throw error;
        return false;
      }));
      if (await checked.get(entry.sha256)) valid.push(layer);
      else plan.gaps.push(unavailable(layer, "Missing or damaged original"));
    }
    plan.layers = valid;
    return plan;
  }

  async function prepare(layer) {
    try { return publicLayer(layer, await engine.prepare(layer)); }
    catch { return undefined; }
  }

  async function resolve(pack, query, plan, frames) {
    const {kind, gaps} = plan;
    const id = output(pack, query, plan);
    if (kind === "original") {
      const source = plan.layers[0];
      return {kind, revision: pack.revision, gaps, layers: [],
        image: source && original(source.entry, source.path)};
    }
    const layers = [];
    let failed = false;
    for (const layer of plan.layers) {
      const prepared = frames.has(layer) ? frames.get(layer) : await prepare(layer);
      if (prepared) layers.push(prepared);
      else {
        failed = true;
        gaps.push(unavailable(layer, "Layer preparation failed"));
      }
    }
    if (failed) failures.layers.set(id, gaps);
    else if (!gaps.length) failures.layers.delete(id);
    const result = {...plan, revision: pack.revision, layers};
    if (kind === "icon" && !gaps.length && !query.layersOnly) {
      try {
        result.image = await engine.flatten(plan.size, layers);
        failures.image.delete(id);
      } catch {
        gaps.push({role: "icon", reason: "Icon preparation failed"});
        failures.image.set(id, gaps);
      }
    }
    if (result.image && query.digest === true) {
      try {
        result.digest = await engine.visualDigest(result.image);
        failures.digest.delete(id);
      } catch {
        gaps.push({role: "digest", reason: "Visual digest failed"});
        failures.digest.set(id, gaps);
      }
    }
    return result;
  }

  async function batch(pack, queries) {
    validateBatch(queries);
    const checked = new Map(), jobs = new Map();
    const ordered = queries.map(query => {
      validateQuery(query);
      const id = identity(query);
      if (!jobs.has(id)) jobs.set(id, {query});
      return jobs.get(id);
    });
    await forEachLimit(jobs, 4, async job => {
      job.plan = await verify(planAsset(pack, job.query), checked);
    });

    // Schedule distinct regions of one source together. The outer worker
    // limit bounds live sheets across clients. Keep one-off work close to
    // its composite and reproduce both request and layer order below.
    const layers = [...jobs.values()].flatMap(({plan}) => plan.kind === "original" ? [] : plan.layers);
    const groups = Map.groupBy(layers, layer => layer.entry.sha256);
    const frames = new Map();
    await forEachLimit(groups, 4, async group => {
      const [first] = group;
      if (group.every(layer => isDeepStrictEqual(layer.region, first.region))) return;
      await execute(() => engine.withSheet(first.entry.sha256, async () => {
        for (const layer of group) frames.set(layer, await prepare(layer));
      }));
    });
    await forEachLimit(jobs, 4, async job => {
      job.result = await execute(() => resolve(pack, job.query, job.plan, frames));
    });
    return ordered.map(job => job.result);
  }

  // Resolve concrete prototypes, including ambiguous names and menu artwork. Keep the normal
  // batch pipeline so other consumers reuse the same caps, visual digests and stored operations.
  async function prepareIcons(pack, current) {
    const queries = [];
    const families = [...Object.keys(limits).map(category => ({category})), {type: "item-group"}];
    for (const family of families) {
      for (const {type, name} of members(pack, {kind: "icon", ...family})) {
        if (!validName(type) || !validName(name)) continue;
        queries.push({kind: "icon", type, name, capped: true, digest: true});
        if (queries.length === 256) {
          if (!current()) return;
          await batch(pack, queries);
          queries.length = 0;
        }
      }
    }
    if (queries.length && current()) await batch(pack, queries);
  }

  async function image(pack, sha, path) {
    if (!path) return engine.readPrepared(sha);
    validateQuery({kind: "original", path});
    const entry = sourceFile(pack, path);
    accept(entry.sha256 === sha, "Original identity mismatch");
    return store.read(entry);
  }

  async function list(pack, category, {capped} = {}) {
    const query = {kind: "icon", category, capped};
    validateQuery(query, true);
    const checked = new Map();
    const rows = [...members(pack, query)];
    const output = [];
    await forEachLimit([...rows.entries()], 8, async ([index, match]) => {
      const {type, name} = match;
      const plan = await verify(planAsset(pack, query, match), checked);
      output[index] = {category, type, name, gaps: plan.gaps,
        inputs: identity(plan.layers.map(({entry, region, side, left, top, tint}) =>
          [entry.sha256, region, side, left, top, tint]))};
    });
    return output;
  }

  async function coverage(pack, applications) {
    const checked = new Map(), planned = new Map(), seen = new Map(), gaps = [];
    const summaries = [];
    function summarize(count, issues) {
      const requiredGaps = issues.filter(g => g.required).length;
      return {state: requiredGaps ? "incomplete" : count ? "complete" : "untested",
        checked: count, requiredGaps, optionalGaps: issues.length - requiredGaps};
    }
    for (const [application, declarations] of Object.entries(applications)) {
      if (!declarations.required.length && !declarations.optional.length) continue;
      const local = new Set(), start = gaps.length;
      for (const level of ["required", "optional"]) {
        const required = level === "required";
        for (const family of declarations[level]) {
          try {
            for (const {query, reason} of expand(pack, family)) {
              const request = identity(query);
              if (reason) {
                planned.set(request, request);
                seen.set(request, [{reason}]);
              } else if (!planned.has(request)) {
                const plan = await verify(planAsset(pack, query), checked);
                const id = output(pack, query, plan);
                planned.set(request, id);
                seen.set(id, plan.gaps.length ? plan.gaps
                  : failures.layers.get(id) ?? failures.image.get(id) ?? failures.digest.get(id) ?? []);
              }
              const id = planned.get(request);
              if (local.has(id)) continue;
              local.add(id);
              const missing = seen.get(id);
              if (missing.length) {
                gaps.push({application, required, query, missing});
              }
            }
          } catch (error) {
            if (passing(error)) throw error;
            gaps.push({application, required, query: family, missing: [{reason: error.message}]});
          }
        }
      }
      summaries.push({name: application, coverage: summarize(local.size, gaps.slice(start))});
    }
    const coverage = summarize(seen.size, gaps);
    return {ready: coverage.state === "complete", gaps, checked: seen.size, coverage, applications: summaries};
  }

  function menu(pack, categories, {capped} = {}) {
    const checked = new Map();
    return iconMenu(pack, categories, async match => {
      const query = {kind: "icon", type: match.type, name: match.name, capped};
      const plan = await verify(planAsset(pack, query, match), checked);
      const id = output(pack, query, plan);
      return !plan.gaps.length && !failures.layers.has(id) && !failures.image.has(id)
        && (match.type === "item-group" || !failures.digest.has(id));
    });
  }

  return {batch, list, image, coverage, menu, prepareIcons};
}
