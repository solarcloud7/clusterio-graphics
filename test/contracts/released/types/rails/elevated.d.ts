// FROZEN. The public types of version 0.8.0. Never edit this file to make a test pass.
/** Standalone offline rules for elevated rails. */
export declare const elevatedRuleVersion: 1;
export type DeckType = "elevated-straight-rail" | "elevated-half-diagonal-rail" |
  "elevated-curved-rail-a" | "elevated-curved-rail-b";
export type TransitionType = "rail-ramp" | "rail-support";
/** Relative centre offset in world tiles. Return undefined for unknown coverage. */
export type HasTrack = (type: DeckType, dx: number, dy: number, direction: number) => boolean | undefined;
export type Connections = readonly [boolean, boolean] | undefined;
/** Both pairs are front then back (downhill then uphill on ramps).
 * Each earlier flag requires a physical connection at the same end. */
export type FenceOptions = {mode: "settled"} |
  {mode: "first-draw"; earlier: readonly [boolean, boolean]};
export type Section = "body" | "end" | "opposite" | "short" | "shortOpposite";
export type Sheet = Record<string, unknown>;
export interface Deck<T> {
  sides: Partial<Record<Section, [T[], T[]]>>[][];
  layers: [T[], T[], T[], T[]];
}
export interface Draw {
  /** Visible sprites only, in composition order. */
  layers: Sheet[];
  /** Zero-based rotated frame. Use columns only if line_length is omitted. */
  index: number;
  columns: number;
  offset: [number, number];
  /** Split in world tiles relative to the entity centre before trimming. */
  cutY?: number | null;
}
export type RailEnd = [dx: number, dy: number, heading: number, layer: 0 | 1];
export interface RampFence<T> {
  object: T[];
  high: T[];
  rear?: T[];
  near?: T[];
}
export type Transition<T> = {type: "rail-support"; object: T[]} | {
  type: "rail-ramp";
  ends: [RailEnd, RailEnd];
  path: T[];
  upper: T[];
  fences: Record<2 | 4, RampFence<T>>;
  front: T[];
  back: T[];
};

export function transitionDirection(type: TransitionType, direction: number): number | undefined;
/** Prepare a canonical direction. Each segment strip must resolve to one frame handle. */
export function deckPictures<T>(type: DeckType, direction: number, prototype: Sheet,
  frame: (sprite: Sheet, column1: number, count: number) => T[]): Deck<T>;
/** Return [lower, upper] handles per draw. Without cutY, all artwork belongs to lower. */
export function transitionPictures<T>(type: TransitionType, direction: number, prototype: Sheet,
  render: (draw: Draw) => Promise<[T[], T[]]> | [T[], T[]]): Promise<Transition<T>>;
export function fenceSections(type: DeckType, direction: number, connected: Connections,
  has: HasTrack, options?: FenceOptions): Section[][] | undefined;
/** One-based fence end for both ramp sides, independent of the prepared artwork. */
export function rampFenceEnd(connected: Connections, options?: FenceOptions): 2 | 4 | undefined;
export function selectDeck<T>(state: Deck<T>, type: DeckType, direction: number,
  connected: Connections, has: HasTrack, options?: FenceOptions): Record<"foundation" | "structure" | "plates" |
    "metals" | "fence" | "foreground", T[]> | undefined;
export function selectTransition<T>(state: Transition<T>, connected?: Connections, options?: FenceOptions):
  {object: T[]} | (RampFence<T> & {path: T[]; upper: T[]; front: T[]; back: T[]}) | undefined;
