import type {DefinitionIdentity, ModPin, ResolvedDefinitions} from "../index.js";
import type {LayerRole, Region} from "../pipes/index.js";

// Types marked as internal only describe the functions below. Their names can change.

/** The largest side of a capped icon, by category. */
export const limits: Readonly<Record<string, number>>;
/** Size bound for a capped service query, including navigation artwork. @internal */
export function iconLimit(type: string, category?: string): number | undefined;

/** @internal */
export type Prototypes = Record<string, Record<string, number>>;
/** @internal */
export interface PixelBuffer {width: number; height: number; data: Buffer}

/** @internal */
export interface IconLayer {
  icon: string;
  icon_size?: number;
  scale?: number;
  shift?: readonly [number, number] | {x: number; y: number};
  tint?: Tint;
}
/** @internal */
export interface IconSpec {
  layers: readonly IconLayer[];
  size?: number;
}
/** @internal */
export type Tint = readonly number[] | {r?: number; g?: number; b?: number; a?: number};
/** @internal */
export interface IconLayout {
  size: number;
  layers: {icon: string; sha256?: string; native: number; side: number; left: number; top: number; tint: number[]}[];
}

/** Icon layers of a raw prototype. `prefix` selects another set, such as `starmap_`. */
export function artwork(prototype: Record<string, any>, prefix?: string): IconSpec | undefined;
/** Four channels from 0 to 1. */
export function color(value?: Tint): number[];
/** Draw a square RGBA layer over `output`. */
export function composite(output: PixelBuffer, data: Uint8Array, side: number, left: number, top: number,
  tint: readonly number[]): void;
/** Plan an icon from the shorter side of each source image, without decoding pixels. */
export function layoutIcon(spec: IconSpec, cap: number, sources: readonly {side: number; sha256?: string}[]): IconLayout;

/** Whether a folder in an archive belongs to this mod. */
export function isModRoot(root: string, name: string, version?: string): boolean;
/** The mod and the path inside it, from a filename such as `__base__/graphics/icon.png`. */
export function texturePath(ref: string): [mod: string, path: string];
/** Check a complete PNG without decoding its pixels. */
export function textureSize(bytes: Buffer): {width: number; height: number};

/** Prototype types by category, from the client's `runtime-api.json`. */
export function categories(bytes: Buffer, game: string): {prototypes: Prototypes};
/** The version, build and edition on the first line of a Factorio log. */
export function factorioBuild(log: string): {game: string; build: number; full: boolean} | undefined;

/** @internal */
export interface FactorioRuntime {
  build: number;
  edition: "full" | "steam" | "headless";
  checksums: Record<string, string>;
  prototypeChecksum: string;
}
/** @internal */
export type RunFactorio = (binary: string, args: string[], options: {
  cwd: string; timeout: number; env?: Record<string, string>;
}) => Promise<unknown>;
/** Verified inputs of one Factorio run. `prepare` puts the mod files into the private folder. @internal */
export interface RunRequest {
  inputs: {game: string; mods: readonly ModPin[]};
  manifest: readonly {name: string; enabled: boolean}[];
  prepare(directory: string): Promise<{data: string; binary: string}>;
  requireFull?: boolean;
  privateHome?: boolean;
  measured?: (milliseconds: number) => void;
}
/** @internal */
export interface DefinitionRequest extends RunRequest {
  inputs: Pick<DefinitionIdentity,
    "game" | "mods" | "executableSha256" | "runtimeApiSha256" | "scriptsSha256" | "settingsSha256">;
  inputKey: string;
  /** Fail on a cache miss instead of running the game. */
  cacheOnly?: boolean;
  defines: {prototypes: Prototypes};
  schedule?: <T>(run: () => Promise<T>) => Promise<T>;
}

/** What a sprite is for, from its `draw_as_` flags. @internal */
export function layerRole(sprite: object): LayerRole;
/** @internal */
export interface Sheet {x: number; y: number; width: number; height: number}
/** Where the first cell of a sprite is in its file, and the size of each cell. @internal */
export function sheetOf(sprite: object): Sheet;
/** The rectangle of a cell, counted from 0. @internal */
export function sheetCell(sheet: Sheet, index: number, columns: number): Region;

/** Create a map with private inputs and return the verified log. */
export function createVerified(options: {
  request: RunRequest; settings?: Uint8Array; timeoutMs?: number; run?: RunFactorio;
}): Promise<{runtime: FactorioRuntime; log: string}>;
/** Read saved definitions for these exact inputs, or run Factorio once. */
export function resolveVerified(options: {
  directory: string; request: DefinitionRequest; settings?: Uint8Array; timeoutMs?: number; run?: RunFactorio;
}): Promise<ResolvedDefinitions>;
/** Keep private copies of pinned mod archives until `build` ends. */
export function withArchives<Options extends {roots: Readonly<Record<string, string>>; mods: readonly ModPin[]}, Result>(
  options: Options, build: (inputs: Options) => Promise<Result>): Promise<Result>;
