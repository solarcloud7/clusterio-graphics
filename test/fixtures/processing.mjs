import assert from "node:assert/strict";
import {channel} from "node:diagnostics_channel";

export function pixelWork({processing}) {
  const {decodes, crops, resizes, tints, composites, encodes, visualDigests} = processing;
  return {decodes, crops, resizes, tints, composites, encodes, visualDigests};
}

// Keep per-digest history only in the acceptance process. A prepared-cache
// read, a decode of an original and a decode of a prepared PNG cost different work.
export function observeDecodes() {
  const decoded = {originals: new Set(), prepared: new Set()};
  const repeated = {originals: 0, prepared: 0};
  const events = channel("factorio-asset-library.decode");
  function observe({sha256, original}) {
    const kind = original ? "originals" : "prepared";
    if (decoded[kind].has(sha256)) repeated[kind]++;
    decoded[kind].add(sha256);
  }
  events.subscribe(observe);
  return {
    report({processing}) {
      const distinct = {originals: decoded.originals.size, prepared: decoded.prepared.size};
      assert.equal(processing.decodes, distinct.originals + distinct.prepared + repeated.originals + repeated.prepared);
      return {distinct, repeated: {...repeated}};
    },
    close() { events.unsubscribe(observe); },
  };
}
