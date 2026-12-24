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

// One tile forward on the screen.
const ahead = orientation => [Math.sin(2 * Math.PI * orientation), -Math.cos(2 * Math.PI * orientation)];

// A point in front of the middle of a train. While the train turns, it follows an ellipse, `across` wide and `up` high.
function around(orientation, across, up) {
  const [x, y] = ahead(orientation);
  if (Math.abs(x) < 1e-6) return [0, up * Math.sign(y)];
  if (Math.abs(y) < 1e-6) return [across * Math.sign(x), 0];
  const reach = Math.sign(across) / Math.hypot(x / across, y / up);
  return [x * reach, y * reach];
}

// Both pairs of wheels, the front first. They are at the joints, and the front ones look backwards.
export function wheelPlaces({joint_distance: joints}, {orientation, slope, wheels}) {
  if (!Number.isFinite(joints) || joints <= 0) return "invalid-geometry";
  if (slope && !wheels) return "missing-wheel-slopes";
  return [1, -1].map((side, i) => {
    const reach = side * joints / 2 * along(slope), [x, y] = around(orientation, reach, reach * upright);
    const own = wheels?.[i] ?? {slope: 0, height: 0};
    return {orientation: side > 0 ? (orientation + 0.5) % 1 : orientation, slope: -side * own.slope,
      offset: [x, y - own.height - wheelLift * Math.abs(ahead(orientation)[0])]};
  });
}

// The cannon points forward and rests, with its barrel pulled back. Both parts turn and tilt around the mount.
export function cannonPlaces(prototype, {orientation, slope}, barrel) {
  const {cannon_base_shift_when_horizontal: across = 0, cannon_base_shift_when_vertical: up = 0, cannon_base_height: height = 0,
    cannon_barrel_recoil_shiftings: recoil, cannon_parking_frame_count: parked = 0} = prototype;
  if (barrel && prototype.cannon_barrel_recoil_shiftings_load_correction_matrix) return "unsupported-transform";
  // To the right, forward and up.
  const pulled = barrel && recoil !== undefined ? vector(recoil?.[parked], 3) : [0, 0, 0];
  if (![across, up, height].every(Number.isFinite) || !pulled) return "invalid-transform";
  const [right, forward, above] = pulled, sin = Math.sin(tilt(slope)), cos = Math.cos(tilt(slope)), high = height + above;
  const [x, y] = ahead(orientation), mount = Math.abs(x) > Math.abs(y) ? across : up;
  const wide = (across + forward) * cos - high * sin, long = ((up + forward) * cos - high * sin) * camera;
  // Nothing sensible is between a mount in front and one behind.
  if (Math.sign(wide) !== Math.sign(long) && Math.min(Math.abs(x), Math.abs(y)) > 1e-6) return "invalid-transform";
  const place = around(orientation, wide, long);
  const lift = ((mount + forward) * sin + high * cos) * camera;
  return [{orientation, slope, offset: [place[0] - right * y, place[1] + right * x * camera - lift]}];
}
