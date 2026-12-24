import {digest} from "../reader/internal.js";
import {fromPNG} from "../images/image.js";

export const sha = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function segment(value) {
  if (typeof value !== "string" || !value || value === "." || value === "..") throw new Error("Invalid asset identifier");
  return encodeURIComponent(value);
}

export function transport({url, token, timeoutMs = 360_000, cacheBytes = 32 * 1024 ** 2}) {
  const endpoint = new URL(url);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password
    || endpoint.search || endpoint.hash || typeof token !== "string" || !/^[!-~]{1,1024}$/.test(token)
    || !Number.isSafeInteger(cacheBytes) || cacheBytes < 0 || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Invalid Asset Library connection");
  }
  const base = endpoint.href.replace(/\/$/, "") + "/v1/";
  const shutdown = new AbortController();
  const cache = new Map(), pending = new Map();
  const stats = {requests: 0, downloads: 0, imageBytes: 0, hits: 0, joined: 0};
  let retained = 0, turn = 0;
  // Order snapshots and downloads, so a failure can be told apart from one that predates a snapshot.
  const next = () => ++turn;

  function check() {
    if (shutdown.signal.aborted) throw new Error("Asset Library connection closed");
  }

  async function request(path, method = "GET", value, binary = false, metadata) {
    check();
    const headers = {authorization: "Bearer " + token};
    /** @type {RequestInit} */
    const options = {method, headers, redirect: "error", signal: AbortSignal.any([
      shutdown.signal, AbortSignal.timeout(timeoutMs)])};
    if (value !== undefined) {
      headers["content-type"] = binary ? "application/zip" : "application/json";
      options.body = binary ? value : JSON.stringify(value);
      if (binary) options.duplex = "half";
    }
    stats.requests++;
    const response = await fetch(base + path, options);
    if (!response.ok) {
      /** @type {any} */
      const reason = await response.json().catch(() => undefined);
      const message = typeof reason?.error === "string" && reason.error;
      throw Object.assign(new Error(message || "Asset service request failed"), {status: response.status});
    }
    const isImage = binary && method === "GET";
    const type = isImage ? "image/png" : "application/json";
    if (response.headers.get("content-type")?.split(";")[0] !== type) {
      await response.body?.cancel();
      throw new Error("Unexpected asset response");
    }
    if (metadata) {
      const raw = response.headers.get("x-asset-work");
      if (raw) {
        const work = JSON.parse(raw);
        if (["reads", "definitionRuns", "decodes", "transforms"].every(k =>
          Number.isSafeInteger(work?.[k]) && work[k] >= 0)) metadata.work = work;
      }
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > 64 * 1024 ** 2) throw new Error("Asset response too large");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    return isImage ? bytes : JSON.parse(bytes.toString());
  }

  function validate({sha256, width, height, size}) {
    if (!sha(sha256) || ![width, height, size].every(n => Number.isSafeInteger(n) && n > 0)
      || width * height > 8192 ** 2 || size > 64 * 1024 ** 2) throw new Error("Invalid image descriptor");
  }

  async function verified(path, descriptor, metadata) {
    const bytes = await request(path, "GET", undefined, true, metadata);
    if (digest(bytes) !== descriptor.sha256 || descriptor.size !== bytes.length) {
      throw new Error("Asset image identity mismatch");
    }
    const result = fromPNG(bytes);
    if (result.width !== descriptor.width || result.height !== descriptor.height) {
      throw new Error("Asset image dimensions mismatch");
    }
    stats.downloads++;
    stats.imageBytes += bytes.length;
    return {bytes, result};
  }

  // Recheck retention and the exact manifest association on every diagnostic read.
  async function getSourceOriginal(id, entry) {
    if (!sha(id) || !entry?.path) throw new Error("Invalid original identifier");
    validate(entry);
    const path = "sources/" + id + "/originals/" + entry.sha256 + "?" +
      new URLSearchParams({path: entry.path, size: entry.size});
    const metadata = {};
    const {bytes} = await verified(path, entry, metadata);
    return {bytes, ...metadata};
  }

  function image(selection, descriptor, source) {
    if (!descriptor) return;
    validate(descriptor);
    const {sha256, width, height, size, original} = descriptor;
    const path = "revisions/" + selection.revision + "/images/" + sha256 +
      (original ? "?" + new URLSearchParams({original}) : "");
    async function download() {
      const {result} = await verified(path, descriptor);
      if (size <= cacheBytes && !cache.has(sha256)) {
        while (retained + size > cacheBytes) {
          const first = cache.keys().next().value;
          retained -= cache.get(first).size;
          cache.delete(first);
        }
        cache.set(sha256, {result, size});
        retained += size;
      }
      return result;
    }
    const key = selection.generation + "/" + path;
    // Any download can share its bytes. Its failure counts only for the same request, and only
    // for snapshots that were already open when it started.
    const find = () => pending.get(sha256)?.find(entry => entry.key === key && entry.started > selection.opened);
    function start() {
      const entries = pending.get(sha256) ?? [];
      const entry = {key, started: next(), task: download().finally(() => {
        entries.splice(entries.indexOf(entry), 1);
        if (!entries.length) pending.delete(sha256);
      })};
      entries.push(entry);
      pending.set(sha256, entries);
      return entry;
    }
    async function load() {
      check();
      const cached = cache.get(sha256);
      let result = cached?.result;
      if (cached) {
        cache.delete(sha256);
        cache.set(sha256, cached);
        stats.hits++;
      } else {
        const other = pending.get(sha256)?.[0];
        if (other) stats.joined++;
        if (other && !find()) result = await other.task.catch(() => undefined);
        result ??= await (find() ?? start()).task;
      }
      if (result.width !== width || result.height !== height) throw new Error("Asset image dimensions mismatch");
      return result;
    }
    return Object.freeze({sha256, width, height, source,
      async toPNG() { return (await load()).toPNG(); },
      async toRGBA() { return (await load()).toRGBA(); }});
  }

  function close() {
    shutdown.abort();
    cache.clear();
    retained = 0;
  }
  return {check, next, request, image, getSourceOriginal, close, stats};
}
