// How a train stands on a ramp. A slope is the height that the track gains for each tile of its length, as in
// `LuaEntity.draw_data`, and positive when the front is higher.

// The camera also shortens heights, so this is the real sine of the angle.
const sine = slope => Math.SQRT2 * slope;
// How much of its length a train keeps on the ground.
export const along = slope => Math.sqrt(1 - sine(slope) ** 2);
// The angle by which the game chooses a picture and tilts a cannon.
export const tilt = slope => Math.atan(sine(slope));
export const validSlope = slope => Number.isFinite(slope) && Math.abs(sine(slope)) < 1;

// Two wheels are this much closer together on the screen when a train points north or south.
export const upright = Math.sqrt(3) / 2;

// A rail ramp climbs 3 tiles over a length of 14, along a half wave of a cosine. The definitions don't say it. It was
// measured from the height and slope of trains in the game.
const height = 3, length = 14;
const ground = x => height / 2 * (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, x / length))));
const place = y => Math.acos(1 - 2 * y / height) * length / Math.PI;
function slopeAt(x) {
  if (x <= 0 || x >= length) return 0;
  const steep = height / 2 * Math.PI / length * Math.sin(Math.PI * x / length);
  return steep / Math.sqrt(1 + 2 * steep ** 2);
}

// The slope and relative height of both wheels of a carriage on a rail ramp, the front first. Undefined if the values
// don't belong to a carriage there.
export function rampWheels({joint_distance: joints}, {orientation, slope, height: middle}) {
  const heading = orientation * 4;
  if (!Number.isInteger(heading) || !validSlope(slope) || !Number.isFinite(middle) || !(joints > 0)) return;
  if (!slope) return [{slope: 0, height: 0}, {slope: 0, height: 0}];
  const up = Math.sign(slope), half = joints / 2 * along(slope);
  const ends = [1, -1].map(side => ({side, y: middle + side * joints / 2 * slope}));
  if (ends.some(({y}) => y < -0.001 || y > height + 0.001)) return;
  // The curve is flat at both ends of the ramp, so only the end of the carriage nearer to its middle says where it is.
  const [end] = ends.toSorted((a, b) => Math.abs(a.y - height / 2) - Math.abs(b.y - height / 2));
  // In the direction in which the ramp climbs.
  const centre = place(end.y) - end.side * up * half;
  return ends.map(({side}) => {
    const x = centre + side * up * half * (heading % 2 ? 1 : upright);
    return {slope: up * slopeAt(x) + 0, height: ground(x) - middle};
  });
}
