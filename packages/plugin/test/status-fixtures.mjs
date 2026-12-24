const at = "2026-12-22T19:44:14.440Z";
const selection = "clusterio.default";
const component = name => ({name, version: name === "core" ? "0.0.0" : "2.1.25"});
const client = {
  id: "local-1", version: "2.1.25", manifest: "a".repeat(64), build: 88022, edition: "full",
  platform: "linux", arch: "x64", verification: "verified", verifiedAt: at, reason: null,
  bundled: ["core", "base", "quality", "elevated-rails", "recycler", "space-age"].map(component),
  selections: [selection],
};
const untested = {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0};
const coverage = {...untested, checked: 2, state: "complete"};
const resolution = {finishedAt: at, outcome: "ran", runMs: 3500, reused: false};
const issued = {selection, packId: 12, name: "Space Age 2.1", declaredTarget: "2.1", runtimeVersion: client.version,
  clientId: client.id, generation: "gen-12", state: "checking", reason: null, missingMods: [],
  revision: null, previousRevision: null, coverage: untested, applications: [],
  resolution: {finishedAt: null, outcome: null, runMs: null, reused: null}};
const resolved = {...issued, state: "resolved", revision: "b".repeat(64), resolution};
const ready = {...resolved, state: "ready", coverage, applications: [{name: "atlas", coverage}]};
const missingMods = [{name: "maraxsis", version: "1.42.1"}];
const missing = {version: client.version, build: "unknown", manifest: null,
  selections: [selection], reason: "Factorio 2.1.25 is unavailable.", edition: "expansion"};
const fetching = {version: client.version, edition: "expansion", phase: "downloading", received: 1_250_000_000,
  total: 2_500_000_000, reason: null};
const partial = {...coverage, state: "incomplete", requiredGaps: 1};
const snapshot = (selected, clients = [client], missingClients = []) =>
  ({schema: 1, ok: true, observedAt: at, clients, missingClients, selected});

export const statusFixtures = {
  empty: snapshot(null, []),
  checking: snapshot(issued, [{...client, verification: "checking", build: "unknown", edition: "unknown", verifiedAt: null}]),
  verified: snapshot(null, [{...client, build: "unknown", edition: "unknown", selections: []}]),
  headless: snapshot(null, [{...client, verification: "rejected", manifest: null, edition: "unknown",
    build: "unknown", verifiedAt: null, reason: "Missing base graphics. Use the full client.", selections: []}]),
  waiting: snapshot({...issued, state: "waiting_for_client", reason: missing.reason, clientId: null,
    previousRevision: "c".repeat(64), missingMods}, [], [missing]),
  downloading: {...snapshot({...issued, state: "waiting_for_client", reason: missing.reason}, [], [missing]),
    downloads: {blocked: null, account: true, current: fetching}},
  mods: snapshot({...issued, state: "waiting_for_mods", missingMods, reason: "Waiting for maraxsis 1.42.1."}),
  resolving: snapshot({...issued, state: "resolving"}),
  resolved: snapshot(resolved),
  ready: snapshot(ready),
  incomplete: snapshot({...ready, state: "incomplete", reason: "Required artwork is missing.",
    coverage: {...partial, checked: 3}, applications: [...ready.applications, {name: "relay", coverage: partial}]}),
  failed: snapshot({...issued, state: "failed", reason: "Factorio rejected startup settings.",
    resolution: {...resolution, outcome: "failed", reused: null}}),
  reused: snapshot({...ready, resolution: {...resolution, outcome: "reused", runMs: null, reused: true}}),
  joined: snapshot({...ready, resolution: {...resolution, outcome: "joined", runMs: null}}),
  unreachable: {schema: 1, ok: false, code: "unreachable", reason: "The controller could not reach the Asset Library."},
};
