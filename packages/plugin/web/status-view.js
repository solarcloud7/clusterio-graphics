import {plural} from "./format.js";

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
    case "resolving": return ["pending", "Working out the pack"];
    case "resolved": return coverage.state === "checking" ? ["pending", "Worked out · checking app artwork"]
      : ["untested", "Worked out · app artwork not checked"];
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
  if (pack.reason) lines.push(pack.reason);
  if (pack.missingMods.length) lines.push("Missing: " + pack.missingMods.map(({name, version}) => name + " " + version).join(", "));
  if (pack.previousRevision && !pack.revision) lines.push("An earlier result is still saved, but it isn't this pack's current result.");
  return {name: pack.name, state, label, lines, work: work(pack.resolution, now),
    versions: "Made for Factorio " + pack.declaredTarget + " · "
      + (pack.runtimeVersion ? "uses exactly " + pack.runtimeVersion : "no exact version chosen yet")};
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

function clientViews({clients, missingClients, selected}) {
  const usedBy = selections => selections.map(name => name === selected?.selection ? selected.name : name).join(", ");
  const detail = ({edition, platform, arch, build}) => [edition === "unknown" ? "edition unknown" : edition, platform + " " + arch,
    "build " + build].join(" · ");
  return [...clients.map(client => {
    const [state, label] = clientLabel(client);
    return {key: client.id, version: client.version, state, label, detail: detail(client), reason: client.reason,
      includes: client.bundled.filter(({name}) => name !== "core" && name !== "base").map(({name}) => builtins[name] ?? name).join(", "),
      usedBy: usedBy(client.selections)};
  }), ...missingClients.map((client, i) => ({key: "missing-" + i, version: client.version, state: "failed", label: "Missing",
    detail: client.build === "unknown" ? "" : "build " + client.build, reason: client.reason, includes: "",
    usedBy: usedBy(client.selections), missing: true}))];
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
  return status.clients.some(({verification}) => verification === "checking")
    || ["checking", "resolving"].includes(status.selected?.state) || status.selected?.coverage.state === "checking";
}
