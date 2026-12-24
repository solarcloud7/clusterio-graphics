// Decide what the pack and version pickers offer, and which game servers a change reaches.
const isPartial = version => /^\d+\.\d+$/.test(version);
const line = version => /^\d+\.\d+(?=\.|$)/.exec(version ?? "")?.[0];
const newestFirst = (a, b) => b.localeCompare(a, "en", {numeric: true});

export function packOptions(packs) {
  return [...packs.values()].filter(pack => !pack.isDeleted).sort((a, b) => a.name.localeCompare(b.name) || newestFirst(a.factorioVersion, b.factorioVersion))
    .map(pack => ({value: pack.id, label: pack.name + " · Factorio " + pack.factorioVersion}));
}

// A pack made for an exact release has no choice. One made for 2.1 can use any 2.1 release.
export function versionOptions(pack, clients, releases) {
  if (!pack) return [];
  if (!isPartial(pack.factorioVersion)) return [{value: pack.factorioVersion, label: pack.factorioVersion}];
  const installed = new Set(clients.filter(({verification, edition}) => verification === "verified" && edition !== "headless")
    .map(({version}) => version));
  return [...new Set([...installed, ...releases])].filter(version => version.startsWith(pack.factorioVersion + "."))
    .sort(newestFirst).map(version => ({value: version, installed: installed.has(version),
      label: version + (installed.has(version) ? " · installed" : "")}));
}

// Keep the current release when it still fits. Otherwise avoid a download when one is installed.
export function suggestVersion(options, current) {
  return (options.find(({value}) => value === current) ?? options.find(({installed}) => installed) ?? options[0])?.value;
}

export function versionChoice(pack, version) {
  return pack && isPartial(pack.factorioVersion) ? version : undefined;
}

const present = instances => [...instances.values()].filter(({isDeleted, isTemplate}) => !isDeleted && !isTemplate)
  .sort((a, b) => a.name.localeCompare(b.name));

// Servers without their own pack load the default when they next start.
export function affectedServers(instances, pack) {
  return present(instances).filter(({modPackId}) => modPackId === undefined).map(({id, name, status, factorioVersion}) => {
    const runs = line(factorioVersion), needs = line(pack?.factorioVersion);
    return {id, name, running: status === "running", mismatch: runs && needs && runs !== needs ? factorioVersion : undefined};
  });
}

export function serverRows(instances, packs, defaultId) {
  const servers = present(instances), running = servers.filter(({status}) => status === "running");
  // Clusterio reports a server as unknown while its host is disconnected. The game may still be running.
  const unknown = servers.filter(({status}) => status === "unknown").length;
  return {unknown, others: servers.length - running.length - unknown, running: running.map(({id, name, factorioVersion, modPackId}) => {
    const packId = modPackId ?? defaultId;
    return {id, name, version: factorioVersion ?? "unknown", packId, pack: packs.get(packId)?.name ?? "Unknown mod pack",
      isDefault: modPackId === undefined, covered: packId === defaultId};
  })};
}
