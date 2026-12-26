import {createReadStream} from "node:fs";
import {readFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../src/index.js";
import {archiveId} from "../src/acquisition/paths.js";
import {cleanup} from "../src/storage/cleanup.js";

const defaultSelection = "default";

const usage = [
  "pnpm service serve [port]",
  "pnpm service register VERSION CLIENT_ROOT [EXECUTABLE] [EXPECTED_MANIFEST]",
  "pnpm service import PACK.json",
  "pnpm service import-mod NAME VERSION SHA1 ARCHIVE.zip",
  "pnpm service inspect PACK.json",
  "pnpm service repair PACK.json",
  "pnpm service declare APPLICATION REQUIREMENTS.json",
  "pnpm service undeclare APPLICATION",
  "pnpm service status [SELECTION]",
  "pnpm service retry SELECTION",
  "pnpm service remove SELECTION",
  "pnpm service list",
  "pnpm service cleanup MANIFEST [--apply]",
  "Set FACTORIO_ASSET_DIRECTORY for local storage or FACTORIO_ASSET_URL for remote administration.",
].join("\n");

const json = async file => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
const print = value => console.log(JSON.stringify(value, null, 2));

async function pack(file) {
  const {selection = defaultSelection, game, mods, build, installation, settingsFile, settings, archives = {}} = await json(file);
  if (settingsFile && settings !== undefined) throw new Error("Choose settingsFile or settings");
  const startup = settingsFile ? (await readFile(resolve(dirname(file), settingsFile))).toString("base64") : settings;
  return {selection, spec: {game, mods, build, installation, settings: startup}, archives};
}

async function run([action, a, b, c, d], env) {
  if (!action || ["--help", "help", "-h"].includes(action)) return console.log(usage);
  const url = env.FACTORIO_ASSET_URL;
  const directory = env.FACTORIO_ASSET_DIRECTORY;
  const remote = url && !["serve", "register"].includes(action);
  if (!remote && !directory) throw new Error("Set FACTORIO_ASSET_DIRECTORY to a private storage directory");
  if (action === "cleanup") {
    if (remote || b && b !== "--apply") throw new Error("Local cleanup only. Specify MANIFEST and optionally --apply");
    const result = await cleanup(directory, a, b === "--apply");
    print(result);
    if (b && result.blocked) process.exitCode = 2;
    return;
  }
  const adminToken = env.FACTORIO_ASSET_ADMIN_TOKEN;
  const readToken = env.FACTORIO_ASSET_READ_TOKEN;
  const api = remote ? AssetLibrary.connectService({url, token: adminToken ?? readToken}) : await openService({
    directory, clientRoot: env.FACTORIO_ASSET_CLIENT_ROOT,
    prepareIcons: true,
    immutableClients: env.FACTORIO_ASSET_IMMUTABLE_CLIENTS === "true",
    clientDownloads: env.FACTORIO_ASSET_CLIENT_DOWNLOADS === "true",
  });
  try {
    switch (action) {
      case "serve": {
        const server = await listen(api, {readToken, adminToken, host: env.FACTORIO_ASSET_HOST,
          port: Number(a ?? 9467), controllerToken: env.FACTORIO_ASSET_CONTROLLER_TOKEN,
          controllerSelection: env.FACTORIO_ASSET_SELECTION,
          applications: JSON.parse(env.FACTORIO_ASSET_APPLICATIONS ?? "{}")});
        console.log("Factorio Asset Library listening at " + server.url);
        await new Promise(done => {
          for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, done);
          process.once("disconnect", done);
        });
        await server.close();
        return;
      }
      case "register": return print(await api.importInstallation({game: a, directory: b, executable: c, expected: d}));
      case "inspect": return print(await api.inspect((await pack(a)).spec));
      case "import-mod": {
        if (!d || !archiveId(c)) throw new Error("Expected NAME VERSION SHA1 ARCHIVE.zip");
        const pin = {name: a, version: b, sha1: c};
        const stream = createReadStream(d);
        try { return print(await (remote ? api.upload(pin, stream) : api.importMod(pin, stream))); }
        finally { stream.destroy(); }
      }
      case "repair":
      case "import": {
        const {selection, spec, archives} = await pack(a);
        const repair = action === "repair";
        let result = repair ? await api.inspect(spec) : await api.select(selection, spec);
        let supplied = false;
        for (const pin of result.missing ?? []) {
          if (pin.kind !== "archive" || !Object.hasOwn(archives, pin.name)) continue;
          const stream = createReadStream(resolve(dirname(a), archives[pin.name]));
          if (remote) await api.upload(pin, stream);
          else await api.importMod(pin, stream);
          supplied = true;
        }
        if (supplied) result = repair ? await api.inspect(spec) : await api.retry(selection, result.generation);
        print(result);
        if (repair ? result.missing.length : !result.ready && result.phase !== "resolved") process.exitCode = 2;
        return;
      }
      case "declare": return print(await api.declare(a, await json(b)));
      case "undeclare": return print(await api.declare(a, null));
      case "status": return print(await (remote ? api.forPack(a ?? defaultSelection).status() : api.status(a ?? defaultSelection)));
      case "retry": return print(await api.retry(a, (await api.pointer(a)).generation));
      case "remove": return print(await api.remove(a));
      case "list": return print(await api.list());
      default: throw new Error(usage);
    }
  } finally { await api.close(); }
}

run(process.argv.slice(2), process.env).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
