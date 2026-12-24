import {megabytes, plural} from "./format.js";

// Turn one status reply into what the page may claim. Only a confirmed fact
// passes. Anything unknown, unchecked or contradictory stays untested.
const problems = {
  not_configured: ["untested", "The Asset Library isn't set up yet"],
  unreachable: ["failed", "The Asset Library service can't be reached"],
  incompatible: ["failed", "The Asset Library versions don't match"],
  unavailable: ["failed", "The service couldn't report its status"],
};
const builtins = {"space-age": "Space Age", quality: "Quality", "elevated-rails": "Elevated Rails", recycler: "Recycler"};

function duration(ms) {
  if (ms < 1000) return ms + " ms";
  if (ms < 60_000) return (ms / 1000).toFixed(1) + " s";
  return Math.floor(ms / 60_000) + " min " + Math.floor(ms % 60_000 / 1000) + " s";
}

function when(iso, now) {
  const date = new Date(iso), today = date.toDateString() === now.toDateString();
  const time = date.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
  return today ? "today at " + time : date.toLocaleDateString([], {dateStyle: "medium"}) + " at " + time;
}

const complete = ({state, checked, requiredGaps}) => state === "complete" && checked > 0 && requiredGaps === 0;

function packLabel({state, coverage, missingMods}) {
  switch (state) {
    case "checking": return ["pending", "Checking"];
    case "waiting_for_client": return ["untested", "Waiting for a Factorio client"];
    case "waiting_for_mods": return ["untested", "Waiting for " + plural(missingMods.length, "mod")];
    case "resolving": return ["pending", "Preparing the pack"];
    case "resolved": return coverage.state === "checking" ? ["pending", "Prepared · checking app artwork"]
      : ["untested", "Prepared · no app has checked its artwork yet"];
    case "ready": return complete(coverage) ? ["passed", "Ready"] : ["untested", "Reported ready, but app artwork isn't confirmed"];
    case "incomplete": return ["failed", "Incomplete · " + plural(coverage.requiredGaps, "required image") + " missing"];
    case "failed": return ["failed", "Failed"];
    default: return ["untested", "Unknown state: " + state];
  }
}

function work({finishedAt, outcome, runMs, reused}, now) {
  const measured = runMs !== null;
  const finished = finishedAt ? " Finished " + when(finishedAt, now) + "." : "";
  switch (outcome) {
    case null: return "No finished attempt yet.";
    case "ran": return (measured ? "Factorio ran for " + duration(runMs) + "." : "Factorio ran. Its run time wasn't reported.") + finished;
    case "reused": return (measured || reused !== true ? "Reported as reused, but the service's reports disagree."
      : "Reused the saved result. Factorio didn't run.") + finished;
    case "joined": return "Shared a Factorio run that was already in progress." + finished;
    case "failed": return (measured ? "The last attempt failed after Factorio ran for " + duration(runMs) + "."
      : "The last attempt failed. No Factorio run time was reported.") + finished;
    default: return "Unknown outcome: " + outcome + "." + finished;
  }
}

function packView(pack, now) {
  const [state, label] = packLabel(pack);
  const lines = [];
  // The label or the game files below already say this.
  if (pack.reason && !["resolved", "waiting_for_client"].includes(pack.state)) lines.push(pack.reason);
  if (pack.missingMods.length) lines.push("Missing: " + pack.missingMods.map(({name, version}) => name + " " + version).join(", "));
  if (pack.previousRevision && !pack.revision) lines.push("An earlier result is still saved, but it isn't this pack's current result.");
  const {declaredTarget: target, runtimeVersion: version} = pack;
  return {id: pack.packId, name: pack.name, state, label, lines, work: work(pack.resolution, now),
    versions: !version ? "Made for Factorio " + target : version === target ? "Factorio " + version + ", set by the pack"
      : "Factorio " + version + ", chosen for this " + target + " pack"};
}

function clientLabel({verification, edition, version, build}) {
  switch (verification) {
    case "checking": return ["pending", "Checking files"];
    case "missing": return ["failed", "Files missing"];
    case "rejected": return ["failed", "Not accepted"];
    case "changed": return ["failed", "Files changed since they were verified"];
    case "verified":
      if (edition === "headless") return ["failed", "Headless, so it has no artwork"];
      return ["full", "steam"].includes(edition) && version !== "unknown" && build !== "unknown" ? ["passed", "Verified"]
        : ["untested", "Files verified · details not confirmed"];
    default: return ["untested", "Unknown state: " + verification];
  }
}

// What the page can do about a missing client. An older service reports nothing here.
function downloadView({version}, downloads) {
  if (!downloads) return {step: "manual"};
  const {blocked, account, current} = downloads;
  const job = current?.version === version && current;
  switch (job?.phase) {
    case "downloading": return {step: "busy", label: "Downloading · " + megabytes(job.received)
      + (job.total ? " of " + megabytes(job.total) : ""), percent: job.total ? Math.floor(job.received / job.total * 100) : null};
    case "checking": return {step: "busy", label: "Checking the download"};
    case "unpacking": return {step: "busy", label: "Unpacking"};
    case "verifying": return {step: "busy", label: "Checking the installed files"};
  }
  if (blocked) return {step: "manual", reason: blocked};
  if (!account) return {step: "account"};
  if (current && !["ready", "failed"].includes(current.phase)) return {step: "manual", reason: "Factorio " + current.version + " is downloading first."};
  return job?.phase === "failed" ? {step: "failed", reason: job.reason} : {step: "offer"};
}

function clientViews({clients, missingClients, selected, downloads}) {
  const usedBy = selections => selections.map(name => name === selected?.selection ? selected.name : name).join(", ");
  const detail = ({edition, platform, arch, build}) => [edition === "unknown" ? "edition unknown" : edition, platform + " " + arch,
    "build " + build].join(" · ");
  const missing = missingClients.map(client => ({client, download: downloadView(client, downloads)}));
  // A client that is still being installed already has a row showing its download.
  const installing = new Set(missing.filter(({download}) => download.step === "busy").map(({client}) => client.version));
  return [...clients.filter(client => client.verification === "verified" || !installing.has(client.version)).map(client => {
    const [state, label] = clientLabel(client);
    return {key: client.id, version: client.version, state, label, detail: detail(client), reason: client.reason, location: client.location,
      includes: client.bundled.filter(({name}) => name !== "core" && name !== "base").map(({name}) => builtins[name] ?? name).join(", "),
      usedBy: usedBy(client.selections)};
  }), ...missing.map(({client, download}, i) => {
    const busy = download.step === "busy";
    return {key: "missing-" + i, version: client.version, state: busy ? "pending" : "failed", label: busy ? download.label : "Missing",
      detail: client.build === "unknown" ? "" : "build " + client.build, reason: busy ? null : client.reason, includes: "",
      usedBy: usedBy(client.selections), missing: true, download};
  })];
}

function appView({name, coverage}) {
  const {state, checked, requiredGaps, optionalGaps} = coverage;
  if (state === "checking") return {name, state: "pending", label: "Checking"};
  if (state === "untested" || (!checked && !requiredGaps)) return {name, state: "untested", label: "Not checked"};
  const gaps = [requiredGaps && requiredGaps + " required", optionalGaps && optionalGaps + " optional"].filter(Boolean);
  const passed = complete(coverage);
  return {name, state: passed ? "passed" : requiredGaps ? "failed" : "untested",
    label: plural(checked, "image") + " checked, " + (gaps.length ? gaps.join(" and ") + " missing" : "none missing")};
}

export function statusView(status, now = new Date()) {
  const code = status.schema !== 1 ? "incompatible" : status.ok ? undefined : status.code;
  if (code) {
    const [state, title] = problems[code] ?? ["failed", "The service reported an unknown problem"];
    return {problem: {state, title, reason: status.reason}};
  }
  return {observed: when(status.observedAt, now), clients: clientViews(status),
    pack: status.selected && packView(status.selected, now), apps: status.selected?.applications?.map(appView)};
}

export function isActive(status) {
  if (status?.schema !== 1 || !status.ok) return false;
  const phase = status.downloads?.current?.phase;
  return !!phase && !["ready", "failed"].includes(phase) || status.clients.some(({verification}) => verification === "checking")
    || ["checking", "resolving"].includes(status.selected?.state) || status.selected?.coverage.state === "checking";
}
