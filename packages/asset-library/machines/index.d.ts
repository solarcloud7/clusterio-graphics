export interface MachineOptions {
  direction?: 0 | 4 | 8 | 12;
  /** Output pixels per tile divided by 32. Defaults to 2. */
  resolution?: number;
  /** Zero-based position in the authored sequence, or sheet if no sequence exists. */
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
  includeShadows?: boolean;
}

export interface MachineLayer {
  path: string;
  filename: string;
  /** Zero-based physical cell across the sheet set. Rect is local to filename. */
  frame: number;
  rect: {x: number; y: number; width: number; height: number};
  scale: number;
  /** Combined centre offset in tiles. */
  shift: [number, number];
  /** Output rectangle in pixels relative to the entity origin. */
  x: number;
  y: number;
  width: number;
  height: number;
  renderLayer: string;
  secondaryDrawOrder: number;
  shadow: boolean;
  tint?: readonly number[] | {r?: number; g?: number; b?: number; a?: number};
  tintAsOverlay: boolean;
  runtimeTint: boolean;
  recipeTint?: string;
  applyTint?: string;
}

export interface MachinePicture {
  layers: MachineLayer[];
  bounds: {width: number; height: number; anchorX: number; anchorY: number} | null;
  gaps: {path: string; reason: string}[];
  excluded: {path: string; reason: string}[];
}

export declare function machinePicture(prototype: Record<string, unknown>, options?: MachineOptions): MachinePicture;
