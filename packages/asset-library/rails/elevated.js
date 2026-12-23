// Pure picture rules for elevated rails. Both this module and the
// frame tables it describes can be served statically. No service or DOM.
export const elevatedRuleVersion = 1;

const straight = "elevated-straight-rail";
const half = "elevated-half-diagonal-rail";
const curveA = "elevated-curved-rail-a";
const curveB = "elevated-curved-rail-b";
const compass = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

function requireLayout(valid, message) {
  if (!valid) throw new RangeError("Unsupported rail layout: " + message);
}

function deckHeading(type, d) {
  return Number.isInteger(d) && d >= 0 && d % 2 === 0 &&
    ((type === straight || type === half) ? d < 8 : (type === curveA || type === curveB) && d < 16);
}

export function transitionDirection(type, direction) {
  if (!Number.isInteger(direction) || direction < 0 || direction > 15) return;
  if (type === "rail-support") return direction % 8;
  if (type === "rail-ramp" && direction % 4 === 0) return direction;
}

// 'frame' maps a sheet and one-based spatial column to the consumer's
// reusable frames. These columns are segments, never random variations.
export function deckPictures(type, direction, prototype, frame) {
  requireLayout(deckHeading(type, direction), "deck direction");
  const {pictures, fence_pictures: fences} = prototype;
  const order = pictures.render_layers;
  const key = compass[direction / 2], body = pictures[key];
  requireLayout(order?.stone_path_lower === "elevated-rail-stone-path-lower" &&
    order.stone_path === "elevated-rail-stone-path" && order.screw === "elevated-rail-screw" &&
    order.metal === "elevated-rail-metal" && order.front_end === "elevated-rail-above-metal" &&
    order.back_end === "elevated-rail-above-metal", "deck layers");
  requireLayout(body?.metals?.variation_count === 1 && !body.ties, "deck body");
  const count = fences?.segment_count / 2;
  requireLayout(count === (type === straight ? 1 : 2), "fence segments");
  const sides = [fences.side_A, fences.side_B].map((side, sideIndex) =>
    Array.from({length: count}, (_, i) => {
      function pair(end1) {
        const sheets = end1 ? [side.ends[end1 - 1], side.ends_upper[end1 - 1]] : [side.fence, side.fence_upper];
        return sheets.map(sheet => {
          requireLayout(sheet?.[key], "missing fence strip");
          const strip = frame(sheet[key], i + 1, count);
          requireLayout(Array.isArray(strip) && strip.length === 1, "expected one frame per fence strip");
          return strip;
        });
      }
      const end = i || (count === 1 && direction >= 4) ? 2 : 4;
      const part = {body: pair(), end: pair(end)};
      if (count === 1) {
        part.opposite = pair(6 - end);
        if (direction % 4 === 0) {
          part.short = pair(end - 1);
          part.shortOpposite = pair(5 - end);
        }
      }
      if (type === curveB && sideIndex === 0 && i === Number(direction % 4 === 0)) {
        part.short = pair(i ? 1 : 3);
      }
      return part;
    }));
  const layers = ["stone_path_background", "stone_path", "backplates", "metals"].map(role => {
    requireLayout(body[role], "missing " + role);
    return frame(body[role], 1, 1);
  });
  return {sides, layers};
}

// 'render' returns two lists of frame handles, below and strictly above
// cutY respectively. Cut in entity space before transparent border removal.
// The caller owns the pixels, resolution, padding, packing and image cache.
export async function transitionPictures(type, direction, prototype, render) {
  const d = transitionDirection(type, direction);
  requireLayout(d !== undefined, "transition direction");
  const draw = (sprites, index = 0, offset = [0, 0], cutY, columns = 1) => {
    const layers = sprites.filter(s => !s.draw_as_shadow);
    requireLayout(layers.length, "empty visible layers");
    return render({layers, index, offset, cutY, columns});
  };
  if (type === "rail-support") {
    const layers = prototype.graphics_set?.structure?.layers;
    requireLayout(layers?.filter(s => !s.draw_as_shadow).every(s => s.direction_count === 8 && s.back_equals_front),
      "support headings");
    const [object] = await draw(layers, d);
    requireLayout(object.length, "empty support");
    return {type, object};
  }
  const {pictures: q, fence_pictures: fences} = prototype;
  const a = q.render_layers, b = q.secondary_render_layers;
  requireLayout(a?.stone_path === "rail-screw" && a.tie === "object" && a.front_end === "rail-metal" &&
    a.back_end === "elevated-rail-screw" && b?.stone_path === "elevated-rail-stone-path" &&
    b.metal === "elevated-higher-object", "ramp layers");
  const key = compass[d / 2], body = q[key], cut = q.slice_origin?.[key]?.[1];
  requireLayout(cut == null || Number.isFinite(cut), "ramp slice");
  const [x, y] = [[0, -8], [8, 0], [0, 8], [-8, 0]][d / 4];
  const ends = [[0 - x, 0 - y, (d + 8) % 16, 0], [x, y, d, 1]];
  const [path, upper] = await draw([body.stone_path], 0, undefined, cut);
  const [base] = await draw([body.ties]);
  const variants = {};
  for (const end of [2, 4]) {
    // Horizontal ramps put side A behind even the lowest carriage and
    // both slices of side B in front of even the highest carriage.
    const sides = [fences.side_A, fences.side_B].map(side => side.ends[end - 1][key]);
    const [rear] = x ? await draw(sides.splice(0, 1)) : [[]];
    const [lower, high] = await draw(sides, 0, undefined, cut);
    requireLayout(lower.length, "empty ramp fence");
    variants[end] = x ? {object: base, high: [], rear: [...upper, ...rear], near: [...lower, ...high]} :
      {object: [...lower, ...base], high};
  }
  const [front] = await draw(q.front_rail_endings.sheets, ends[0][2], ends[0].slice(0, 2), undefined, 16);
  const [back] = await draw(q.back_rail_endings.sheets, d, ends[1].slice(0, 2), undefined, 16);
  requireLayout(path.length && front.length && back.length, "empty ramp path or endings");
  return {type, ends, path, upper, fences: variants, front, back};
}

function known(connected) {
  return connected?.length === 2 && typeof connected[0] === "boolean" && typeof connected[1] === "boolean";
}

// Topology is final even on the first draw. Earlier neighbours affect
// fence continuity only. Never put buffers at physically connected ends.
function fenceConnections(connected, options) {
  if (!known(connected)) return;
  if (options === undefined || options?.mode === "settled") return connected;
  if (options?.mode !== "first-draw") return;
  const {earlier} = options;
  if (!Array.isArray(earlier) || !known(earlier) || !Array.isArray(connected)) return;
  if ((earlier[0] && !connected[0]) || (earlier[1] && !connected[1])) return;
  return earlier;
}

export function rampFenceEnd(connected, options) {
  const visible = fenceConnections(connected, options);
  if (visible) return visible[1] ? 2 : 4;
}

export function selectTransition(state, connected, options = undefined) {
  if (state.type === "rail-support") return {object: state.object};
  if (state.type !== "rail-ramp") return;
  const end = rampFenceEnd(connected, options);
  if (end === undefined) return;
  const [downhill, uphill] = connected;
  const fences = state.fences[end];
  return {path: state.path, upper: fences.rear ? [] : state.upper, ...fences,
    front: downhill ? [] : state.front, back: uphill ? [] : state.back};
}

function axes(d) {
  const [x, y] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d >> 2];
  const sign = d % 4 === 0 ? 1 : -1;
  return [x, y, y * sign, -x * sign];
}

// Both modes query the full same-layer neighbourhood. Earlier connections
// change the strips at the ends, not the presence of a crossing or fork.
export function fenceSections(type, d, connected, has, options = undefined) {
  if (!deckHeading(type, d) || typeof has !== "function") return;
  const visible = fenceConnections(connected, options);
  if (!visible) return;
  let complete = true;
  const sections = sectionsFor(type, d, visible, (...args) => {
    const present = has(...args);
    if (typeof present !== "boolean") complete = false;
    return present;
  });
  return complete ? sections : undefined;
}

function sectionsFor(type, d, connected, has) {
  const firstFront = type === half ? d !== 0 : d % 4 === 2;
  const [first, last] = firstFront ? connected : [connected[1], connected[0]];
  const earlier = d === 0 || d === 6 ? 0 : 1;
  const run = connected.every(Boolean) ? ["body"] : connected[earlier] ? ["end"] : connected.some(Boolean) ? ["opposite"] : [];
  const base = type === straight ? run :
    [first ? "body" : "end", last ? "body" : "end"];
  const sides = [base, base];
  const [x, y, dx, dy] = axes(d);
  if (type === curveA && (has(curveA, 0, 0, d ^ 2) || has(straight, -x, -y, d & 4))) sides[0] = [];
  if (type === curveB) {
    if (has(straight, -2 * dx, -2 * dy, d & 4)) sides[0] = [];
    else if (has(straight, -2 * (dx + x), -2 * (dy + y), d & 4))
      sides[0] = d % 4 === 0 ? ["end", "short"] : ["short", "end"];
    else if (has(curveA, -2 * dx - 5 * x, -2 * dy - 5 * y, d ^ 2)) sides[0] = ["end", "end"];
  }
  if (type === straight && d % 4 === 0) {
    for (const offset of [-2, 0, 2]) {
      if (has(straight, d ? offset : 0, d ? 0 : offset, (d + 4) % 8)) {
        if (!offset || !connected[offset > 0 ? earlier : 1 - earlier]) return [[], []];
        const cap = offset > 0 ? "short" : "shortOpposite";
        return [[cap], [cap]];
      }
      if (offset && has(straight, d ? 0 : offset, d ? offset : 0, d)) sides[Number(offset > 0)] = [];
    }
    for (const dir of [d, d + 2, d + 8, d + 10]) {
      const [ax, ay, sx, sy] = axes(dir);
      const side = Number((sx || sy) > 0);
      for (const distance of [-1, 1, 3]) {
        if (has(curveA, -distance * ax, -distance * ay, dir)) sides[side] = [];
      }
      // When the through track extends alongside the second curve,
      // its shortened fence owns the inner edge of the turnout.
      if (has(curveA, -5 * ax, -5 * ay, dir) && has(curveB, 2 * sx, 2 * sy, dir)) {
        const negative = (ax || ay) < 0;
        sides[side] = connected[negative ? earlier : 1 - earlier] ? [negative ? "short" : "shortOpposite"] : [];
      }
    }
  }
  return sides;
}

function singleFrame(strip) {
  return Array.isArray(strip) && strip.length === 1 && strip[0] != null;
}

export function selectDeck(state, type, d, connected, has, options = undefined) {
  const parts = fenceSections(type, d, connected, has, options);
  if (!parts || !Array.isArray(state?.layers) || state.layers.length !== 4) return;
  for (const layer of state.layers) if (!singleFrame(layer)) return;
  const a = type === curveA, b = type === curveB;
  const normal = [], near = [];
  for (const side of (a || b) && (d === 4 || d === 14) ? [1, 0] : [0, 1]) {
    const split = type === straight ? d === 0 : side === 1 && (d === 0 || d === 2);
    const reverse = b && side === 1 && d === 0;
    const separate = reverse || a && d === 4 && parts[side].every(part => part === "body");
    const delayed = [];
    for (const [i, part] of parts[side].entries()) {
      const pair = state.sides?.[side]?.[i]?.[part];
      if (!Array.isArray(pair) || pair.length !== 2 || !singleFrame(pair[0]) || !singleFrame(pair[1])) return;
      const [[lower], [upper]] = pair;
      const front = b && (side === 1 ? d === 2 && i === 1 : (d === 8 && i === 0) || (d === 10 && i === 1));
      if (reverse && i === 1) normal.splice(normal.length - 1, 0, lower);
      else (front ? near : normal).push(lower);
      (split || front ? near : separate ? delayed : normal).push(upper);
    }
    normal.push(...delayed);
  }
  const [foundation, structure, plates, metals] = state.layers;
  return {foundation, structure, plates, metals, fence: normal, foreground: near};
}
