export type BeltSide = "north" | "east" | "south" | "west";
/** The name of a row in a belt's sheet, such as `east`, `west_to_south`, `starting_west` or `ending_east`. */
export type BeltRow = BeltSide | `${BeltSide}_to_${BeltSide}` | `starting_${BeltSide}` | `ending_${BeltSide}`;

export interface BeltTable {
  readonly type: string;
  readonly name: string;
  /** The row of each direction, curve and end, counted from 0. Belts that can't curve have no curves. */
  readonly rows: Readonly<Partial<Record<BeltRow, number>>>;
  /** Frames in each row. */
  readonly frames: number;
  readonly framesPerTick: number;
  /** Every second tile uses the other half of the frames. */
  readonly alternate: boolean;
  /** Where the frames are in the original sheet, in pixels. `columns` is the number of frames beside each other. */
  readonly layout: {readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly columns: number};
  /** The size of one sheet pixel, where 1 means 32 pixels for each tile. */
  readonly scale: number;
  /** In tiles, from the centre of the belt. */
  readonly shift: readonly [number, number];
}

export interface BeltPart {
  readonly role: "start" | "body" | "end";
  readonly row: BeltRow;
  /** In tiles, from the belt's own tile. */
  readonly offset: readonly [number, number];
  readonly region: {readonly left: number; readonly top: number; readonly width: number; readonly height: number};
}

export const beltRuleVersion: 1;
/** The frame at a game tick and position. Without a tick, the first frame. */
export function beltFrame(belt: BeltTable, at?: {tick?: number; x?: number; y?: number}): number;
export function beltRegion(belt: BeltTable, row: BeltRow, frame: number): BeltPart["region"];
/** The parts of one belt from back to front. Ends whose connections aren't known are named in `unknown`. */
export function beltParts(belt: BeltTable, state: {
  direction: 0 | 4 | 8 | 12; shape?: "straight" | "left" | "right"; inputs?: number; outputs?: number; frame?: number;
}): {parts: BeltPart[]; unknown: ("start" | "end")[]};
