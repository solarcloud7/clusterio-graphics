import {fork} from "node:child_process";
import {randomBytes} from "node:crypto";
import {mkdir, mkdtemp, realpath, rm, stat} from "node:fs/promises";
import {constants, setPriority} from "node:os";
import {dirname, isAbsolute, join, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {controllerDefault} from "@solarcloud7/factorio-asset-service/packs";

const program = () => fileURLToPath(import.meta.resolve("@solarcloud7/factorio-asset-service/embedded"));

export const selectionName = config => config.get("asset_library.service_selection") || controllerDefault;

export function folders(config) {
  const root = resolve(config.get("controller.database_directory"), "asset-library");
  return {directory: join(root, "library"), clientRoot: resolve(config.get("asset_library.game_directory") || join(root, "factorio"))};
}

// Nothing stays behind. The library makes a missing folder when it starts there.
export async function checkFolder(config, path) {
  if (!isAbsolute(path)) return "Enter the full path of a folder, such as /factorio-versions.";
  const inside = relative(folders(config).directory, resolve(path));
  if (!inside || !inside.startsWith("..") && !isAbsolute(inside)) return "The library keeps finished artwork there. Choose another folder.";
  for (let place = resolve(path);; place = dirname(place)) {
    const found = await stat(place).catch(error => error);
    if (found.code === "ENOENT" && place !== dirname(place)) continue;
    if (found instanceof Error) return "The controller can't open this folder.";
    if (!found.isDirectory()) return "This isn't a folder.";
    // Windows only tells by trying.
    return mkdtemp(join(place, ".write-")).then(made => rm(made, {recursive: true, force: true}))
      .then(() => undefined, () => "The controller can't write to this folder.");
  }
}

// Run the library beside the controller. It has its own process, so preparing artwork never blocks Clusterio,
// and a lower priority. It is started again if it stops.
export function localLibrary({config, logger, failures, onChange, retryMs = 5_000, service = {}}) {
  let child, ended, timer, stopped = false, queue = Promise.resolve();
  const state = {};
  const become = ({url, token, error, folder}) => Object.assign(state, {url, token, error, folder});
  // The library names its folders in its own errors. Only the status page shows where they are.
  function withoutFolders(text, places) {
    return [...Object.values(places), ...Object.values(folders(config))].reduce((text, place) => text.replaceAll(place, "<folder>"), text);
  }

  // Only the log gets the `cause`, because it is the text of another program, and only the status page the `folder`.
  function lost(reason, {cause, folder} = {}) {
    if (stopped) return;
    child = undefined;
    become({error: reason + (cause ? " The controller's log says why." : ""), folder});
    // It counts as an outage until the library answers again.
    failures.tell("process", "The Asset Library stopped. " + reason + (cause ? " " + cause : ""), {outage: true});
    onChange();
    // Nothing says when it would work, and one attempt after another would keep the computer busy.
    timer = setTimeout(launch, retryMs);
    timer.unref();
  }

  async function start() {
    const token = randomBytes(32).toString("hex"), places = folders(config);
    let cause;
    try {
      await mkdir(places.directory, {recursive: true});
      await mkdir(places.clientRoot, {recursive: true});
      // The library refuses links inside its folder, so give it the place a linked folder leads to.
      places.clientRoot = await realpath(places.clientRoot);
      places.directory = await realpath(places.directory);
    } catch (error) {
      return lost(["EACCES", "EPERM", "EROFS"].includes(error.code) ? "The controller can't write to its folder." : "Its folder couldn't be created.",
        {cause: error.code, folder: error.path});
    }
    if (stopped) return;
    let started;
    // A busy server can refuse another process. Try again later, like after a crash.
    try { started = child = fork(program(), [], {stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true, execArgv: []}); }
    catch (error) { return lost("It couldn't be started.", {cause: error.code ?? error.message}); }
    try { setPriority(started.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* Not every system allows it. */ }
    started.stderr?.on("data", data => {
      for (const line of withoutFolders(data.toString().trim(), places).split("\n")) logger.warn("Asset Library: " + line);
    });
    started.on("message", ({url, error}) => {
      if (error) cause = withoutFolders(error, places);
      else if (!stopped && child === started) {
        become({url, token});
        onChange();
      }
    });
    // Without a process there is no exit to wait for.
    ended = new Promise(done => {
      started.once("exit", done);
      started.on("error", error => {
        cause = error.code ?? error.message;
        if (started.pid === undefined) done();
      });
    });
    void ended.then(() => { if (child === started) lost(cause ? "It couldn't be started." : "It ended unexpectedly.", {cause}); });
    if (started.pid === undefined) return;
    started.send({service: {...service, ...places, clientDownloads: true},
      credentials: {readToken: randomBytes(32).toString("hex"), controllerToken: token,
        controllerSelection: selectionName(config)}}, () => {});
  }

  // Starting and restarting never overlap.
  function launch() { return queue = queue.then(() => stopped || child ? undefined : start()); }

  async function end() {
    clearTimeout(timer);
    const old = child;
    if (!old) return;
    child = undefined;
    if (old.connected) old.disconnect();
    // Clusterio waits 15 seconds for a plugin to stop.
    const force = setTimeout(() => old.kill("SIGKILL"), 8_000);
    await ended;
    clearTimeout(force);
  }

  void launch();
  return {state,
    // Read the folders again. Finished artwork stays where it is.
    restart() {
      queue = queue.then(async () => {
        if (stopped) return;
        become({});
        onChange();
        await end();
      });
      return launch();
    },
    async stop() {
      stopped = true;
      await end();
    }};
}
