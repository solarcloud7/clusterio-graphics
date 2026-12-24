import {isUnread, isVersion} from "../index.js";
import {megabytes} from "./format.js";
import {when} from "./status-view.js";

const newestFirst = (a, b) => b.localeCompare(a, "en", {numeric: true});
const busyPhases = {downloading: "Downloading", checking: "Checking the download", unpacking: "Unpacking", verifying: "Checking the installed files"};
const usable = ({verification, edition}) => verification === "verified" && edition !== "headless";

// Every version to choose from. Full clients with separate artwork folders start at 2.0.
// A release is `{version, stable}`.
export function versions(status, releases = [], also = []) {
  const installed = new Set(status.clients.filter(usable).map(({version}) => version));
  const stable = new Set(releases.filter(release => release.stable).map(({version}) => version));
  return [...new Set([...installed, ...releases.map(({version}) => version), ...also.filter(Boolean)])].filter(version => isVersion(version)
    && Number(version.split(".")[0]) >= 2).sort(newestFirst).map(value => ({value, label: value, installed: installed.has(value), stable: stable.has(value)}));
}

// What the button beside a version shows.
export function versionState(version, {clients, downloads}) {
  if (!version) return {state: "none"};
  // Files that are gone, such as after another folder was chosen, can simply be downloaded again.
  const found = clients.filter(client => client.version === version && client.verification !== "missing"), job = downloads?.current;
  if (found.some(usable)) return {state: "installed"};
  if (job?.version === version && busyPhases[job.phase]) {
    const measured = job.phase === "downloading" && job.total;
    return {state: "busy", label: busyPhases[job.phase] + (measured ? " · " + megabytes(job.received) + " of " + megabytes(job.total) : ""),
      percent: measured ? Math.floor(job.received / job.total * 100) : null};
  }
  if (found.some(isUnread)) return {state: "unread", reason: found.find(isUnread).reason};
  if (found.some(({verification}) => verification === "checking")) return {state: "busy", label: "Checking the installed files", percent: null};
  if (found.length) return {state: "failed", reason: found[0].reason ?? "These game files can't be used."};
  if (!downloads || downloads.blocked) return {state: "missing", reason: downloads?.blocked ?? "This library can't download Factorio."};
  if (!downloads.account) return {state: "missing", reason: "Add your Factorio account first."};
  if (job && busyPhases[job.phase]) return {state: "missing", reason: "Factorio " + job.version + " is downloading first."};
  return {state: "missing", download: true, reason: job?.version === version && job.phase === "failed" ? job.reason : undefined};
}

export function exportState({version, packId}, status, now = new Date()) {
  const row = status.exports?.find(item => item.version === version && item.packId === packId);
  const at = row?.exportedAt && when(row.exportedAt, now), viewable = !!at;
  const files = versionState(version, status).state;
  const ready = !!version && packId !== undefined && ["installed", "unread"].includes(files);
  switch (row?.state) {
    case "working": return {state: "working", caption: "Exporting…", viewable};
    case "ready": return {state: "ready", caption: "Exported " + at, viewable, ready};
    case "changed": return {state: "changed", caption: "Pack changed since " + at, viewable, ready};
    case "failed": return {state: "failed", caption: row.reason ?? "The export failed.", viewable, ready};
    // Without the game files the download button already says what is missing.
    case "waiting": if (ready && files === "installed" && row.reason) return {state: "failed", caption: row.reason, viewable, ready};
      // falls through
    default: return {state: "none", caption: "Not exported yet", viewable, ready};
  }
}

// The default pack can be unusable before anything is exported, such as with a conflicting mod file.
export const packProblem = ({selected}) => selected?.state === "failed" && selected.runtimeVersion === null ? selected.reason : undefined;

// Servers can name a release line, such as 2.1 or stable. Use the newest installed match, or else the newest release.
export function exact(target, options) {
  if (options.some(({value}) => value === target) || isVersion(target)) return target;
  const stable = target === "stable" ? options.filter(option => option.stable) : [];
  const match = /^\d+\.\d+$/.test(target ?? "") ? options.filter(({value}) => value.startsWith(target + ".")) : stable.length ? stable : options;
  return (match.find(({installed}) => installed) ?? match[0])?.value;
}

// The default first, then every instance. An instance follows its own server until somebody chooses otherwise here.
export function instanceRows(status, instances, options) {
  const {selected, choices = []} = status;
  const rows = [{key: "default", shared: true, name: "Default", version: selected?.runtimeVersion ?? undefined, packId: selected?.packId}];
  for (const {id, name, factorioVersion, modPackId, isDeleted, isTemplate} of instances.values()) {
    if (isDeleted || isTemplate) continue;
    const choice = choices.find(({instanceId}) => instanceId === id);
    rows.push({key: String(id), id, name, custom: !!choice, version: choice?.version ?? exact(factorioVersion, options),
      packId: choice?.packId ?? modPackId ?? selected?.packId});
  }
  const [first, ...others] = rows;
  return [first, ...others.sort((a, b) => a.name.localeCompare(b.name))];
}

export const otherExports = (status, rows) => (status.exports ?? []).filter(({version, packId, exportedAt}) =>
  exportedAt && !rows.some(row => row.version === version && row.packId === packId));

// Servers without their own pack load the default when they next start.
export const followers = instances => [...instances.values()].filter(({isDeleted, isTemplate, modPackId}) =>
  !isDeleted && !isTemplate && modPackId === undefined).map(({name}) => name).sort((a, b) => a.localeCompare(b));

export const packOptions = packs => [...packs.values()].filter(pack => !pack.isDeleted)
  .sort((a, b) => a.name.localeCompare(b.name) || newestFirst(a.factorioVersion, b.factorioVersion))
  .map(pack => {
    const twin = [...packs.values()].some(other => other.id !== pack.id && !other.isDeleted && other.name === pack.name);
    return {value: pack.id, label: pack.name + (twin ? " (" + pack.factorioVersion + ")" : "")};
  });
