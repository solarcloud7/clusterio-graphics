import type {ExclusionReason, GapReason, RenderLayer} from "../machines/index.js";
import type {LayerRole, LayerStyle, Region} from "../pipes/index.js";

export const vehicleRuleVersion: 1;
/** The types of prototypes that `vehiclePicture` reads. */
export const vehicleTypes: readonly ["locomotive", "cargo-wagon", "fluid-wagon", "artillery-wagon", "infinity-cargo-wagon"];
export type VehicleType = (typeof vehicleTypes)[number];

/** What a layer is. `mask` is the part of the body that gets the color of the train. */
export const vehicleParts: readonly ["wheels", "body", "mask", "cannon-barrel", "cannon-base", "lights"];
export type VehiclePart = (typeof vehicleParts)[number];

export {exclusionReasons} from "../machines/index.js";
/** Why something that is or could be in the picture can't be selected. Later versions can add reasons. */
export const vehicleGapReasons: readonly [...GapReason[], "invalid-orientation", "invalid-slope", "missing-slope-art",
  "missing-wheel-slopes", "slope-out-of-range", "unsupported-heading", "unsupported-shadow"];
export type VehicleGapReason = (typeof vehicleGapReasons)[number];

/** One pair of wheels on a ramp. */
export interface WheelState {
  /** The slope of the track below these wheels, in the unit and direction of the vehicle's own slope. */
  readonly slope: number;
  /** How much higher they are than the height at which the game draws the vehicle, in tiles. */
  readonly height: number;
}

export interface VehicleOptions {
  /**
   * Where the front points, from 0 to 1: 0 north, 0.25 east. As `LuaEntity.draw_data.orientation`. Defaults to 0. Wheels
   * and cannons are known only in the four main directions, and so are ramps.
   */
  orientation?: number;
  /** The height that the vehicle gains for each tile, positive when its front is higher. As `LuaEntity.draw_data.slope`. */
  slope?: number;
  /** The front and then the back wheels. Needed with a slope. `rampWheels` calculates them for a rail ramp. */
  wheels?: readonly [WheelState, WheelState];
  /** Whether the vehicle is on the raised level. It changes only `renderLayer`. */
  elevated?: boolean;
  /** Defaults to 64, the size of most original pictures. */
  pixelsPerTile?: number;
  /** What to return as layers. Defaults to `["body", "glow"]`, the ordinary artwork. The others are listed in `excluded`. */
  roles?: readonly LayerRole[];
}

/** A picture in the game's own file. */
export interface VehicleCell {
  readonly filename: string;
  readonly region: Region;
}

export interface VehicleLayer extends LayerStyle, VehicleCell {
  /** The place of the definition in the prototype, such as `pictures.rotated.layers[0]`. Not a file. */
  readonly path: string;
  readonly part: VehiclePart;
  /** Which picture of its sheet this is, of how many. The same `path` and `index` are always the same pixels. */
  readonly picture: {readonly index: number; readonly count: number};
  /** The middle of the layer in tiles from `LuaEntity.draw_data.position`, not from the position of the entity. */
  readonly shift: LayerStyle["shift"];
  /** Where to draw it: the top left corner in output pixels from `LuaEntity.draw_data.position`, and the size. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly renderLayer: RenderLayer;
  readonly secondaryDrawOrder: number;
  readonly tintAsOverlay: boolean;
  /** The color of the vehicle, `LuaEntity.color`, or `color` of the prototype. */
  readonly runtimeTint: boolean;
}

export interface VehiclePicture {
  /** From back to front. */
  layers: VehicleLayer[];
  bounds: {width: number; height: number; anchorX: number; anchorY: number} | null;
  /** `path` is a place in the prototype, or the name of a refused option. */
  gaps: {path: string; reason: VehicleGapReason}[];
  excluded: {path: string; reason: ExclusionReason}[];
}

type Prototype = Readonly<Record<string, unknown>>;

/** The parts of a locomotive or a cargo, fluid or artillery wagon. */
export function vehiclePicture(prototype: Prototype, options?: VehicleOptions): VehiclePicture;
/** Every picture of a vehicle once. A layer shows `cells[layer.picture.index]` of the sheet with the same `path`. */
export function vehicleCells(prototype: Prototype): {
  sheets: {path: string; part: VehiclePart; role: LayerRole; cells: VehicleCell[]}[];
  gaps: {path: string; reason: VehicleGapReason}[];
};
/**
 * The wheels of a vehicle on a rail ramp, from its own height and slope in `LuaEntity.draw_data`. Undefined if a vehicle
 * can't stand on a ramp like that.
 */
export function rampWheels(prototype: Prototype, at: {orientation: number; slope: number; height: number}): [WheelState, WheelState] | undefined;
