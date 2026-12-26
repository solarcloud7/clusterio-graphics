/// <reference types="node" />
import type {AssetService, ServiceOptions} from "./client/remote.js";
export type * from "./client/remote.js";

export type IconSource = "enhanced";
export type IconQuery = {name: string; source?: IconSource} & (
  | {type: string; category?: never}
  | {category: string; type?: never}
);
/** A named Factorio signal. Quality is available to the caller for a separate badge. */
export type Signal = {name: string; type?: string; quality?: string};
export type IconEntry = {type: string; category: string; name: string; source: IconSource};
export type InventoryIcon = IconEntry & {digest: string};

export type IconMenuMember = Pick<IconEntry, "type" | "category" | "name">;
export interface IconMenu {
  readonly groups: readonly {
    id: string;
    localeKey: string;
    icon?: {type: "item-group"; name: string};
    subgroups: readonly {id: string; members: readonly IconMenuMember[]}[];
  }[];
  readonly unplaced: readonly (IconMenuMember & {reason: string})[];
}

export interface AssetImage {
  readonly width: number;
  readonly height: number;
  readonly source: IconSource | "original";
  /** A fresh encoded buffer. Original textures retain their exact file bytes. */
  toPNG(): Promise<Buffer>;
  /** A fresh row-major, straight-alpha RGBA buffer with four bytes per pixel. */
  toRGBA(): Promise<Buffer>;
}

/** What went wrong, for a program. The message is for people and can change. */
export const errorCodes: readonly [
  /** An option, name, query or file of this call is wrong. The message says what. */
  "INVALID_ARGUMENT",
  /** This connection was closed. */
  "CLOSED",
  /** Newer artwork replaced this snapshot, or its artwork was withdrawn. Take a new snapshot. */
  "STALE",
  /** The selection has no artwork yet. `phase` and `reason` say why. */
  "SELECTION_UNAVAILABLE",
  /** The service is too old for this request. */
  "INCOMPATIBLE_SERVICE",
  /** The request did not get through. `cause` has the network error. */
  "UNREACHABLE",
  /** No complete answer arrived within `timeoutMs`. */
  "TIMEOUT",
  /** The service does not know the token. */
  "UNAUTHORIZED",
  /** The token does not allow this. */
  "FORBIDDEN",
  "NOT_FOUND",
  /** The selection changed in the meantime. */
  "CONFLICT",
  /** The service refused the request for another reason, which the message gives. */
  "REQUEST_REFUSED",
  /** The service can't answer right now, or the plugin is connecting to it again. Try again later. */
  "SERVICE_UNAVAILABLE",
  /** The service failed. Its log says why. */
  "SERVICE_FAILED",
  /** An answer or image is damaged, or does not belong to the request. */
  "INVALID_RESPONSE",
  /** Only for `onError`. `icons` lists what `getInventory` left out. */
  "INCOMPLETE_INVENTORY",
];
export type AssetErrorCode = (typeof errorCodes)[number];

export function pixelDigestV1(image: {width: number; height: number; data: Buffer}): string;

export interface AssetReader {
  /** Exact type or unique category name. Reads only this pack’s published catalog. */
  getIcon(query: IconQuery): Promise<AssetImage | undefined>;
  /** Pass the blueprint slot's signal. Returns the base icon without a quality overlay. */
  getSignalIcon(signal: Signal): Promise<AssetImage | undefined>;
  /** Lists concrete identities, including types whose names collide. */
  listIcons(category: string): Promise<readonly IconEntry[]>;
  /** Only unambiguous names, with visual digests and no PNG encoding. */
  getInventory(categories: readonly string[]): Promise<readonly InventoryIcon[]>;
}

export interface AssetSnapshot extends AssetReader {
  /** Ordered references for this snapshot. Missing on older providers and offline catalogs.
   *  An older service answers undefined. Use getIcon for the optional group icons. */
  getIconMenu?(categories: readonly string[]): Promise<IconMenu | undefined>;
  /** In request order, with undefined for missing icons. Optional on older providers and offline readers. */
  getIcons?(queries: readonly IconQuery[]): Promise<readonly (AssetImage | undefined)[]>;
  /** Compare within this open pack. Replacements and revocations change the identity. */
  readonly identity: string;
  readonly packId?: number;
  /** Verified game build and enabled mod pins for a game-resolved publication. */
  readonly definitionIdentity?: DefinitionIdentity;
  /** Throws if this snapshot has been superseded or revoked. */
  assertCurrent(): void;
}

export const packStates: readonly [
  /** Nothing can be published. No plugin or service is set up, or this is not the controller's default pack. */
  "unavailable",
  /** The plugins are still loading, or the first check of this selection has not finished. */
  "checking",
  /** The service can't be reached or a file is missing. The plugin tries again by itself. */
  "waiting",
  /** The service waits for a Factorio client or for mods. */
  "acquiring",
  "resolving",
  /** The artwork can be read. `resolved` has no declared needs, and `incomplete` lacks some of them. */
  "resolved", "ready", "incomplete",
  /** `reason` says what to repair. */
  "failed",
  /** The service is too old for the plugin. */
  "incompatible",
  /** The plugin is too old to say, or its state is newer than this library. */
  "unknown",
];
export type PackState = (typeof packStates)[number];

/** The parts of a service that announce their changes. */
export const serviceParts: readonly [
  /** Everything in the answer of `dashboard()`: clients, downloads, exports and the selected pack. */
  "dashboard",
  /** The list of selections and the status of each one. */
  "selections",
  /** The answer of `listSources()`. */
  "sources",
];
export type ServicePart = (typeof serviceParts)[number];

export interface PackAvailability {
  packId?: number;
  state: PackState;
  /** Whether icons can be read now. Published artwork can stay available during `waiting`. */
  available: boolean;
  reason?: string;
}

export interface AssetPack extends AssetReader {
  snapshot(): Promise<AssetSnapshot>;
  onChange(listener: () => void): () => void;
  /** Why this pack has artwork or not. Only packs of a controller connection have this. */
  status?(): Promise<PackAvailability>;
}

export interface AssetConnection {
  /** Follows the controller default. Explicit requests outside the default return no art. */
  principal(): AssetPack;
  forPack(id: number): AssetPack;
  /** Explicit non-principal instances have no supported catalog. */
  forInstance(id: number): AssetPack;
  close(): Promise<void>;
}

/** What Clusterio passes to a controller plugin. Only the parts that the library uses are listed. */
export interface AssetContext {
  logger?: {warn(message: string): unknown};
  /** Your own plugin, which is never asked for the library. */
  plugin?: {readonly name: string};
  controller: {
    /** The connection follows these events and closes with the controller. */
    hooks?: {readonly [event in "modPacksUpdated" | "instancesUpdated" | "instanceStatusChanged"
      | "controllerConfigFieldChanged" | "instanceConfigFieldChanged" | "shutdown"]?: {
      attach(name: string, handler: (...args: any[]) => any): unknown;
      detach(name: string): unknown;
    }};
    modPacks: {get(id: number): unknown};
    instances: {get(id: number): unknown};
    config: {get(field: string): unknown};
    /** The library needs these two to find a plugin by its `assetLibraryProvider`, whatever the plugin is called.
     *  Clusterio has them. They are no promise to your program, which can leave them out of its own doubles. */
    pluginInfos?: readonly {name: string; controllerEntrypoint?: string}[];
    loadedPlugins?: {has(info: unknown): boolean};
  };
  plugins?: {checkEnabled(name: string): boolean; waitFor(name: string, timeoutMs?: number): Promise<unknown>};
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

export interface ModPin {name: string; version: string; sha1?: string}
export interface DefinitionOptions {
  roots: AssetRoots;
  executable?: string;
  game: string;
  mods: readonly ModPin[];
  settings?: Uint8Array;
  directory: string;
  timeoutMs?: number;
}
export interface DefinitionIdentity {
  game: string;
  build: number;
  edition?: "full" | "steam" | "headless";
  checksums: Record<string, string>;
  prototypeChecksum: string;
  mods: readonly ModPin[];
  settingsSha256: string;
  dumpSha256: string;
  executableSha256: string;
  runtimeApiSha256: string;
  scriptsSha256: string;
  inputKey: string;
}
export interface ResolvedDefinitions {
  defines: {prototypes: Record<string, Record<string, number>>};
  prototypes: Record<string, unknown>;
  definitionIdentity: DefinitionIdentity;
  dumpPath: string;
  cached: boolean;
}
export interface BuildStats {rendered: number; reused: number; unique: number; created: number}

export interface BuildOptions extends Omit<CatalogOptions, "fingerprint"> {
  defines: {prototypes: Record<string, unknown>};
  prototypes: Record<string, unknown>;
  roots: AssetRoots;
  cacheDirectory?: string;
  game?: string;
  mods?: readonly ModPin[];
  definitionIdentity?: DefinitionIdentity;
  onBuildStats?: (stats: BuildStats) => void;
  width?: number;
  maxHeight?: number;
}

export interface CatalogIndex {
  schema: 1;
  sourceVersions?: Record<string, {version: string; sha1?: string}>;
  definitionIdentity?: DefinitionIdentity;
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
  static buildFromGame(options: DefinitionOptions & {
    packId: number; revision?: string; cacheDirectory: string;
  }): Promise<Omit<ResolvedDefinitions, "defines" | "prototypes"> & {catalog: CatalogIndex; stats: BuildStats}>;
  static resolveDefinitions(options: DefinitionOptions): Promise<ResolvedDefinitions>;
  static connect(context: AssetContext): Promise<AssetConnection>;
  static connect(context: ServiceOptions): Promise<AssetService>;
  static connectService(options: ServiceOptions): AssetService;
  static openCatalog(options: CatalogOptions): Promise<AssetPack>;
  static openSources(roots: AssetRoots): Promise<AssetSources>;
  static build(options: BuildOptions): Promise<CatalogIndex>;
}
