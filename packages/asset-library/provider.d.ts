import type {CatalogIndex, DefinitionIdentity, ModPin} from "./index.js";

// Types marked as internal only describe the functions below. Their names can change.

/** Lowercase hexadecimal SHA-256. */
export function digest(data: string | Uint8Array): string;

/** @internal */
export interface CatalogScope {
  packId: number;
  revision: string;
  fingerprint?: string;
  game?: string;
  mods?: readonly ModPin[];
  /** Also compare the game, mods and startup settings with the catalog's identity. */
  settingsSha256?: string;
}
/** Throws if the index is damaged or belongs to another pack or revision. */
export function validateIndex(index: CatalogIndex, scope: CatalogScope): void;

/** Verified catalog data that can cross a worker boundary. @internal */
export interface CatalogData {
  fingerprint: string;
  files: {path: string; size: number; identity: string}[];
  images: {width: number; height: number; data: Buffer}[];
  definitionIdentity?: DefinitionIdentity;
  concrete: Map<string, unknown>;
  groups: Map<string, unknown>;
  inventory: Map<string, unknown>;
}
export function readPublication(directory: string, spec: CatalogScope, openReader: true): Promise<CatalogData>;
export function readPublication(directory: string, spec: CatalogScope, openReader?: false): Promise<{fingerprint: string}>;

/** @internal */
export interface CatalogPublication {
  packId: number;
  revision: string;
  fingerprint: string;
  directory: string;
}
/** @internal */
export interface EncodedIcon {width: number; height: number; png: Buffer}
type Pixels = {width: number; height: number; data: Buffer};
/** Answers only while its publication is current. @internal */
export interface CatalogReader {
  readonly definitionIdentity: DefinitionIdentity | undefined;
  getExactPixels(type: string, name: string): Pixels | undefined;
  getCategoryMatch(category: string, name: string): {type: string; available: true} | undefined;
  getIcon(type: string, name: string): EncodedIcon | undefined;
  getCategoryIcon(category: string, name: string): EncodedIcon | undefined;
  getPixels(type: string, name: string): Pixels | undefined;
  getSignalIcon(signal: {type?: string; name: string}): EncodedIcon | undefined;
  inventoryV1(categories: Iterable<string>): {category: string; type: string; name: string; digest: string}[];
  listIcons(category: string): Generator<{type: string; name: string}>;
}
/** Keeps one publication open at a time. `runWorker` calls `readPublication`, normally in a worker. */
export function createReaders(queue: {
  catalog(packId: number): CatalogPublication | undefined;
  invalidate(publication: CatalogPublication): void;
}, runWorker: (job: {openReader: true; directory: string; spec: CatalogPublication}) => Promise<CatalogData>): {
  openReader(publication: CatalogPublication): Promise<CatalogReader>;
  prune(): void;
};
