// Which cell of a sheet shows a direction. Trains, cars, tanks and turrets have such sheets.
import {crop, natural, positive} from "../machines/frames.js";

// Factorio's camera looks down at 45 degrees, so what points north looks shorter by this factor.
export const camera = Math.SQRT1_2;

// The cells of a direction are beside each other, one for each frame. Stripes also stand beside each other until every
// frame has its column, and the next ones continue below with further directions.
function stripeCell({stripes, width, height, direction_count: directions}, direction, frame, frames) {
  if (!Array.isArray(stripes)) return "invalid-stripes";
  let columns = 0, first = 0, rows, found;
  for (const stripe of stripes) {
    const {filename, width_in_frames: wide, height_in_frames: high = directions, x = 0, y = 0} = stripe ?? {};
    if (typeof filename !== "string" || !filename || !positive(wide) || !positive(high) || !natural(x) || !natural(y) ||
        columns && high !== rows) return "invalid-stripes";
    rows = high;
    if (frame >= columns && frame < columns + wide && direction >= first && direction < first + high) {
      found = {filename, region: {left: x + (frame - columns) * width, top: y + (direction - first) * height, width, height}};
    }
    columns += wide;
    if (columns > frames) return "invalid-stripes";
    if (columns === frames) {
      columns = 0;
      first += rows;
    }
  }
  return found && !columns && first === directions ? found : "invalid-stripes";
}

// The file and region of one direction, or the reason why they aren't known.
export function rotatedCell(sprite, direction, frame = 0) {
  const {direction_count: directions, frame_count: frames = 1, size, stripes, filenames, slice} = sprite;
  if (!positive(directions) || !positive(frames)) return "invalid-geometry";
  if (!natural(direction) || direction >= directions || !natural(frame) || frame >= frames) return "invalid-frame";
  if (sprite.counterclockwise || sprite.frames) return "unsupported-layout";
  if (stripes !== undefined) {
    if (sprite.filename || filenames) return "unsupported-layout";
    const [width, height] = Array.isArray(size) ? size : [size, size];
    const cell = {...sprite, width: sprite.width ?? width, height: sprite.height ?? height};
    if (!positive(cell.width) || !positive(cell.height) || size !== undefined && (cell.width !== width || cell.height !== height)) {
      return "invalid-geometry";
    }
    return stripeCell(cell, direction, frame, frames);
  }
  if (filenames && slice !== undefined && slice !== sprite.line_length) return "unsupported-files";
  const found = crop({...sprite, frame_count: directions * frames, frame_sequence: undefined, run_mode: undefined,
    repeat_count: undefined, slice: undefined}, direction * frames + frame);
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
