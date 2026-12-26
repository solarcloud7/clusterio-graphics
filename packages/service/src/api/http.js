import {timingSafeEqual} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {Refusal, accept, answer, describe} from "../refusal.js";
import {check, maxArchive} from "../storage/store.js";
import {controllerDefault, inScope} from "../packs/dashboard.js";
import {label} from "../packs/selections.js";
import {measure} from "../work.js";
import {eventStreams} from "./events.js";

function fail(status, message) {
  throw new Refusal(message, status);
}

function authorize({readToken, adminToken, controllerToken, controllerSelection = controllerDefault,
  applications = {}}) {
  const keys = new Map();
  function add(token, role) {
    check(typeof token === "string" && /^[!-~]{1,1024}$/.test(token) && !keys.has(token),
      "Use separate non-empty credentials for each service role");
    keys.set(token, role);
  }
  add(readToken, {});
  if (adminToken !== undefined) add(adminToken, {admin: true});
  if (controllerToken !== undefined) add(controllerToken, {selection: label(controllerSelection)});
  for (const [name, token] of Object.entries(applications)) add(token, {application: label(name)});
  const credentials = [...keys].map(([token, role]) => [Buffer.from("Bearer " + token), role]);
  return header => {
    const supplied = Buffer.from(header ?? "");
    for (const [key, role] of credentials) {
      if (key.length === supplied.length && timingSafeEqual(key, supplied)) return role;
    }
    fail(401, "Authentication required");
  };
}

// Besides its default selection, a controller keeps one for each version and pack it exports.
const owns = ({selection}, name) => !!selection && inScope(selection, name);

async function body(request) {
  if (request.headers["content-type"] !== "application/json") fail(415, "Expected JSON");
  let size = 0;
  const parts = [];
  for await (const chunk of request.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > 6 * 1024 ** 2) fail(413, "Request too large");
    parts.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(parts)); }
  catch { fail(400, "Invalid JSON"); }
  accept(value && typeof value === "object", "Expected a JSON object or array");
  return value;
}

// The answer that stays open. Every other one is complete.
const stream = Symbol("stream");

async function route(service, request, role) {
  let url, parts;
  try {
    url = new URL(request.url, "http://localhost");
    parts = url.pathname.slice(1).split("/").map(decodeURIComponent);
  } catch { fail(400, "Invalid address"); }
  const [version, collection, name, action, id] = parts;
  const method = request.method;
  const read = method === "GET", post = method === "POST";
  if (version !== "v1") fail(404, "Unknown API version");
  request.collection = collection;
  function permit(condition) {
    if (!role.admin && !condition) fail(403, "Not authorized for this operation");
  }
  if (collection === "events" && parts.length === 2 && read) return stream;
  if (collection === "dashboard" && parts.length === 2 && read) {
    permit(!!role.selection);
    return service.dashboard(role.selection);
  }
  if (collection === "clients" && parts.length === 2 && post) {
    permit(role.selection);
    return service.downloadClient(await body(request));
  }
  if (collection === "account" && parts.length === 2 && post) {
    permit(role.selection);
    return service.checkAccount(await body(request));
  }
  if (collection === "selections") {
    if (read && parts.length === 2) return service.list();
    if (parts.length === 3) {
      if (read) return service.pointer(name);
      permit(owns(role, name));
      if (method === "DELETE") return service.remove(name, url.searchParams.get("expected") ?? undefined);
      if (post) {
        const {spec, packId, expected} = await body(request);
        return service.select(name, spec, {packId, expected});
      }
    }
    if (parts.length === 4 && read && action === "status") return service.status(name);
    if (parts.length === 4 && post && action === "retry") {
      permit(owns(role, name));
      return service.retry(name, (await body(request)).generation);
    }
  } else if (collection === "applications" && parts.length === 3) {
    permit(role.application === name);
    if (method === "PUT") return service.declare(name, await body(request));
    if (method === "DELETE") return service.declare(name, null);
  } else if (collection === "archives" && parts.length === 3 && method === "PUT") {
    permit(role.selection);
    if (Number(request.headers["content-length"]) > maxArchive) fail(413, "Archive too large");
    const pin = {sha1: name, name: url.searchParams.get("name"), version: url.searchParams.get("version")};
    return service.importMod(pin, request);
  } else if (collection === "inspect" && post && parts.length === 2) {
    permit(role.selection);
    return service.inspect(await body(request));
  } else if (collection === "sources" && read) {
    // An unassigned tree may contain artwork no selection has published.
    permit(role.selection);
    const query = url.searchParams;
    if (parts.length === 2) return service.listSources();
    if (parts.length === 4 && action === "artwork") return service.listArtwork(name, {
      search: query.get("search") ?? "", offset: Number(query.get("offset") ?? 0), limit: Number(query.get("limit") ?? 100),
    });
    if (parts.length === 5 && action === "originals") {
      return service.sourceOriginal(name, query.get("path"), id, Number(query.get("size")));
    }
  } else if (collection === "revisions") {
    if (post && action === "rail-profile" && parts.length === 4) return service.railProfile(name);
    if (read && action === "belts" && parts.length === 4) return service.belts(name);
    if (read && action === "pipes" && parts.length === 4) return service.pipes(name);
    if (read && action === "vehicles" && parts.length === 4) return service.vehicles(name);
    if (post && action === "machines" && parts.length === 4) return service.machines(name, await body(request));
    if (post && action === "batch" && parts.length === 4) return service.batch(name, await body(request));
    if (post && action === "icon-menu" && parts.length === 4) {
      return service.iconMenu(name, await body(request), {capped: url.searchParams.get("capped") === "true"});
    }
    if (read && action === "icons" && parts.length === 5) {
      return service.listIcons(name, id, {capped: url.searchParams.get("capped") === "true"});
    }
    if (read && action === "images" && parts.length === 5) {
      return service.image(name, id, url.searchParams.get("original"));
    }
  } else if (collection === "stats" && read && parts.length === 2) {
    permit(false);
    return service.stats();
  }
  fail(404, "Unknown service request");
}

// No network operation chooses a local path or address, or invokes an arbitrary executable. A client
// download names only a version and edition, and must match the checksum Factorio publishes.
export async function listen(service, options) {
  const {host = "127.0.0.1", port = 0, log = console.error, keepAliveMs} = options;
  const logged = new Map();
  // A page asks for many pictures at once, so the same fault is written once a minute.
  function report(request, status, error) {
    const text = [request.method, request.collection, status].join(" ") + ". " + describe(error);
    const now = Date.now();
    for (const [key, at] of logged) if (now - at > 60_000) logged.delete(key);
    if (logged.has(text)) return;
    logged.set(text, now);
    log("Request failed. " + text);
  }
  const authenticate = authorize(options), streams = eventStreams(service, keepAliveMs);
  const stats = {requests: 0, downloads: 0, imageBytes: 0};
  const server = createServer(async (request, response) => {
    stats.requests++;
    response.setHeader("cache-control", "private, no-store");
    response.setHeader("x-content-type-options", "nosniff");
    try {
      const role = authenticate(request.headers.authorization);
      const {result, counts} = await measure(() => route(service, request, role));
      if (result === stream) return void streams.start(response, role);
      response.setHeader("x-asset-work", JSON.stringify(counts));
      const image = Buffer.isBuffer(result);
      const bytes = image ? result : Buffer.from(JSON.stringify(result));
      if (image) {
        stats.downloads++;
        stats.imageBytes += bytes.length;
      }
      response.writeHead(200, {"content-type": image ? "image/png" : "application/json", "content-length": bytes.length});
      response.end(bytes);
    } catch (error) {
      request.resume();
      const {status, message} = answer(error);
      // A caller who hangs up is no fault. A failed disk write also ends the request, but with its own error.
      if (!(error instanceof Refusal) && request.errored?.code !== "ECONNRESET") report(request, status, error);
      response.writeHead(status, {"content-type": "application/json"});
      response.end(JSON.stringify({error: message}));
    }
  });
  server.listen({host, port});
  await once(server, "listening");
  const address = server.address();
  return {
    url: "http://" + (address.family === "IPv6" ? "[" + address.address + "]" : address.address) + ":" + address.port,
    stats,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      streams.close();
    }),
  };
}
