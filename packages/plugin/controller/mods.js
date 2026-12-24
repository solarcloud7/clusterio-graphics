import {open} from "node:fs/promises";
import {join} from "node:path";
import {isOutage} from "./failures.js";

const label = ({name, version}) => name + " " + version;
// One sentence for one file or for several.
const about = (mods, one, many) => !mods.length ? "" : mods.length === 1 ? one(label(mods[0]))
  : many + " " + mods.map(label).join(", ") + ".";

// What can be wrong with a mod file, and how people read it.
const flaws = Object.freeze({
  missing: mods => about(mods, mod => "The mod file " + mod + " is missing.", "These mod files are missing:"),
  unreadable: mods => about(mods, mod => "The controller can't read the mod file " + mod + ".", "The controller can't read these mod files:"),
  damaged: mods => about(mods, mod => "The mod file " + mod + " is damaged.", "These mod files are damaged:"),
});
export const missingMods = flaws.missing;

// Explain every mod file that couldn't be sent. `message` is for the log and adds each cause. `reason` is for people.
function unavailable(files) {
  const reason = Object.entries(flaws).map(([flaw, explain]) => explain(files.filter(file => file.flaw === flaw)))
    .filter(Boolean).join(" ");
  const causes = files.filter(({cause}) => cause).map(file => label(file) + ": " + file.cause + ".");
  // Only the files of this controller are bad. That says nothing about the published artwork, as long as the pack is the same.
  return Object.assign(new Error(["Mod files unavailable.", reason, ...causes].join(" ")), {reason, local: true});
}

// Reading a little shows whether the content can be read. Some systems open even a folder.
async function openArchive(store, pin) {
  if (!pin || !store?.getMod(pin.name, pin.version, pin.sha1)) return {flaw: "missing"};
  let file;
  try {
    file = await open(join(store.modsDirectory, pin.name + "_" + pin.version + ".zip"));
    await file.read(Buffer.alloc(1), 0, 1, 0);
    return {file};
  } catch (error) {
    await file?.close();
    return error.code === "ENOENT" ? {flaw: "missing"} : {flaw: "unreadable", cause: error.code ?? error.message};
  }
}

// Send every mod file a selection still misses and the controller has. `supplied` says whether there were any,
// and `problem` explains the others.
export async function supplyMods({client, store, missing = [], mods, live}) {
  const failed = [];
  let supplied = false;
  for (const {kind, name, version, sha1} of missing) {
    if (kind !== "archive") continue;
    // Only open a pin from the controller's own selection. A response
    // from a remote service can never supply a local filesystem path.
    const pin = mods.find(mod => mod.sha1 && mod.sha1 === sha1 && mod.name === name && mod.version === version);
    // Open the file before the request. A missing archive is then never mistaken for a service failure.
    const {file, ...problem} = await openArchive(store, pin);
    if (!live()) {
      await file?.close();
      return {};
    }
    if (!file) {
      failed.push({name, version, ...problem});
      continue;
    }
    const stream = file.createReadStream();
    let broken;
    // A lost connection can leave the stream unread.
    stream.on("error", error => { broken = error; });
    try {
      await client.upload(pin, stream);
      supplied = true;
    } catch (error) {
      // A disk that fails while the file is sent looks like a failed request. Neither says anything about the next file.
      if (broken?.syscall === "read" && !isOutage(error)) failed.push({name, version, flaw: "unreadable", cause: broken.code});
      else if (error.status === 400) failed.push({name, version, flaw: "damaged", cause: error.message});
      else throw error;
    } finally { stream.destroy(); }
    if (!live()) return {};
  }
  return {supplied, problem: failed.length ? unavailable(failed) : undefined};
}
