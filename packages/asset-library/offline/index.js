// Trusted local tooling only. The ordinary reader never imports this entry point.
export {categories, createVerified, factorioBuild, resolveVerified, withArchives} from "./definitions.js";
export {artwork, color, composite, layoutIcon} from "../images/layers.js";
/** @internal Shared with our own service, which can't import that file directly. They can change in any version. */
export {layerRole, sheetCell, sheetOf} from "../images/layers.js";
export {isModRoot, texturePath} from "./sources.js";
export {textureSize} from "../images/image.js";
export {iconLimit, limits} from "../reader/internal.js";
