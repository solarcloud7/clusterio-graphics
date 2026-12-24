import type {LayerStyle, Region} from "../pipes/index.js";

export type BeltSide = "north" | "east" | "south" | "west";
/** The name of a row in a belt's sheet, such as `east`, `west_to_south`, `starting_west` or `ending_east`. */
export type BeltRow = BeltSide | `${BeltSide}_to_${BeltSide}` | `starting_${BeltSide}` | `ending_${BeltSide}`;

export const beltShapes: readonly ["straight", "left", "right"];
export type BeltShape = (typeof beltShapes)[number];
export const beltRoles: readonly ["start", "body", "end"];
export type BeltRole = (typeof beltRoles)[number];

export interface BeltLayer extends LayerStyle {
  /** Where the frames are in the original sheet, in pixels. `columns` is the number of frames beside each other. */
  readonly layout: Region & {readonly columns: number; readonly frames: number};
}

export interface BeltTable<Layer extends BeltLayer = BeltLayer> {
  readonly type: string;
  readonly name: string;
  /** The row of each direction, curve and end, counted from 0. Belts that can't curve have no curves. */
  readonly rows: Readonly<Partial<Record<BeltRow, number>>>;
  /** Frames in each row. */
  readonly frames: number;
  readonly framesPerTick: number;
  /** Every second tile uses the other half of the frames. */
  readonly alternate: boolean;
  /** From back to front. Most belts have one. */
  readonly layers: readonly Layer[];
}

export interface BeltPart<Layer extends BeltLayer = BeltLayer> {
  readonly role: BeltRole;
  readonly row: BeltRow;
  /** In tiles, from the belt's own tile. */
  readonly offset: readonly [number, number];
  readonly layers: readonly (Layer & {readonly region: Region})[];
}

export const beltRuleVersion: 1;
/** The frame at a game tick and position. Without a tick, the first frame. */
export function beltFrame(belt: Pick<BeltTable, "frames" | "framesPerTick" | "alternate">, at?: {tick?: number; x?: number; y?: number}): number;
export function beltRegion(belt: Pick<BeltTable, "rows" | "frames">, layer: Pick<BeltLayer, "layout">, row: BeltRow, frame: number): Region;
/** The parts of one belt from back to front. Ends whose connections aren't known are named in `unknown`. */
export function beltParts<Layer extends BeltLayer>(belt: BeltTable<Layer>, state: {
  direction: 0 | 4 | 8 | 12; shape?: BeltShape; inputs?: number; outputs?: number; frame?: number;
}): {parts: BeltPart<Layer>[]; unknown: Exclude<BeltRole, "body">[]};
