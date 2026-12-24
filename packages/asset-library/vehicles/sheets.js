// Which cell of a train's sheet shows a direction.
import {crop, natural, positive, still} from "../machines/frames.js";

// Factorio's camera looks down at 45 degrees, so what points north looks shorter by this factor.
export const camera = Math.SQRT1_2;

// The file and region of one direction in a RotatedSprite, or the reason why they aren't known.
export function rotatedCell(sprite, direction) {
  const {direction_count: directions} = sprite;
  if (!positive(directions)) return "invalid-geometry";
  if (!natural(direction) || direction >= directions) return "invalid-frame";
  if (sprite.counterclockwise || sprite.frames || sprite.stripes) return "unsupported-layout";
  // Without a line length all directions are in one row. That is only so for a RotatedSprite, not for an animation, whose
  // other fields mean nothing here.
  const found = crop({...still(sprite).sprite, frame_count: directions, slice: undefined}, direction);
  return typeof found === "string" ? found : {filename: found.filename, region: found.region};
}

// Which direction of the sheet shows something that points to `orientation` on the map. The sheet turns in equal steps
// around the object itself, and the camera makes those steps unequal on the screen.
// The game cuts the result off instead of rounding it. That was seen for one heading, a wagon on a diagonal rail.
export function facing({direction_count: directions, back_equals_front: half, apply_projection: projected = true}, orientation) {
  const angle = 2 * Math.PI * orientation;
  const turn = projected ? Math.atan2(Math.sin(angle) * camera, Math.cos(angle)) / (2 * Math.PI) + 1 : orientation;
  // A sheet whose back looks like its front has the pictures of half a turn. The small part undoes
  // rounding, such as 0.29 * 100 being less than 29.
  return Math.floor(turn % 1 * directions * (half ? 2 : 1) + 1e-6) % directions;
}
