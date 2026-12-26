import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {once} from "../concurrency.js";
import {Refusal, accept, answer, describe, passing} from "../refusal.js";
import {identity, readRecord, writeRecord} from "../storage/store.js";
import {validateQuery} from "../assets/selection.js";
import {inventory, parseSpec} from "./spec.js";
import {dashboard, requestKey, resolution} from "./dashboard.js";

export function label(value) {
  accept(typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value),
    "Invalid selection or application name");
  return value;
}

function requirements(value) {
  accept(value && typeof value === "object" && !Array.isArray(value), "Invalid application requirements");
  const result = {};
  for (const field of ["required", "optional"]) {
    const queries = value[field] ?? [];
    accept(Array.isArray(queries) && queries.length <= 4096, "Invalid application requirements");
    for (const query of queries) validateQuery(query, true);
    result[field] = structuredClone(queries);
  }
  if (value.selections !== undefined) {
    accept(Array.isArray(value.selections) && value.selections.length > 0, "Invalid selection list");
    result.selections = value.selections.map(label);
  }
  return result;
}

// What `status` and `pointer` tell of a selection. The rest is only on the dashboard.
const visible = ({observation, resolution, previousRevision, ...rest} = {}) => rest;

// Serialize just the durable pointer updates. Resolution and reading are
// independent. A slow completion may publish its revision, never a newer pointer.
export async function selections(store, sources, definitions, assets, downloads,
  {log = console.error, announce = () => {}, listening = () => false, prepareIcons = false} = {}) {
  const file = join(store.root, "assignments.json");
  let state = {selections: {}, applications: {}, prepared: {}, ...await readRecord(file)};
  let tail = Promise.resolve();
  const jobs = new Map();
  // When a selection was last confirmed. This isn't announced, or the regular retry of one application would make
  // every other one read again.
  const confirmations = new Map();
  // What the last status of a selection said, and which ones somebody follows.
  const answers = new Map(), followed = new Set();
  const get = name => Object.hasOwn(state.selections, name) && state.selections[name];

  function update(kind, name, change) {
    label(name);
    const task = tail.then(async () => {
      const current = Object.hasOwn(state[kind], name) ? state[kind][name] : undefined;
      const value = change(current);
      // Repeating what is known, such as each retry of a selection that waits for a mod, is no change.
      if (isDeepStrictEqual(value, current)) return current;
      const next = {...state, [kind]: {...state[kind], [name]: value}};
      if (value === undefined) delete next[kind][name];
      await writeRecord(file, next);
      state = next;
      announce("dashboard");
      if (kind === "selections" && !isDeepStrictEqual(visible(value), visible(current))) changed(name);
      return value;
    });
    tail = task.catch(() => {});
    return task;
  }

  // Artwork belongs to one Factorio version with one mod pack. Remember the latest result of each pair.
  function remember(selection, {packId, spec}, revision) {
    if (packId === undefined || !revision) return undefined;
    const row = {selection, packId, version: spec.game, requestKey: requestKey(spec), revision};
    return update("prepared", identity([selection, packId, spec.game]), old => old?.requestKey === row.requestKey && old.revision === revision
      ? old : {...row, preparedAt: new Date().toISOString()});
  }

  function applicationsFor(name) {
    return Object.fromEntries(Object.entries(state.applications)
      .filter(([, app]) => !app.selections || app.selections.includes(name)));
  }

  // Its client was replaced by another build. Selecting it again prepares it with that one.
  const outdated = ({spec, installation}) => !spec.installation && !!installation && sources.registry.replaced(installation, spec.game);

  function pointer(name) {
    const selected = get(label(name));
    if (!selected) return {name, phase: "unselected", iconLimits: true};
    const {generation, packId, revision, phase, missing, error, fingerprint, definitionIdentity} = selected;
    const lastConfirmedAt = confirmations.get(name) ?? selected.selectedAt;
    return structuredClone({name, generation, packId, revision, phase, missing, error, fingerprint, definitionIdentity,
      iconLimits: true, lastConfirmedAt, requirementsKey: identity(applicationsFor(name)), ...(outdated(selected) && {outdated: true})});
  }

  // Files and pictures change without a record of it, so a status can say something new. Whoever asks first finds out
  // for everybody.
  async function status(name) {
    let answer;
    try {
      const {lastConfirmedAt, ...value} = answer = await report(name);
      compare(name, identity(value));
      return answer;
    } catch (error) {
      compare(name, describe(error));
      throw error;
    }
  }

  function compare(name, answer) {
    if (!get(name)?.revision) return;
    const known = answers.get(name);
    answers.set(name, answer);
    if (known !== undefined && known !== answer) announce("selections", name);
  }

  // Everybody reads it again now, so its next status is nothing new.
  function changed(name) {
    answers.delete(name);
    announce("selections", name);
  }

  function follow(name) {
    if (get(name)) followed.add(name);
    return status(name);
  }

  // Only what somebody asked for since the first listener came. A check of every exported selection would load the
  // definitions of each one again.
  async function look() {
    for (const name of [...followed]) {
      if (!listening()) return followed.clear();
      if (get(name)?.revision) await status(name).catch(() => { /* It is announced, and whoever reads it gets and logs the error. */ });
      else if (!get(name)) followed.delete(name);
    }
  }

  async function report(name) {
    for (;;) {
      const snapshot = state;
      const value = pointer(name);
      if (!value.revision) return {...value, ready: false, gaps: []};
      await sources.registry.recover(get(name)?.installation);
      const applications = applicationsFor(name);
      const needsDefinitions = Object.values(applications).some(app =>
        app.required.some(q => q.kind !== "original") || app.optional.some(q => q.kind !== "original"));
      // Nobody asked for this revision by name. A lost record is damage here, not an unknown request.
      const pack = await definitions.open(value.revision, needsDefinitions ? "definitions" : "originals")
        .catch(error => { throw error.status === 404 ? new Error("The saved result of a selection is missing") : error; });
      const report = await assets.coverage(pack, applications);
      if (snapshot !== state) continue;
      const game = pack.roots.get("core").source;
      const mods = [...pack.roots.values()].filter(root => root.source !== game).map(root => root.source);
      const missing = sources.repairs(get(name).spec, game, mods);
      const phase = report.ready ? "ready" : report.coverage.state === "untested" ? "resolved" : "incomplete";
      const observation = {phase, requirementsKey: value.requirementsKey, coverage: report.coverage,
        applications: report.applications, missing};
      if (identity(get(name).observation ?? null) !== identity(observation)) {
        await update("selections", name, current =>
          current === snapshot.selections[name] && identity(applicationsFor(name)) === value.requirementsKey
            ? {...current, observation: structuredClone(observation)} : current);
        if (get(name)?.generation !== value.generation || identity(applicationsFor(name)) !== value.requirementsKey) continue;
      }
      return {...value, ...report, missing: missing.length ? missing : undefined, phase};
    }
  }

  // Status restarts on a change. Never answer one assignment's request with another.
  async function confirmed(name, generation) {
    const result = await status(name);
    if (result.generation !== generation) throw new Refusal("Selection changed", 409);
    return result;
  }

  async function resolve(name, selected) {
    const {generation, spec} = selected;
    return once(jobs, generation, async () => {
      function publish(fields) {
        return update("selections", name, current =>
          current?.generation === generation ? {...current, ...fields} : current);
      }
      let retained;
      const attempt = {};
      try {
        await sources.registry.look(spec.game);
        retained = await inventory(sources, spec);
        if (retained.missing.length) {
          await publish({phase: "acquiring", missing: retained.missing, error: undefined});
        } else {
          const current = await publish({phase: "resolving", missing: undefined, error: undefined,
            installation: retained.game.id, resolution: undefined});
          if (current?.generation === generation) {
            const result = await definitions.resolve(spec, retained, attempt);
            sources.registry.confirm(retained.game.id, result.definitionIdentity);
            const currentSelection = () => get(name)?.generation === generation;
            if (prepareIcons) await assets.prepareIcons(result, currentSelection);
            if (!currentSelection()) return confirmed(name, generation);
            const published = await publish({phase: "available", revision: result.revision, resolution: resolution(attempt),
              definitionIdentity: {...result.definitionIdentity, mods: spec.mods}});
            if (published?.generation === generation) await remember(name, selected, result.revision);
          }
        }
      } catch (error) {
        // Filesystem errors can contain private absolute paths.
        const missing = retained && sources.repairs(spec, retained.game, retained.mods);
        if (missing?.length) await publish({phase: "acquiring", missing});
        else await publish({phase: "failed", resolution: resolution({...attempt, outcome: "failed"}), error: passing(error) ? answer(error).message
          : error.code ? "Source or workspace unavailable" : error.message});
      }
      return confirmed(name, generation);
    });
  }

  async function select(name, input, {packId, expected} = {}) {
    const spec = parseSpec(input);
    accept(packId === undefined || Number.isSafeInteger(packId), "Invalid controller pack ID");
    const fingerprint = identity([spec, packId]);
    const selected = await update("selections", name, current => {
      if (expected !== undefined && (current?.generation ?? null) !== expected) {
        throw new Refusal("Selection changed", 409);
      }
      if (current?.fingerprint === fingerprint && !outdated(current)) return current;
      return {generation: randomUUID(), packId, fingerprint, spec, phase: "resolving",
        previousRevision: current?.revision ?? current?.previousRevision,
        selectedAt: new Date().toISOString()};
    });
    if (get(name) === selected) confirmations.set(name, new Date().toISOString());
    if (selected.revision) {
      await remember(name, selected, selected.revision);
      await update("selections", name, current => current === selected ?
        {...current, resolution: resolution({outcome: "reused"})} : current);
      return confirmed(name, selected.generation);
    }
    return resolve(name, selected);
  }

  async function retry(name, generation) {
    const current = get(label(name));
    accept(current, "Unknown selection", 404);
    if (current.generation !== generation) throw new Refusal("Selection changed", 409);
    confirmations.set(name, new Date().toISOString());
    if (current.revision) return confirmed(name, generation);
    return resolve(name, current);
  }

  async function remove(name, expected) {
    await update("selections", name, current => {
      if (expected !== undefined && current?.generation !== expected) {
        throw new Refusal("Selection changed", 409);
      }
      return undefined;
    });
    confirmations.delete(name);
    return pointer(name);
  }

  async function declare(name, value) {
    const result = value === null ? undefined : requirements(value);
    const keys = Object.keys(state.selections);
    const prior = new Map(keys.map(key => [key, identity(applicationsFor(key))]));
    await update("applications", name, () => result);
    for (const key of keys) {
      if (prior.get(key) === identity(applicationsFor(key))) continue;
      changed(key);
      if (!get(key)?.revision) continue;
      // The declaration is saved. One selection that can't be read doesn't stop the others.
      await status(key).catch(error => log("The artwork of selection " + key + " couldn't be checked. " + describe(error)));
    }
    return {application: name, installed: !!result};
  }

  function snapshot(scope) {
    return dashboard(state, sources.registry, applicationsFor, scope, downloads.status());
  }
  for (const selected of Object.values(state.selections)) {
    if (selected.installation && selected.definitionIdentity) sources.registry.confirm(selected.installation, selected.definitionIdentity);
  }
  return {select, retry, remove, pointer, declare, status: follow, look, dashboard: snapshot, list: () => Object.keys(state.selections).sort()};
}
