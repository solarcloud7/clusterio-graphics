import {randomUUID} from "node:crypto";
import {ArtworkRequest} from "../index.js";

// Bound each control message. Retain a verified response only while it is
// crossing the link. Subsequent chunks never cause another service read.
const chunk = 384 * 1024;
const maxBytes = 128 * 1024 ** 2, maxTransfers = 128;

export function attachArtwork(controller, current, items) {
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
    if (!client) return {state: "unconfigured", error: "Configure the Asset Library URL and controller token."};
    const {action, id, file, transfer, offset} = request;
    const listing = action === "items" || action === "pictures";
    try {
      let result;
      if (action === "next") {
        const state = transfers.get(transfer);
        if (!state || state.owner !== src.id || state.offset !== offset) return {error: "Transfer expired. Fetch again."};
        return send(transfer, state);
      }
      if (action === "sources") result = {sources: await client.listSources()};
      else if (listing) result = await items.handle(request, src);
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
      return client === current() ? result : replaced();
    } catch (error) {
      if (client !== current()) return replaced();
      if (error.status === 401 || error.status === 403) return {error: "Service denied access to retained artwork."};
      if (error.name === "TimeoutError") return {error: "The Asset Library timed out. Try again shortly."};
      if (error instanceof TypeError && error.cause) {
        return {error: "The controller could not reach the Asset Library. Check the service and its configured URL."};
      }
      if (error.exportFailed) return {error: error.message};
      if (listing) return {error: "The library couldn't read this pack's items. Try again shortly."};
      return {error: error.message.slice(0, 300)};
    }
  });
  return () => {
    for (const key of transfers.keys()) discard(key);
  };
}
