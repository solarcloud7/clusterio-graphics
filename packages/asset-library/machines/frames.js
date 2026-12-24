// Which cell of its sheets an animation shows at one step, following Factorio's AnimationParameters.
import {sheetCell, sheetOf} from "../images/layers.js";

export const natural = value => Number.isSafeInteger(value) && value >= 0;
export const positive = value => natural(value) && value > 0;

function stripeCell(stripes, index, {width, height}) {
  if (!Array.isArray(stripes)) return;
  let cell = index;
  for (const stripe of stripes) {
    const {filename, width_in_frames: columns, height_in_frames: rows, x = 0, y = 0} = stripe ?? {};
    if (!positive(columns) || !positive(rows) || !natural(x) || !natural(y) || typeof filename !== "string" || !filename) return;
    if (cell < columns * rows) return {filename, ...sheetCell({x, y, width, height}, cell, columns)};
    cell -= columns * rows;
  }
}

// A picture that Factorio doesn't animate. It ignores what a mod left there from an animation.
export function still({frame_count, frame_sequence, run_mode, repeat_count, ...sprite}) {
  return {sprite, frame: 0};
}

// A sequence lists one-based cells of the sheet. `run_mode` plays it, and `repeat_count` plays the result again.
// The cycle then starts over, so a layer with a short cycle keeps up with a longer one.
function cycle({frame_count: count = 1, frame_sequence: sequence, run_mode: mode = "forward", repeat_count: repeats = 1}, step) {
  if (!positive(count)) return "invalid-geometry";
  if (sequence !== undefined && (!Array.isArray(sequence) || !sequence.length ||
      !sequence.every(cell => positive(cell) && cell <= count))) return "invalid-sequence";
  if (!positive(repeats) || !["forward", "backward", "forward-then-backward"].includes(mode)) return "invalid-animation";
  const length = sequence?.length ?? count;
  const bounce = mode === "forward-then-backward" && length > 1;
  // Factorio's documentation leaves open whether the way back is repeated too.
  if (bounce && repeats > 1) return "unsupported-repeat";
  const once = bounce ? 2 * length - 2 : length;
  let position = step % once;
  if (mode === "backward") position = length - 1 - position;
  else if (position >= length) position = once - position;
  return {index: sequence ? sequence[position] - 1 : position, frames: once * repeats, count};
}

// Returns the file and rectangle of one step, or the reason why they aren't known.
export function crop(sprite, step) {
  const played = cycle(sprite, step);
  if (typeof played === "string") return played;
  const {index, frames, count} = played, sheet = sheetOf(sprite), {size} = sprite;
  // Factorio doesn't say which one wins when a size contradicts a width or height.
  const [width, height] = Array.isArray(size) ? size : [size, size];
  if (size !== undefined && (width !== sheet.width || height !== sheet.height)) return "invalid-geometry";
  const columns = sprite.line_length || count;
  if (![sheet.width, sheet.height, columns].every(positive)) return "invalid-geometry";
  const found = (filename, {left: x, top: y, width, height}) => natural(x + width) && natural(y + height)
    ? {filename, frame: index, frames, rect: {x, y, width, height}} : "invalid-geometry";
  if (sprite.stripes !== undefined) {
    if (sprite.filename || sprite.filenames) return "unsupported-layout";
    const cell = stripeCell(sprite.stripes, index, sheet);
    return cell ? found(cell.filename, cell) : "invalid-stripes";
  }
  let {filename} = sprite, cell = index;
  if (sprite.filenames !== undefined) {
    // Every file holds the same number of lines and starts at the same corner.
    const {filenames, lines_per_file: lines} = sprite, slice = sprite.slice ?? count;
    if (filename !== undefined || !Array.isArray(filenames) || !positive(lines) || slice !== count) return "unsupported-files";
    filename = filenames[Math.floor(cell / (columns * lines))];
    cell %= columns * lines;
  }
  if (typeof filename !== "string" || !filename) return "missing-file";
  if (!natural(sheet.x) || !natural(sheet.y)) return "invalid-origin";
  return found(filename, sheetCell(sheet, cell, columns));
}
