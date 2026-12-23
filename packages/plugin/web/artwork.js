import {ArtworkRequest} from "../index.js";

// The controller holds the service credential. The web page gets only
// source summaries, PNG metadata and the bytes it explicitly requested.
export function artworkClient(control) {
  async function send(data) {
    const reply = await control.send(new ArtworkRequest(data));
    if (reply.error !== undefined) throw new Error(reply.error);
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
    getSourceOriginal,
  });
}
