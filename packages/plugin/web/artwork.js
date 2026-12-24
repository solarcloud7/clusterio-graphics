import {ArtworkRequest} from "../index.js";
import {pictureLoader} from "./pictures.js";

// The controller holds the service credential. The web page gets only
// source summaries, item names, PNG metadata and the pictures it asked for.
export function artworkClient(control) {
  async function send(data) {
    const reply = await control.send(new ArtworkRequest(data));
    if (reply.error !== undefined) throw Object.assign(new Error(reply.error), {state: reply.state});
    return reply;
  }

  // One list at a time, however fast somebody types.
  let last = Promise.resolve();
  function listItems({search, category, offset, limit, snapshot, pair}) {
    const reply = last.then(() => send({action: "items", search, offset, limit,
      ...(category && {category}), ...(snapshot && {snapshot}), ...(pair && {pair})}));
    last = reply.catch(() => {});
    return reply;
  }

  async function getSourceOriginal(id, file) {
    if (!file.width || !file.height || file.size < 1 || file.size > 64 * 1024 ** 2) {
      throw new Error("Unsupported original PNG");
    }
    let reply = await send({action: "open", id, file});
    const {work} = reply;
    const bytes = new Uint8Array(file.size);
    let offset = 0;
    for (;;) {
      const part = atob(reply.part);
      if (reply.offset !== offset || !part.length || offset + part.length > bytes.length) {
        throw new Error("Invalid artwork transfer");
      }
      for (let i = 0; i < part.length; i++) bytes[offset++] = part.charCodeAt(i);
      if (!reply.transfer) break;
      reply = await send({action: "next", transfer: reply.transfer, offset});
    }
    if (offset !== bytes.length) throw new Error("Incomplete artwork transfer");
    const browserVerified = !!globalThis.crypto?.subtle;
    if (browserVerified) {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hex = Array.from(digest, n => n.toString(16).padStart(2, "0")).join("");
      if (hex !== file.sha256) throw new Error("Artwork transfer failed SHA-256 verification");
    }
    return {bytes, work, browserVerified};
  }

  return Object.freeze({
    listSources: async () => (await send({action: "sources"})).sources,
    listArtwork: (id, {search = "", offset = 0, limit = 100} = {}) => send({action: "list", id, search, offset, limit}),
    getSourceOriginal, listItems,
    pictures: pictureLoader(async (snapshot, items) => (await send({action: "pictures", snapshot, items})).pictures),
  });
}
