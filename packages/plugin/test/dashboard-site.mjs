// Clusterio's real page shell around the built plugin, for the browser tests.
import {hash} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {access, readFile, readdir, rename, rm} from "node:fs/promises";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {SubscriptionRequest} from "@clusterio/lib";
import {clusterioApp, clusterioPlugin} from "@clusterio/web_ui/vite.mjs";
import {build} from "vite";
import {ArtworkChangedEvent, ArtworkRequest, LibraryStatusEvent} from "../index.js";

const root = fileURLToPath(new URL("..", import.meta.url));
export const local = join(root, "../../.local/dashboard");
const webUi = dirname(createRequire(import.meta.url).resolve("@clusterio/web_ui/package.json"));

// Clusterio's own bootstrap needs a live controller. This entry keeps the
// rest of it: the plugin loader, page hooks, permission check and site shell.
const entry = "src/dashboard-host.jsx";
const host = `
import "./style.css";
import React, {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import {BrowserRouter} from "react-router-dom";
import {ConfigProvider, theme} from "antd";
import * as lib from "@clusterio/lib";
import {WebHooks} from "./BaseWebPlugin";
import ControlContext from "./components/ControlContext";
import SiteLayout from "./components/SiteLayout";

const container = await import(/* @vite-ignore */ new URL(window.pluginMain, document.baseURI).href);
const {plugin} = await container.get("./");
Object.assign(plugin, {container, package: (await container.get("./package.json")).default, enabled: true});
lib.logger.add(new lib.ConsoleTransport({level: "verbose", format: new lib.WebConsoleFormat()}));
lib.registerPluginMessages([plugin]);
lib.registerPluginPermissions([plugin]);
// Stands in for Clusterio's live lists. A test can replace the rows at any time.
function store(Type, rows = []) {
  const listeners = new Set(), read = rows => [new Map(rows.map(row => [row.id, Type.fromJSON(row)])), true];
  let snapshot = read(rows);
  return {getSnapshot: () => snapshot, set(rows) { snapshot = read(rows); for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }};
}
const empty = store();
// The connection, as far as Clusterio's subscribers use it. A test delivers the events and can break it.
const handlers = new Map(), listeners = {connect: [], close: []}, accountListeners = [];
const connector = {valid: true, on: (event, listener) => listeners[event].push(listener)};
const roles = permissions => [{id: 1, name: "Viewer", permissions}];
const asJson = value => JSON.parse(JSON.stringify(value));
window.connection = {
  receive(name, data) { const {Event, handler} = handlers.get(name); handler(Event.fromJSON(data)); },
  // Clusterio only knows the account while it is connected.
  change(event) {
    connector.valid = event === "connect";
    window.connection.allow(connector.valid ? window.permissions : null);
    for (const listener of [...listeners[event]]) listener();
  },
  allow(permissions) { control.accountRoles = permissions && roles(permissions); for (const listener of accountListeners) listener({name: control.accountName, roles: control.accountRoles}); },
};
window.cluster = {instances: store(lib.InstanceDetails, window.clusterRows?.instances), modPacks: store(lib.ModPack, window.clusterRows?.modPacks)};
const control = {
  connector, handle: (Event, handler) => handlers.set(Event.name, {Event, handler}),
  sendTo: (destination, request) => window.controllerSend(asJson(request), "subscribe"),
  hosts: empty, ...window.cluster, users: empty, plugins: new Map(), loadedPlugins: new Map(),
  hooks: new WebHooks(lib.logger), accountName: "tester",
  accountRoles: roles(window.permissions),
  onAccountUpdate: listener => accountListeners.push(listener),
  offAccountUpdate: listener => accountListeners.splice(accountListeners.lastIndexOf(listener), 1),
  send: request => window.controllerSend(asJson(request), request.constructor.permission),
};
await lib.PluginLoader.load({type: "web", context: {control}, logger: lib.logger, installed: [plugin], load: [plugin]});
control.pages = (await control.hooks.pages.collectEntries()).flatMap(([, pages]) => pages);
// Clusterio's App replaces every page when a session ended, and shows it again after the next connection.
function App() {
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    connector.on("connect", () => setConnected(true));
    connector.on("close", () => setConnected(false));
  }, []);
  return connected ? <SiteLayout/> : <h1>Connecting</h1>;
}
createRoot(document.getElementById("root")).render(
  <ConfigProvider theme={{algorithm: theme.darkAlgorithm}}>
    <ControlContext.Provider value={control}><BrowserRouter><App/></BrowserRouter></ControlContext.Provider>
  </ConfigProvider>);
`;

// Connects the page to a control link of the controller. Pass each request with "subscribe" as its permission to the
// returned function.
export function subscriptions(page, control) {
  for (const Event of [LibraryStatusEvent, ArtworkChangedEvent]) {
    // Nobody hears an event while the page is being replaced or closed.
    control.handle(Event, event => page.evaluate(([name, data]) => globalThis.connection?.receive(name, data), [Event.name, event]).catch(() => {}));
  }
  return data => control.send(SubscriptionRequest.fromJSON(data));
}

async function bundle(root, plugins, outDir) {
  await build({root, configFile: false, logLevel: "warn", plugins: [plugins, {
    name: "test:output", config: () => ({build: {outDir, sourcemap: false, reportCompressedSize: false}}),
  }]});
  return JSON.parse(await readFile(join(outDir, "manifest.json")));
}

// Clusterio's shell never contains plugin code, so reuse it until the
// lockfile or the entry above changes. The plugin is built for every run.
async function buildShell() {
  const lock = await readFile(join(root, "../../pnpm-lock.yaml"), "utf8");
  const shell = join(local, "shell-" + hash("sha256", lock + webUi + host).slice(0, 16));
  const built = () => access(shell).then(() => true, () => false);
  if (await built()) return shell;
  const id = join(webUi, entry).replaceAll("\\", "/");
  // The published web_ui omits the changelog its shell imports.
  const virtual = {name: "test:host", enforce: "pre",
    resolveId(source) {
      if (source.replaceAll("\\", "/") === id) return id;
      return source.endsWith("/CHANGELOG.md") ? "\0changelog" : null;
    },
    load: source => source === id ? host : source === "\0changelog" ? "export default '';" : null};
  const pending = shell + "-" + process.pid;
  await bundle(webUi, [virtual, clusterioApp({entry})], pending);
  try { await rename(pending, shell); } catch (error) {
    // Another browser test finished the same shell first.
    if (!await built()) throw error;
    await rm(pending, {recursive: true, force: true});
  }
  return shell;
}

export async function buildSite(output) {
  const [shell, plugin] = await Promise.all([buildShell(), bundle(root, clusterioPlugin({root}), output)]);
  const app = JSON.parse(await readFile(join(shell, "manifest.json")));
  const imports = Object.fromEntries(Object.entries(app.imports).map(([name, file]) => [name, "/host/" + file]));
  const styles = (await readdir(join(shell, "static"))).filter(file => file.endsWith(".css"))
    .map(file => `<link rel="stylesheet" href="/host/static/${file}">`).join("");
  const html = permissions => `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">${styles}
    <script type="importmap">${JSON.stringify({imports})}</script>
    <script>webRoot = staticRoot = "/"; pluginMain = "/plugin/${plugin.main}"; permissions = ${JSON.stringify(permissions)};</script>
    </head><body><div id="root"></div><script type="module" src="/host/${app.main}"></script></body></html>`;
  return {html, folders: {host: shell, plugin: output}};
}

export async function serve(t, {html, folders}) {
  const types = {js: "text/javascript", css: "text/css", png: "image/png"};
  const server = createServer(async (request, response) => {
    const {pathname, searchParams} = new URL(request.url, "http://localhost");
    if (pathname === "/api/plugins") return response.end("[]");
    const [, folder, ...file] = pathname.split("/");
    if (!Object.hasOwn(folders, folder)) {
      response.setHeader("content-type", "text/html");
      return response.end(html(searchParams.has("permissions") ? searchParams.get("permissions").split(",") : [ArtworkRequest.permission]));
    }
    const bytes = await readFile(join(folders[folder], ...file)).catch(() => undefined);
    response.writeHead(bytes ? 200 : 404, {"content-type": types[pathname.split(".").at(-1)] ?? "text/plain"});
    response.end(bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return "http://127.0.0.1:" + server.address().port;
}
