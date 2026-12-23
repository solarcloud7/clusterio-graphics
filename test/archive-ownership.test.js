import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {test} from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {resolveDefinitions} from "../packages/asset-library/offline/definitions.js";
import {archive, emitDump, installation} from "./fixtures/installation.mjs";

test("offline build renders only the pinned archive even if the original changes during the dump", async t => {
  const {dir, roots, executable, game, mods, bytes} = await installation(t);
  const directory = join(dir, "catalog");
  t.mock.method(AssetLibrary, "resolveDefinitions", opts => resolveDefinitions(opts, async (_, args, {cwd}) => {
    assert.deepEqual(await readFile(join(cwd, "mods/paint_1.0.0.zip")), bytes);
    await writeFile(roots.paint, await archive(199));
    await emitDump(cwd);
  }));
  const scope = {directory, packId: 1, revision: "first"};
  const result = await AssetLibrary.buildFromGame({...scope, roots, executable, game, mods,
    cacheDirectory: join(dir, "cache")});
  assert.equal(result.catalog.sourceVersions.paint.sha1, mods[1].sha1);
  const pack = await AssetLibrary.openCatalog(scope);
  assert.equal((await (await pack.getIcon({category: "item", name: "plate"})).toRGBA())[0], 77);
});
