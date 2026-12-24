// Where the parts of a train are, in tiles from the position at which the game draws it, and which way each one points.
import {along, tilt, upright} from "./ramps.js";
import {camera} from "./sheets.js";

// Wheels are drawn this much above their joint when a train points east or west, and not at all when it points north or
// south. The definitions don't say it. It was measured in the game.
const wheelLift = 0.25;

export function vector(value, size) {
  const list = Array.isArray(value) ? value : [value?.x, value?.y, value?.z].slice(0, size);
  return list.length === size && list.every(Number.isFinite) ? list : undefined;
}

// Which way is forward on the screen. The places of wheels and cannons between the four main directions aren't known.
const directions = new Map([[0, [0, -1]], [0.25, [1, 0]], [0.5, [0, 1]], [0.75, [-1, 0]]]);
const forwardTo = orientation => directions.get(orientation % 1);

// Both pairs of wheels, the front first. They are at the joints, and the front ones look backwards.
export function wheelPlaces({joint_distance: joints}, {orientation, slope, wheels}) {
  if (!Number.isFinite(joints) || joints <= 0) return "invalid-geometry";
  const forward = forwardTo(orientation);
  if (!forward) return "unsupported-heading";
  if (slope && !wheels) return "missing-wheel-slopes";
  const [x, y] = forward;
  return [1, -1].map((side, i) => {
    const reach = side * joints / 2 * along(slope), own = wheels?.[i] ?? {slope: 0, height: 0};
    return {orientation: side > 0 ? (orientation + 0.5) % 1 : orientation, slope: -side * own.slope,
      offset: [x * reach, y * reach * upright - own.height - (x ? wheelLift : 0)]};
  });
}

// The cannon points forward and rests, with its barrel pulled back. Both parts tilt around the mount.
export function cannonPlaces(prototype, {orientation, slope}, barrel) {
  const {cannon_base_shift_when_horizontal: across = 0, cannon_base_shift_when_vertical: up = 0, cannon_base_height: height = 0,
    cannon_barrel_recoil_shiftings: recoil, cannon_parking_frame_count: parked = 0} = prototype;
  if (barrel && prototype.cannon_barrel_recoil_shiftings_load_correction_matrix) return "unsupported-transform";
  // To the right, forward and up.
  const pulled = barrel && recoil !== undefined ? vector(recoil?.[parked], 3) : [0, 0, 0];
  if (![across, up, height].every(Number.isFinite) || !pulled) return "invalid-transform";
  const forward = forwardTo(orientation);
  if (!forward) return "unsupported-heading";
  const [x, y] = forward, [right, ahead, above] = pulled, sin = Math.sin(tilt(slope)), cos = Math.cos(tilt(slope));
  const along = (x ? across : up) + ahead, high = height + above, reach = along * cos - high * sin, lift = along * sin + high * cos;
  return [{orientation, slope, offset: [x * reach - y * right, (y * reach + x * right - lift) * camera]}];
}
