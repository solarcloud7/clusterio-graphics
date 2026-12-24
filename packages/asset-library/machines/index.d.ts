import type {LayerRole, layerRoles, LayerStyle, Region} from "../pipes/index.js";

/** Why a known part is not in the requested picture. A role means that `roles` didn't ask for it. */
export const exclusionReasons: readonly [...typeof layerRoles, "activity", "connections", "direction", "fluid",
  "fog-mask", "frozen", "ground-effect", "icon", "ignored", "interface", "light-source", "modules", "named-visual",
  "night", "orientation", "reflection", "state", "transition", "variation", "water"];
export type ExclusionReason = (typeof exclusionReasons)[number];

/** Why a part that is or could be in the picture can't be selected. Later versions can add reasons, so treat an unknown one as a gap too. */
export const gapReasons: readonly ["ambiguous-empty-style", "empty-layers", "invalid-animation", "invalid-connection",
  "invalid-connections", "invalid-crane", "invalid-direction", "invalid-door", "invalid-flag", "invalid-frame",
  "invalid-geometry", "invalid-options", "invalid-order", "invalid-origin", "invalid-pixels-per-tile",
  "invalid-roles", "invalid-sequence", "invalid-state", "invalid-stripes", "invalid-tint", "invalid-transform",
  "invalid-visuals", "invalid-waypoint", "missing-body", "missing-connection", "missing-direction", "missing-file",
  "missing-graphics", "missing-prototype", "unknown-connection", "unknown-option", "unsupported-artwork", "unsupported-connection",
  "unsupported-crane-geometry", "unsupported-effect", "unsupported-files", "unsupported-fluid", "unsupported-group",
  "unsupported-layer", "unsupported-layout", "unsupported-render-layer", "unsupported-repeat", "unsupported-visual"];
export type GapReason = (typeof gapReasons)[number];

/** Factorio's render layers from back to front, for an application that draws other things in between. */
export const renderLayers: readonly ["zero", "background-transitions", "under-tiles", "decals", "above-tiles",
  "ground-layer-1", "ground-layer-2", "ground-layer-3", "ground-layer-4", "ground-layer-5",
  "lower-radius-visualization", "radius-visualization", "transport-belt-integration", "resource", "building-smoke",
  "rail-stone-path-lower", "rail-stone-path", "rail-tie", "decorative", "ground-patch", "ground-patch-higher",
  "ground-patch-higher2", "rail-chain-signal-metal", "rail-screw", "rail-metal", "remnants", "floor",
  "transport-belt", "transport-belt-endings", "floor-mechanics-under-corpse", "corpse", "floor-mechanics", "item",
  "transport-belt-reader", "lower-object", "transport-belt-circuit-connector", "lower-object-above-shadow",
  "lower-object-overlay", "object-under", "object", "cargo-hatch", "higher-object-under", "higher-object-above",
  "train-stop-top", "item-in-inserter-hand", "above-inserters", "wires", "under-elevated",
  "elevated-rail-stone-path-lower", "elevated-rail-stone-path", "elevated-rail-tie", "elevated-rail-screw",
  "elevated-rail-metal", "elevated-rail-above-metal", "elevated-lower-object", "elevated-object",
  "elevated-higher-object", "fluid-visualization", "wires-above", "entity-info-icon", "entity-info-icon-above",
  "explosion", "projectile", "smoke", "air-object", "air-entity-info-icon", "light-effect", "selection-box",
  "higher-selection-box", "collision-selection-box", "arrow", "cursor"];
export type RenderLayer = (typeof renderLayers)[number];

/** One layer on a map. Every layer of a machine fits, and `{renderLayer: "object"}` is enough for a pipe. */
export interface MapPart {
  readonly layer: {readonly renderLayer: RenderLayer; readonly depth?: number; readonly secondaryDrawOrder?: number};
  /** The position of the entity in tiles, not that of the layer. */
  readonly x: number;
  readonly y: number;
}
/**
 * Sorts the parts of a map from back to front: `parts.sort(drawingOrder)`. It compares the render layer, the y of the
 * entity plus `depth`, its x, and the secondary order. Equal parts keep their order. It is for ordinary artwork.
 * The README says which of these steps are certain.
 */
export function drawingOrder(a: MapPart, b: MapPart): number;

/** The colors that a recipe or a module offers. */
export const recipeTints: readonly ["primary", "secondary", "tertiary", "quaternary"];
export type RecipeTint = (typeof recipeTints)[number];
/** Other sources of a color, such as the ore below a drill. */
export const applyTints: readonly ["resource-color", "input-fluid-base-color", "input-fluid-flow-color", "status", "visual-state-color"];
export type ApplyTint = (typeof applyTints)[number];

/**
 * What the application knows about a pipe connection: `connected` to a neighbour, `open`, or `unused`. Factorio takes a
 * fluid box away while the machine has no use for it, such as one that the recipe doesn't need or that of a drill on dry ore.
 */
export const connectionStates: readonly ["connected", "open", "unused"];
export type ConnectionState = (typeof connectionStates)[number];

/** A pipe connection after the entity was mirrored and turned. Positions are in tiles from the centre of the entity. */
export interface MachineConnection {
  /** The place of the definition in the prototype, such as `fluid_box.pipe_connections[0]`. It names the connection in the option. */
  path: string;
  /** An underground connection leads to a partner further away, on the same line. */
  type: "normal" | "underground";
  side: "north" | "east" | "south" | "west";
  /** The tile inside the entity. */
  position: [number, number];
  /** The next tile outside. A neighbour connects from there. */
  target: [number, number];
  /** What the option said. Undefined when it isn't known. */
  state?: ConnectionState;
}

export interface MachineOptions {
  direction?: 0 | 4 | 8 | 12;
  /** Defaults to 64, the size of most original pictures. */
  pixelsPerTile?: number;
  /** Steps since the start of the animation, from 0. Each layer starts over after its own `frames`. */
  frame?: number;
  /** Visual state name. Defaults to the first declared state. */
  state?: string;
  /** Select the active base animation. Activity-only effects are excluded in either mode. */
  active?: boolean;
  /** Zero-based stopped drill waypoint. */
  waypoint?: number;
  wet?: boolean;
  /** Request the flipped graphics set. Check that the prototype has one. A picture is never mirrored.
   *  With `connections`, a machine without such a set shows its ordinary one with mirrored connections, as in the game. */
  flipped?: boolean;
  /**
   * Adds the pipe ends and covers, and `connections` to the answer. Each key is the `path` of a connection. Pass `{}` to
   * learn them. One that is missing here and changes the picture is a gap. Storage tanks, underground pipes, pumps and
   * valves have a picture only with this option.
   */
  connections?: Readonly<Record<string, ConnectionState | undefined>>;
  /** Names of optional working visuals enabled by the application. */
  enabledVisuals?: readonly string[];
  /** What to return as layers. Defaults to `["body", "glow"]`, the ordinary artwork. The others are listed in `excluded`. */
  roles?: readonly LayerRole[];
}

export interface MachineLayer extends LayerStyle {
  /** The place of the definition in the prototype, such as `graphics_set.animation.north.layers[0]`. Not a file. */
  path: string;
  /** The game's own file that contains the picture, such as `__base__/graphics/entity/lab/lab.png`. */
  filename: string;
  /** What to cut out of that file, in its pixels. */
  region: Region;
  /** How many steps the layer has before it starts over. 1 for a part that doesn't move with the option `frame`. */
  frames: number;
  /** Factorio's `animation_speed`. How fast a machine really moves also depends on other values of its prototype and the game. */
  animationSpeed: number;
  /** Where to draw it: the top left corner in output pixels from the centre of the entity, and the size. */
  x: number;
  y: number;
  width: number;
  height: number;
  renderLayer: RenderLayer;
  secondaryDrawOrder: number;
  /**
   * Only with the option `connections`. What `drawingOrder` adds to the y of the entity, in tiles. A pipe cover
   * has the y of its own tile, and everything else has 0. The x is always that of the entity.
   */
  depth?: number;
  /** The `path` of the connection that this pipe end or cover belongs to. */
  connection?: string;
  tintAsOverlay: boolean;
  /** The color of the player or force. */
  runtimeTint: boolean;
  /** Which color of the recipe the game gives to this part. */
  recipeTint?: RecipeTint;
  /** Where the game takes another color for this part from. Never together with `recipeTint`. */
  applyTint?: ApplyTint;
  /** Which beacon tint of an installed module the game gives to this part. */
  moduleTint?: RecipeTint;
}

export interface MachinePicture {
  /**
   * `body` and `glow` are from back to front. Factorio doesn't document where it draws a shadow or light among them, so
   * decide that by the `role`.
   */
  layers: MachineLayer[];
  bounds: {width: number; height: number; anchorX: number; anchorY: number} | null;
  /** `path` is a place in the prototype, or the name of a refused option. */
  gaps: {path: string; reason: GapReason}[];
  excluded: {path: string; reason: ExclusionReason}[];
  /** Only with the option `connections`. */
  connections?: MachineConnection[];
}

/** The space that these layers take. Use it after leaving out some of them. */
export declare function pictureBounds(layers: readonly Pick<MachineLayer, "x" | "y" | "width" | "height">[]): MachinePicture["bounds"];
export declare function machinePicture(prototype: Record<string, unknown>, options?: MachineOptions): MachinePicture;
