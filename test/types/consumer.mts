import {AssetLibrary, pixelDigestV1, type AssetContext, type AssetPack} from "@solarcloud7/clusterio-asset-library";

async function preview(pack: AssetPack) {
  const snapshot = await pack.snapshot();
  const result = await snapshot.getIcon({category: "space-location", name: "nauvis"});
  if (!result) return;
  const {width, height, source} = result;
  const digest = pixelDigestV1({width, height, data: await result.toRGBA()});
  const png: Buffer = await result.toPNG();
  snapshot.assertCurrent();
  return {key: snapshot.identity, source, digest, png};
}

export async function connected(context: AssetContext) {
  const connection = await AssetLibrary.connect(context);
  const pack = connection.forInstance(12);
  const unsubscribe = pack.onChange(() => console.log("Refresh previews"));
  try {
    await connection.forPack(42).getSignalIcon({type: "virtual", name: "signal-A"});
    await pack.getSignalIcon({type: "asteroid-chunk", name: "metallic-asteroid-chunk"});
    await pack.getSignalIcon({name: "iron-plate", quality: "legendary"});
    const inventory = await pack.getInventory(["item", "quality"] as const);
    for (const {category, type, name, source, digest} of inventory) {
      console.log(category, digest, await pack.getIcon({type, name, source}));
    }
    return await preview(pack);
  } finally {
    unsubscribe();
    await connection.close();
  }
}

export async function offline(metadata: unknown, spritesheet: Buffer) {
  const standard = await AssetLibrary.openStandard({metadata, spritesheet, tolerant: true});
  for (const {type, name} of await standard.listIcons("item")) {
    await standard.getIcon({type, name, source: "auto"});
  }
  const roots = {base: "/game/data/base"};
  const sources = await AssetLibrary.openSources(roots);
  try {
    await sources.getTexture("__base__/graphics/icons/iron-plate.png");
  } finally {
    await sources.close();
  }
  const target = {directory: "./catalog", packId: 42, revision: "example"};
  await AssetLibrary.build({
    ...target, roots, defines: {prototypes: {item: {item: 0}}},
    prototypes: {item: {"iron-plate": {icon: "__base__/graphics/icons/iron-plate.png"}}},
  });
  return preview(await AssetLibrary.openCatalog(target));
}

declare const pack: AssetPack;
// @ts-expect-error A concrete lookup and a category lookup are mutually exclusive.
pack.getIcon({type: "item", category: "item", name: "gear"});
// @ts-expect-error A name alone does not identify a prototype.
pack.getIcon({name: "gear"});
// @ts-expect-error Original textures are only available through openSources.
pack.getIcon({type: "item", name: "gear", source: "original"});
