# @solarcloud7/graphics-exporter

Build icon sheets and read original PNG textures on Node.js 24 or newer. This ES module runs offline. The optional Clusterio Graphics plugin handles host selection and transport.

```js
import {readFile} from "node:fs/promises";
import {buildCatalog} from "@solarcloud7/graphics-exporter";
import {openSources} from "@solarcloud7/graphics-exporter/sources";

const load = async path => JSON.parse(await readFile(path, "utf8"));
const sources = openSources({base: "/game/data/base", core: "/game/data/core"});
try {
  await buildCatalog({
    directory: "./catalog", packId: 42, revision: "export-1",
    defines: await load("defines.json"), prototypes: await load("prototypes.json"),
    readTexture: sources.readTexture,
  });
} finally {
  await sources.close();
}
```

Use matching exported definitions and prototypes. Supply trusted absolute roots for every referenced mod, including built-ins. Roots can be directories or versioned mod ZIP files. Read the resulting `catalog.json` and PNG sheets with `@solarcloud7/graphics-catalog`. For animation frames, use `sources.readTexture(layer.filename)` before closing the source to get the complete PNG.

Install on the target platform for Sharp's native dependencies. This package includes no game data.
