import {readFile} from "node:fs/promises";
import {openService} from "./packages/service/src/index.js";
import {captureRetained} from "./packages/capture/index.js";

const [file, selection = "default"] = process.argv.slice(2);
if (!file) throw new Error("Usage: pnpm capture:retained SCENE.json [SELECTION]");
const scene = JSON.parse(await readFile(file, "utf8"));
const library = await openService({directory: process.env.FACTORIO_ASSET_DIRECTORY});
try {
  const {revision} = library.pointer(selection);
  if (!revision) throw new Error("No resolved revision for " + selection);
  const {key, folder, cached, evidence} = await library.withInputs(revision, inputs => captureRetained({...inputs, scene}));
  console.log(JSON.stringify({revision, key, folder, cached, evidence}, null, 2));
} finally { await library.close(); }
