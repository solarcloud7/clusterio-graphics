import {readFile, statfs} from "node:fs/promises";

const plain = text => text.replace(/\\(\d{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));

// Tell whether a folder outlives its container, from Linux's own list of mounts.
export function describeMount(mountinfo, directory) {
  let best;
  for (const line of mountinfo.split("\n")) {
    const [left, right] = line.split(" - ");
    if (!right) continue;
    const [, , , root, point] = left.split(" ").map(plain);
    const inside = point === "/" || directory === point || directory.startsWith(point + "/");
    if (inside && (!best || point.length >= best.point.length)) best = {root, point, type: right.split(" ")[0]};
  }
  if (!best) return {kind: "folder", name: null};
  if (best.point === "/" && best.type === "overlay") return {kind: "container", name: null};
  const volume = /\/volumes\/([^/]+)\/_data(?:\/|$)/.exec(best.root)?.[1];
  if (!volume) return {kind: "folder", name: null};
  // Docker names a volume nobody named with 64 digits, and removes it with its container.
  return /^[a-f0-9]{64}$/.test(volume) ? {kind: "unnamed", name: null} : {kind: "volume", name: volume};
}

export async function storageOf(directory) {
  const mounts = process.platform === "linux" ? await readFile("/proc/self/mountinfo", "utf8").catch(() => "") : "";
  const space = await statfs(directory).catch(() => undefined);
  return {path: directory, ...describeMount(mounts, directory), freeBytes: space ? space.bavail * space.bsize : null};
}
