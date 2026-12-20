# @solarcloud7/graphics-catalog

Read Factorio icon sheets by prototype type and name from Node.js 24 or newer. This ES module works independently of the optional Clusterio Graphics plugin.

```js
import {openCatalog} from "@solarcloud7/graphics-catalog";

const reader = await openCatalog("./catalog", {packId: 42, revision: "export-1"});
const icon = reader.getIcon("item", "iron-plate");
if (icon) console.log(icon.width, icon.height, icon.png.length);
```

Supply a directory containing `catalog.json` and its PNG sheets from `@solarcloud7/graphics-exporter`. Use the matching numeric pack ID and revision string. Pass a trusted `fingerprint` as well to pin a particular build. Missing icons return `undefined`. An open reader keeps its decoded snapshot until you replace it.

Use `@solarcloud7/graphics-catalog/core` for standalone pixel digests and legacy crops. The optional plugin coordinates exports between Clusterio hosts and controllers. This package includes no game data.
