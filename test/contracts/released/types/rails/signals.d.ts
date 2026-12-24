// FROZEN. The public types of version 0.8.0. Never edit this file to make a test pass.
/** Standalone daylight selection for regular and chain signals. */
export declare const signalRuleVersion: 1;
export type SignalType = "rail-signal" | "rail-chain-signal";
export type SignalColor = "red" | "green" | "yellow" | "blue";
export type RailLayer = 0 | 1;
export type Turn = 0 | 1 | 2;
export type SignalPass = "rail-chain-signal-metal" | "floor-mechanics" |
  "elevated-rail-stone-path-lower" | "elevated-rail-stone-path" | "elevated-rail-screw";
export type SignalEnd = readonly [dx: number, dy: number, heading: number, layer: RailLayer];
export interface SignalSite {
  /** Relative to the rail centre in tiles. */
  x: number;
  y: number;
  direction: number;
  layer: RailLayer;
  /** 0 left, 1 straight, 2 right. */
  turn: Turn;
}
export interface SignalDraw {
  /** Visible layers in source order. Keep each sprite's own shift. */
  layers: Record<string, unknown>[];
  /** Zero-based absolute frame in each sheet. */
  index: number;
  /** Use each layer's line_length when present, otherwise this column count. */
  columns: number;
  /** Additional displacement in tiles, including elevation. */
  offset: [number, number];
  role: "rail_piece" | "structure" | "upper_rail_piece";
  renderLayer: SignalPass;
}
export interface SignalTable<T> {
  version: 1;
  type: SignalType;
  layer: RailLayer;
  handles: T[];
  structure: Partial<Record<SignalColor, number[]>>;
  rail_piece: number[];
  upper_rail_piece: number[] | null;
}
export interface SignalState {
  /** World position of the signal in tiles. */
  x: number;
  y: number;
  /** Factorio heading from 0 through 15. */
  direction: number;
  /** If supplied, must match the table. */
  layer?: RailLayer;
  /** Omit when the live observation is unknown or stale. */
  color?: SignalColor;
  /** One turn per linked rail. Empty means known detached. Omit when unknown. */
  turns?: readonly Turn[];
}

/** Two physical endpoints give four possible sites. Invalid geometry returns undefined. */
export function signalSites(ends: readonly SignalEnd[]): SignalSite[] | undefined;
/** Zero-based offset in the direction row (0..11) and index in the flat table (0..191). */
export function signalAlignment(state: Pick<SignalState, "x" | "y" | "direction" | "turns">):
  {alignmentOffset0: number; alignmentIndex0: number} | undefined;
/** Build once per revision, prototype name and layer. Return one non-null JSON handle per draw. */
export function signalPictures<T>(type: SignalType, prototype: Record<string, unknown>, layer: RailLayer,
  render: (draw: SignalDraw) => T | Promise<T>): Promise<SignalTable<T>>;
/** Missing evidence or incomplete frames return undefined for application fallback. */
export function selectSignal<T>(table: SignalTable<T>, state: SignalState):
  Partial<Record<SignalPass, T[]>> | undefined;
