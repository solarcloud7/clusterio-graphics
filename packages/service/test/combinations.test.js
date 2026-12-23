import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdir, readFile, rm} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {archive, emitDump, image, installation} from "../../../test/fixtures/installation.mjs";
import {openService} from "../src/index.js";

test("A, B, C and an unseen combination resolve after disconnection, with diagnostics using the same retained sources", async t => {
  const f = await installation(t);
  const options = {directory: join(f.dir, "store"), run: async (_, args, {cwd}) => {
    const {mods} = JSON.parse(await readFile(join(cwd, "mods/mod-list.json")));
    const names = new Set(mods.filter(m => m.enabled).map(m => m.name));
    const icon = names.has("new-art") ? "__new-art__/graphics/plate.png"
      : names.has("paint") ? "__paint__/graphics/plate.png" : "__base__/unused.png";
    await emitDump(cwd, {item: {plate: {icon, icons: [{icon, tint: [0.5, 1, 1]}]}}, recipe: {}});
  }};
  const service = await openService(options);
  await service.importInstallation({game: f.game, directory: f.client, executable: f.executable});
  const builtins = [f.mods[0], {name: "quality", version: f.game}];
  const spec = {game: f.game, mods: builtins};
  const a = await service.select("A", spec);
  const before = service.stats();
  await service.importMod(f.paint, [f.bytes]);
  const b = await service.select("B", {...spec, mods: [...builtins, f.paint]});
  assert.equal(service.stats().storage.stored, before.storage.stored + 3);
  const info = {name: "new-art", version: "1.0.0"};
  const bytes = await archive(77, {}, info, "new-art_1.0.0");
  const pin = {...info, sha1: hash("sha1", bytes)};
  await service.importMod(pin, [bytes]);
  assert.equal(service.stats().storage.stored, before.storage.stored + 4); // only info.json was new
  await rm(f.client, {recursive: true});
  await rm(f.roots.paint);
  const c = await service.select("C", {...spec, mods: [...builtins, pin, f.paint]});
  const request = [{kind: "icon", category: "item", name: "plate"}];
  const results = await Promise.all([a, b, c].map(pack => service.batch(pack.revision, request)));
  assert.notEqual(results[0][0].image.sha256, results[1][0].image.sha256);
  assert.equal(results[1][0].image.sha256, results[2][0].image.sha256);
  assert.equal(service.stats().processing.tints, 2);
  assert.equal(service.stats().definitions.runs, 3);
  // Adding an alias changes the object's ctime, even for a read-only file.
  // A second pack must not hash the first pack's entire installation again.
  assert.equal(service.stats().storage.integrityReads, before.storage.integrityReads);
  await service.close();

  const offline = await openService(options);
  const d = await offline.select("D", {...spec, mods: [...builtins, pin]});
  assert.equal(d.phase, "resolved");
  assert.equal(offline.stats().definitions.runs, 1);
  assert.equal(offline.stats().acquisition.archives, 0);
  assert.ok(offline.stats().storage.integrityReads > 0, "a new process must verify retained objects");
  assert.equal((await offline.batch(d.revision, request))[0].image.sha256, results[1][0].image.sha256);
  assert.equal(offline.stats().processing.decodes, 0);
  await offline.withInputs(d.revision, async ({definitions, roots, attachMods}) => {
    assert.equal(definitions.definitionIdentity.inputKey, d.definitionIdentity.inputKey);
    const sources = await AssetLibrary.openSources(roots);
    try {
      const texture = await sources.getTexture(definitions.prototypes.item.plate.icon);
      assert.deepEqual(await texture.toPNG(), image([77]));
    } finally { await sources.close(); }
    const diagnostic = join(f.dir, "diagnostic");
    await mkdir(diagnostic);
    await attachMods(diagnostic);
    assert.deepEqual(await readFile(join(diagnostic, "new-art_1.0.0/graphics/plate.png")), image([77]));
  });
  assert.equal(offline.stats().definitions.runs, 1);
  await offline.close();
});
