// The words that say why a part of a machine is not a layer. No other file lists them.
import {layerRoles} from "../pipes/index.js";

// Known parts that don't belong to the requested picture. The first ones are roles that weren't asked for.
export const exclusionReasons = Object.freeze([...layerRoles, "activity", "connections", "direction", "fluid",
  "fog-mask", "frozen", "ground-effect", "icon", "ignored", "interface", "light-source", "modules", "named-visual",
  "night", "orientation", "reflection", "state", "transition", "variation", "water"]);

// Parts that belong to the picture, or could, and that can't be selected. An application should tell somebody.
export const gapReasons = Object.freeze(["ambiguous-empty-style", "empty-layers", "invalid-animation",
  "invalid-connection", "invalid-connections", "invalid-crane", "invalid-direction", "invalid-door", "invalid-flag",
  "invalid-frame", "invalid-geometry", "invalid-options", "invalid-order", "invalid-origin",
  "invalid-pixels-per-tile", "invalid-roles", "invalid-sequence", "invalid-state", "invalid-stripes", "invalid-tint",
  "invalid-transform", "invalid-visuals", "invalid-waypoint", "missing-body", "missing-connection",
  "missing-direction", "missing-file", "missing-graphics", "missing-prototype", "unknown-connection", "unknown-option",
  "unsupported-artwork", "unsupported-connection", "unsupported-crane-geometry", "unsupported-effect",
  "unsupported-files", "unsupported-fluid", "unsupported-group", "unsupported-layer", "unsupported-layout",
  "unsupported-render-layer", "unsupported-repeat", "unsupported-visual"]);
