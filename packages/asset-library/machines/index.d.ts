import type {layerRoles, LayerRole} from "../pipes/index.js";

/** Why a known part is not in the requested picture. A role means that `roles` didn't ask for it. */
export const exclusionReasons: readonly [...typeof layerRoles, "activity", "connections", "direction", "fluid", "fog-mask",
  "frozen", "ground-effect", "icon", "ignored", "interface", "light-source", "modules", "named-visual", "night", "orientation", "reflection",
  "state", "transition", "variation", "water"];
export type ExclusionReason = (typeof exclusionReasons)[number];

/** Why a part that is or could be in the picture can't be selected. */
export const gapReasons: readonly ["ambiguous-empty-style", "empty-layers", "invalid-animation", "invalid-crane",
  "invalid-direction", "invalid-door", "invalid-flag", "invalid-frame", "invalid-geometry", "invalid-options", "invalid-order", "invalid-origin",
  "invalid-resolution", "invalid-roles", "invalid-sequence", "invalid-state", "invalid-stripes", "invalid-tint",
  "invalid-transform", "invalid-visuals", "invalid-waypoint", "missing-body", "missing-direction", "missing-file",
  "missing-graphics", "unknown-option", "unsupported-artwork", "unsupported-crane-geometry", "unsupported-effect", "unsupported-files",
  "unsupported-group", "unsupported-layer", "unsupported-layout", "unsupported-render-layer", "unsupported-repeat", "unsupported-visual"];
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

export interface MachineOptions {
  direction?: 0 | 4 | 8 | 12;
  /** Output pixels per tile divided by 32. Defaults to 2. */
  resolution?: number;
  /** Steps since the start of the animation, from 0. Each layer starts over after its own `frames`. */
  frame?: number;
  /** Visual state name. Defaults to the first declared state. */
  state?: string;
  /** Select the active base animation. Activity-only effects are excluded in either mode. */
  active?: boolean;
  /** Zero-based stopped drill waypoint. */
  waypoint?: number;
  wet?: boolean;
  /** Request the authored flipped graphics set. Never reflects pixels. */
  flipped?: boolean;
  /** Names of optional working visuals enabled by the application. */
  enabledVisuals?: readonly string[];
  /** What to return as layers. Defaults to `["body", "glow"]`, the ordinary artwork. The others are listed in `excluded`. */
  roles?: readonly LayerRole[];
}

export interface MachineLayer {
  /** Where the definition is in the prototype, such as `graphics_set.animation.north.layers[0]`. */
  path: string;
  role: LayerRole;
  filename: string;
  /** Zero-based physical cell across the sheet set. Rect is local to filename. */
  frame: number;
  rect: {x: number; y: number; width: number; height: number};
  /** How many steps the layer has before it starts over. 1 for a part that doesn't move with `frame`. */
  frames: number;
  /** Factorio's `animation_speed`. How fast a machine really moves also depends on other values of its prototype and the game. */
  animationSpeed: number;
  scale: number;
  /** Combined centre offset in tiles. */
  shift: [number, number];
  /** Output rectangle in pixels relative to the entity origin. */
  x: number;
  y: number;
  width: number;
  height: number;
  renderLayer: RenderLayer;
  secondaryDrawOrder: number;
  /** Factorio's blend mode. Always "normal" for a body or shadow. */
  blend: string;
  /** Red, green, blue and alpha from 0 to 1. */
  tint: readonly [number, number, number, number];
  tintAsOverlay: boolean;
  runtimeTint: boolean;
  recipeTint?: string;
  applyTint?: string;
}

export interface MachinePicture {
  /** From back to front. */
  layers: MachineLayer[];
  bounds: {width: number; height: number; anchorX: number; anchorY: number} | null;
  gaps: {path: string; reason: GapReason}[];
  excluded: {path: string; reason: ExclusionReason}[];
}

export declare function machinePicture(prototype: Record<string, unknown>, options?: MachineOptions): MachinePicture;
