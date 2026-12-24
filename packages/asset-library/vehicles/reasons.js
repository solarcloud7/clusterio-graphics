// The words that say why a part of a vehicle is not a layer, beside those of machines.
import {gapReasons} from "../machines/reasons.js";

export {exclusionReasons} from "../machines/reasons.js";

export const vehicleGapReasons = Object.freeze([...gapReasons, "invalid-orientation", "invalid-slope", "missing-slope-art",
  "missing-wheel-slopes", "slope-out-of-range", "unsupported-heading", "unsupported-shadow"]);
