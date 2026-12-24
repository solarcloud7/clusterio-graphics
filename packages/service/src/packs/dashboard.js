import {exact} from "../acquisition/paths.js";
import {digest, identity} from "../storage/store.js";

// An exported selection is named after its controller, version and pack. Every other name is a controller's default.
// Only the last two parts are read, because a controller's own name can contain the separator as well. So each
// name belongs to exactly one controller.
export const exportName = (controller, {version, packId}) => [controller, version, packId].join(":");
export function controllerOf(name) {
  const [, controller, version] = /^(.+):([^:]+):\d+$/.exec(name) ?? [];
  return exact(version) ? controller : name;
}
export const inScope = (scope, name) => controllerOf(name) === scope;
// The selection of a controller that names none, here and in its credential.
export const controllerDefault = "clusterio.default";

const empty = {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0};
export function resolution({outcome, runMs} = {}) {
  return {outcome: outcome ?? null, finishedAt: outcome ? new Date().toISOString() : null,
    runMs: runMs ?? null, reused: !outcome || outcome === "failed" ? null : outcome === "reused"};
}

export function requestKey({game, mods, settings}) {
  return identity({game, mods, settingsSha256: digest(Buffer.from(settings ?? "", "base64"))});
}

// Read only recorded observations. No status(), coverage(), file checks or
// definition lookups are allowed on the dashboard request path.
export function dashboard(state, registry, applicationsFor, scope, downloads) {
  const clients = structuredClone(registry.list());
  const missing = new Map();
  const exports = [], main = scope ?? controllerDefault;
  let selected = null, key = null;
  for (const [selection, value] of Object.entries(state.selections)) {
    if (scope && !inScope(scope, selection)) continue;
    const {spec, observation, revision, installation, generation} = value;
    const manifest = installation ?? spec.installation;
    const candidates = clients.filter(c => c.version === spec.game && c.verification === "verified"
      && (!manifest || c.manifest === manifest) && (!spec.build || c.build === "unknown" || c.build === spec.build));
    const client = new Set(candidates.map(c => c.manifest)).size === 1 ? candidates[0] : undefined;
    let reason = null;
    if (client) client.selections.push(selection);
    else {
      const build = spec.build ?? "unknown";
      const id = identity([spec.game, build, manifest]);
      reason = candidates.length ? "Multiple matching clients. Pin an installation." :
        "Missing verified Factorio " + spec.game + (spec.build ? " build " + build : "") + ".";
      if (!missing.has(id)) missing.set(id, {version: spec.game, build, manifest: manifest ?? null, selections: [], reason, edition: "alpha"});
      if (spec.mods.some(mod => mod.name !== "base" && !mod.sha1)) missing.get(id).edition = "expansion";
      missing.get(id).selections.push(selection);
    }
    if (!inScope(main, selection) || value.packId === undefined) continue;
    const declarations = applicationsFor(selection);
    const saved = observation?.requirementsKey === identity(declarations) ? observation : undefined;
    const pending = Object.entries(declarations).filter(([, d]) => d.required.length || d.optional.length)
      .map(([name]) => ({name, coverage: {...empty, state: "checking"}}));
    const missingMods = (saved?.missing ?? value.missing ?? []).filter(m => m.kind === "archive")
      .map(({name, version}) => ({name, version}));
    let phase = saved?.phase ?? "checking";
    if (!client) phase = "waiting_for_client";
    else if (missingMods.length) {
      phase = "waiting_for_mods";
      reason = "Waiting for " + missingMods.length + " mod archive(s).";
    } else if (value.phase === "failed") {
      phase = "failed";
      reason = client.reason ?? "Pack resolution failed. Check the client, mod pins and startup settings.";
    } else if (value.phase === "resolving") phase = "resolving";
    else if (phase === "incomplete") reason = "Required artwork is missing.";
    else if (phase === "resolved") reason = "Definitions resolved. No application artwork has been checked.";
    exports.push({packId: value.packId, version: spec.game, state: phase, reason, missingMods});
    if (selection !== main) continue;
    key = requestKey(spec);
    selected = {selection, packId: value.packId, name: selection, declaredTarget: spec.game,
      runtimeVersion: spec.game, clientId: client?.id ?? null, generation,
      state: phase, reason, missingMods, revision: revision ?? null, previousRevision: value.previousRevision ?? null,
      coverage: saved?.coverage ?? {...empty, state: pending.length ? "checking" : "untested"},
      applications: saved?.applications ?? pending, resolution: value.resolution ?? resolution()};
  }
  return {schema: 1, ok: true, requestKey: key, observedAt: new Date().toISOString(),
    exports, prepared: Object.values(state.prepared).filter(row => inScope(main, row.selection))
      .map(({packId, version, requestKey, preparedAt, revision}) => ({packId, version, requestKey, preparedAt, revision})),
    downloads, clients, missingClients: [...missing.values()], selected: structuredClone(selected)};
}
