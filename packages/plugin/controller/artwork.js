import {randomUUID} from "node:crypto";
import {ArtworkRequest} from "../index.js";
import {pairKey} from "./exports.js";
import {explain, isTimeout, isUnanswered} from "./failures.js";
import {busy} from "./items.js";

// Bound each control message. Retain a verified response only while it is
// crossing the link. Subsequent chunks never cause another service read.
const chunk = 384 * 1024;
const maxBytes = 128 * 1024 ** 2, maxTransfers = 128;

// `unlisted` hears that a page couldn't get its list, so it can be told when to try again.
export function attachArtwork(controller, failures, current, items, setup, unlisted = () => {}) {
  const transfers = new Map();
  // Pictures that are still being read count as well, or many requests at once would pass both limits.
  let pending = 0, reading = 0;

  function discard(key) {
    const state = transfers.get(key);
    if (!state) return;
    clearTimeout(state.timer);
    transfers.delete(key);
  }

  function send(key, state) {
    const {bytes, offset} = state;
    const end = Math.min(bytes.length, offset + chunk);
    const part = bytes.toString("base64", offset, end);
    discard(key);
    if (end === bytes.length) return {offset, part};
    state.offset = end;
    state.timer = setTimeout(() => discard(key), 30_000);
    state.timer.unref();
    transfers.set(key, state);
    return {offset, part, transfer: key};
  }

  const replaced = () => ({state: "changed", error: "The Asset Library connection changed."});

  controller.handle(ArtworkRequest, async (request, src) => {
    const client = current();
    if (!client) return {state: "unconfigured", error: setup()};
    const {action, id, file, pair, transfer, offset, items: wanted} = request;
    const listing = action === "items" || action === "pictures", area = listing ? "items" : "files";
    // One damaged picture must not count as repaired because another one works.
    const operation = JSON.stringify([action, id, file?.sha256, pair && pairKey(pair), wanted]);
    const answered = () => failures.worked(area, operation);
    try {
      let result;
      if (action === "next") {
        const state = transfers.get(transfer);
        if (!state || state.owner !== src.id || state.offset !== offset) return {error: "Transfer expired. Fetch again."};
        return send(transfer, state);
      }
      if (action === "sources") result = {sources: await client.listSources()};
      else if (listing) {
        result = await items.handle(request, src, answered);
        if (action === "items" && result === busy) unlisted();
      }
      else if (action === "list") result = await client.listArtwork(id, request);
      else {
        let occupied = pending;
        for (const state of transfers.values()) occupied += state.bytes.length;
        if (occupied + file.size > maxBytes || transfers.size + reading >= maxTransfers) {
          return {error: "Artwork transfers are busy. Try again shortly."};
        }
        pending += file.size;
        reading++;
        let original;
        try { original = await client.getSourceOriginal(id, file); }
        finally {
          pending -= file.size;
          reading--;
        }
        if (client !== current()) return replaced();
        result = send(randomUUID(), {owner: src.id, offset: 0, bytes: original.bytes});
        if (original.work) result.work = original.work;
      }
      if (client !== current()) return replaced();
      if (!listing) answered();
      return result;
    } catch (error) {
      if (client !== current()) return replaced();
      if (error.exportFailed) return {error: error.message};
      // The client package refuses such a picture before it asks the library.
      if (error?.code === "INVALID_ARGUMENT") return {error: "This picture is too large or too damaged to be shown."};
      failures.failed(area, error, operation);
      if (action === "items" || action === "sources") unlisted();
      if (error.status === 401 || error.status === 403) return {error: "Service denied access to retained artwork."};
      if (isTimeout(error)) return {error: "The Asset Library timed out. Try again shortly."};
      if (isUnanswered(error)) {
        return {error: "The controller could not reach the Asset Library. Check the service and its configured URL."};
      }
      if (listing) return {error: "The library couldn't read this pack's items. Try again shortly."};
      // The service checked these requests and explains what is wrong with them.
      return {error: [400, 404].includes(error.status) ? error.message.slice(0, 300) : explain(error)};
    }
  });
  return () => {
    for (const key of transfers.keys()) discard(key);
  };
}
