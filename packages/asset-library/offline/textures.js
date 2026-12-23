import {openSources as openRawSources} from "./sources.js";
import {fromPNG} from "../images/image.js";

export async function openSources(roots) {
  const sources = openRawSources(roots);
  const pending = new Set();
  let closing;
  return Object.freeze({
    async getTexture(filename) {
      if (closing) throw new Error("Texture sources closed");
      if (typeof filename !== "string") throw new TypeError("Invalid game texture path");
      const read = sources.readTexture(filename);
      pending.add(read);
      try {
        const bytes = await read;
        return bytes && fromPNG(bytes);
      } finally {
        pending.delete(read);
      }
    },
    close() {
      // Let in-flight ZIP reads finish before releasing their shared archive.
      return closing ??= Promise.allSettled(pending).then(() => sources.close());
    },
  });
}
