/// <reference types="node" />

export type IconSource = "standard" | "enhanced";
export type IconQuery = {name: string; source?: "auto" | IconSource} & (
  | {type: string; category?: never}
  | {category: string; type?: never}
);
/** A named Factorio signal. Quality is available to the caller for a separate badge. */
export type Signal = {name: string; type?: string; quality?: string};
export type IconEntry = {type: string; category: string; name: string; source: IconSource};
export type InventoryIcon = IconEntry & {digest: string};

export interface AssetImage {
  readonly width: number;
  readonly height: number;
  readonly source: IconSource | "original";
  /** A fresh encoded buffer. Original textures retain their exact file bytes. */
  toPNG(): Promise<Buffer>;
  /** A fresh row-major, straight-alpha RGBA buffer with four bytes per pixel. */
  toRGBA(): Promise<Buffer>;
}

export function pixelDigestV1(image: {width: number; height: number; data: Buffer}): string;

export interface AssetReader {
  /** Exact type or unique category name. Auto prefers enhanced, then standard in this pack. */
  getIcon(query: IconQuery): Promise<AssetImage | undefined>;
  /** Pass the blueprint slot's signal. Returns the base icon without a quality overlay. */
  getSignalIcon(signal: Signal): Promise<AssetImage | undefined>;
  /** Lists concrete identities, including types whose names collide. */
  listIcons(category: string): Promise<readonly IconEntry[]>;
  /** Only unambiguous names, with visual digests and no PNG encoding. */
  getInventory(categories: readonly string[]): Promise<readonly InventoryIcon[]>;
}

export interface AssetSnapshot extends AssetReader {
  /** Compare within this open pack. Replacements and revocations change the identity. */
  readonly identity: string;
  /** Throws if this snapshot has been superseded or revoked. */
  assertCurrent(): void;
}

export interface AssetPack extends AssetReader {
  snapshot(): Promise<AssetSnapshot>;
  onChange(listener: () => void): () => void;
}

export interface AssetConnection {
  forPack(id: number): AssetPack;
  /** Follows configured pack selection, including the controller default when unset. */
  forInstance(id: number): AssetPack;
  close(): Promise<void>;
}

export interface AssetContext {
  controller: {
    modPacks: {get(id: number): unknown};
    instances: {get(id: number): unknown};
    config: {get(field: string): unknown};
  };
  plugins?: {checkEnabled(name: string): boolean; waitFor(name: string): Promise<unknown>};
}

export type AssetRoots = Readonly<Record<string, string>>;
export interface AssetSources {
  getTexture(filename: string): Promise<AssetImage | undefined>;
  close(): Promise<void>;
}

export interface CatalogOptions {
  directory: string;
  packId: number;
  revision: string;
  fingerprint?: string;
}

export interface BuildOptions extends Omit<CatalogOptions, "fingerprint"> {
  defines: {prototypes: Record<string, unknown>};
  prototypes: Record<string, unknown>;
  roots: AssetRoots;
  width?: number;
  maxHeight?: number;
}

export interface CatalogIndex {
  schema: 1;
  packId: number;
  revision: string;
  entries: readonly {
    category: string; type: string; name: string; sources: readonly string[];
    sheet: number; x: number; y: number; size: number;
  }[];
  sheets: readonly {sha256: string; width: number; height: number; bytes: number}[];
}

export declare class AssetLibrary {
  private constructor();
  static connect(context: AssetContext): Promise<AssetConnection>;
  static openStandard(options: {metadata: unknown; spritesheet: Buffer; tolerant?: boolean}): Promise<AssetPack>;
  static openCatalog(options: CatalogOptions): Promise<AssetPack>;
  static openSources(roots: AssetRoots): Promise<AssetSources>;
  static build(options: BuildOptions): Promise<CatalogIndex>;
}
