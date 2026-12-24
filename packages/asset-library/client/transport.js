import http from "node:http";
import https from "node:https";
import {Readable} from "node:stream";
import {digest} from "../reader/internal.js";
import {coded, failure, hasCode, invalid, networkCode, statusCode} from "../errors.js";
import {fromPNG} from "../images/image.js";

export const sha = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function segment(value) {
  if (typeof value !== "string" || !value || value === "." || value === "..") {
    throw failure("INVALID_ARGUMENT", "Invalid asset identifier");
  }
  return encodeURIComponent(value);
}

// Name the wrong option, but never repeat it. An address can contain a password too.
function validateOptions({url, token, timeoutMs, cacheBytes}) {
  const wrong = problem => failure("INVALID_ARGUMENT", "Invalid Asset Library connection. " + problem);
  const endpoint = URL.parse(url);
  if (!endpoint) throw wrong("Invalid URL. url needs a complete http or https address.");
  const {protocol, username, password, search, hash} = endpoint;
  if (!["http:", "https:"].includes(protocol)) throw wrong("url needs an http or https address.");
  if (username || password || search || hash) throw wrong("url can't have a user name, password, query or fragment.");
  if (typeof token !== "string" || !/^[!-~]{1,1024}$/.test(token)) {
    throw wrong("token needs 1 to 1024 visible ASCII characters without spaces.");
  }
  if (!Number.isSafeInteger(cacheBytes) || cacheBytes < 0) throw wrong("cacheBytes needs a whole number of 0 or more.");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw wrong("timeoutMs needs a whole number above 0.");
  return endpoint;
}

// Our own errors have a code already. The rest come from the network or from an answer that is not JSON.
function explain(error, closed) {
  if (hasCode(error)) return error;
  if (closed) return coded("CLOSED", error);
  return coded(error instanceof SyntaxError ? "INVALID_RESPONSE" : networkCode(error) ?? "UNREACHABLE", error);
}

function encoded(value) {
  try { return JSON.stringify(value); } catch (error) { throw coded("INVALID_ARGUMENT", error); }
}

export function transport({url, token, timeoutMs = 360_000, cacheBytes = 32 * 1024 ** 2}) {
  const endpoint = validateOptions({url, token, timeoutMs, cacheBytes});
  const base = endpoint.href.replace(/\/$/, "") + "/v1/";
  const shutdown = new AbortController();
  const cache = new Map(), pending = new Map();
  const stats = {requests: 0, downloads: 0, imageBytes: 0, hits: 0, joined: 0};
  let retained = 0, turn = 0;
  // Order snapshots and downloads, so a failure can be told apart from one that predates a snapshot.
  const next = () => ++turn;

  function check() {
    if (shutdown.signal.aborted) throw failure("CLOSED", "Asset Library connection closed");
  }

  async function request(...args) {
    check();
    try { return await exchange(...args); } catch (error) { throw explain(error, shutdown.signal.aborted); }
  }

  async function exchange(path, method = "GET", value, binary = false, metadata) {
    const headers = {authorization: "Bearer " + token};
    // A connection can die without closing, so no answer may take longer than `timeoutMs`.
    /** @type {RequestInit} */
    const options = {method, headers, redirect: "error", signal: AbortSignal.any([
      shutdown.signal, AbortSignal.timeout(timeoutMs)])};
    if (binary && method !== "GET" && value == null) throw invalid("There is no file to send");
    if (value !== undefined) {
      headers["content-type"] = binary ? "application/zip" : "application/json";
      if (binary && Readable.isDisturbed(value)) throw invalid("The stream was already read or closed");
      options.body = binary ? value : encoded(value);
      if (binary) options.duplex = "half";
      // The upload reports an unreadable file. Without a listener it would also end the process.
      if (binary) value.on?.("error", () => {});
    }
    stats.requests++;
    const response = await fetch(base + path, options).catch(error => {
      // An unreadable file also makes `fetch` fail, but it says nothing about the service.
      throw value?.errored && error.cause === value.errored ? coded("INVALID_ARGUMENT", error) : error;
    });
    if (!response.ok) {
      /** @type {any} */
      const reason = await response.json().catch(() => undefined);
      const message = typeof reason?.error === "string" && reason.error;
      throw failure(statusCode(response.status), message || "Asset service request failed", {status: response.status});
    }
    const isImage = binary && method === "GET";
    const type = isImage ? "image/png" : "application/json";
    if (response.headers.get("content-type")?.split(";")[0] !== type) {
      await response.body?.cancel();
      throw failure("INVALID_RESPONSE", "Unexpected asset response");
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
      if (size > 64 * 1024 ** 2) throw failure("INVALID_RESPONSE", "Asset response too large");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    return isImage ? bytes : JSON.parse(bytes.toString());
  }

  // Read an answer that stays open, line by line. `fetch` can't do this, because it keeps the program running and
  // ends after `timeoutMs`. This isn't one of the counted `requests`, which are for something the program needs.
  // Resolves when it is over: "closed" after an answer, "silent" when nothing came for `silenceMs`, "refused" by a
  // service that doesn't have it or can't give it now, and "unreachable" without any answer.
  /** @typedef {"closed" | "silent" | "refused" | "unreachable"} StreamEnd */
  /** @returns {Promise<StreamEnd>} */
  function stream(path, silenceMs, signal, receive) {
    return new Promise(resolve => {
      /** @type {StreamEnd} */
      let end = "unreachable";
      const call = (endpoint.protocol === "https:" ? https : http).get(base + path, {agent: false, signal, timeout: silenceMs,
        headers: {authorization: "Bearer " + token, accept: "text/event-stream"}});
      call.on("socket", socket => {
        socket.unref();
        // For a host name, Node can try several addresses, and each attempt forgets this.
        socket.once("connect", () => socket.unref());
      });
      call.on("timeout", () => {
        end = "silent";
        call.destroy();
      });
      call.on("response", response => {
        end = response.statusCode === 200 && response.headers["content-type"]?.split(";")[0] === "text/event-stream" ? "closed" : "refused";
        if (end === "refused") return call.destroy();
        let rest = "";
        response.setEncoding("utf8");
        response.on("data", text => {
          const lines = (rest + text).split("\n");
          rest = /** @type {string} */ (lines.pop());
          for (const line of lines) receive(line);
        });
        // The end of the call below says the same.
        response.on("error", () => {});
      });
      call.on("error", () => {});
      call.on("close", () => resolve(end));
    });
  }

  /** @param {any} descriptor @param {import("../index.js").AssetErrorCode} [code] */
  function validate({sha256, width, height, size}, code = "INVALID_RESPONSE") {
    if (!sha(sha256) || ![width, height, size].every(n => Number.isSafeInteger(n) && n > 0)
      || width * height > 8192 ** 2 || size > 64 * 1024 ** 2) throw failure(code, "Invalid image descriptor");
  }

  // The bytes have the promised digest, but they can still be no usable PNG.
  async function decoded(read) {
    try { return await read(); } catch (error) { throw coded("INVALID_RESPONSE", error); }
  }

  async function verified(path, descriptor, metadata) {
    const bytes = await request(path, "GET", undefined, true, metadata);
    if (digest(bytes) !== descriptor.sha256 || descriptor.size !== bytes.length) {
      throw failure("INVALID_RESPONSE", "Asset image identity mismatch");
    }
    const result = await decoded(() => fromPNG(bytes));
    if (result.width !== descriptor.width || result.height !== descriptor.height) {
      throw failure("INVALID_RESPONSE", "Asset image dimensions mismatch");
    }
    stats.downloads++;
    stats.imageBytes += bytes.length;
    return {bytes, result};
  }

  // Recheck retention and the exact manifest association on every diagnostic read.
  async function getSourceOriginal(id, entry) {
    if (!sha(id) || !entry?.path) throw failure("INVALID_ARGUMENT", "Invalid original identifier");
    validate(entry, "INVALID_ARGUMENT");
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
      if (result.width !== width || result.height !== height) throw failure("INVALID_RESPONSE", "Asset image dimensions mismatch");
      return result;
    }
    return Object.freeze({sha256, width, height, source,
      async toPNG() { return (await load()).toPNG(); },
      async toRGBA() {
        const result = await load();
        return decoded(result.toRGBA);
      }});
  }

  function close() {
    shutdown.abort();
    cache.clear();
    retained = 0;
  }
  return {check, next, request, stream, image, getSourceOriginal, close, stats};
}
