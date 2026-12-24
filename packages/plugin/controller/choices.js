import {Value} from "@sinclair/typebox/value";
import {instanceChoice} from "../index.js";
import {quote} from "./failures.js";

// The artwork chosen for each instance. Saving is strict, but one entry that was damaged later must not hide the others.
export function instanceChoices(config, logger) {
  let told = new Set();
  return () => {
    const bad = new Set(), rows = [];
    for (const [id, entry] of Object.entries(config.get("asset_library.instance_artwork") ?? {})) {
      const row = {instanceId: Number(id), packId: entry?.packId, version: entry?.version};
      if (Value.Check(instanceChoice, row)) rows.push(row);
      else bad.add(quote(row.instanceId || id) + " " + quote(entry));
    }
    for (const entry of bad) {
      if (!told.has(entry)) {
        logger.warn("The setting asset_library.instance_artwork has an entry that can't be read, so it is ignored: "
          + entry + ". Choose the artwork of this instance again on the Asset Library page.");
      }
    }
    told = bad;
    return rows;
  };
}
