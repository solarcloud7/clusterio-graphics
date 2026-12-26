import type {BeltLayer, BeltTable} from "../belts/index.js";
import type {MachineLayer, MachineOptions, MachinePicture} from "../machines/index.js";
import type {LayerStyle, PipePicture, Region} from "../pipes/index.js";
import type {Columns1, Dir16, RailProfile} from "../rails/index.js";
import type {AssetErrorCode, AssetImage, AssetReader, DefinitionIdentity, IconEntry, IconMenu, IconQuery, ModPin, ServicePart, Signal} from "../index.js";
import type {VehicleGapReason, VehicleType} from "../vehicles/index.js";
import type {Readable} from "node:stream";

export interface ServiceOptions {
  url: string | URL;
  token: string;
  cacheBytes?: number;
  timeoutMs?: number;
  /** The longest wait before the next attempt after a failure, 5000 ms by default. A service up to version 0.9.0
   *  doesn't announce changes, so a client with a listener asks it again after this time. */
  pollMs?: number;
  /** A failed check of a subscribed selection, once for each outage or other kind of failure. Errors of a
   *  listener. Icons that `getInventory` omits because a layer or their visual digest is missing. That error
   *  has the code `INCOMPLETE_INVENTORY`, lists them in `icons`, and comes once for the same icons of a revision. */
  onError?: (error: unknown) => void;
  /** Every subscribed selection answers again. Called once after the failures that `onError` announced. */
  onRestored?: () => void;
}

/** Errors of a service or controller connection. File readers and builds have no codes. */
export interface AssetError extends Error {
  code: AssetErrorCode;
  /** The HTTP status. Some errors without an HTTP answer have an invented 409, which stays for programs from before
   *  there was a `code`. New code should compare `code` only. */
  status?: number;
  phase?: Selection["phase"];
  reason?: string;
  missing?: readonly MissingSource[];
  icons?: readonly {type: string; name: string; category: string; gaps: readonly AssetGap[]}[];
}

export interface PackSpec {
  game: string;
  mods: readonly ModPin[];
  /** Base64-encoded mod-settings.dat. Omit to use Factorio defaults. */
  settings?: string;
  /** Pin one registered installation manifest instead of the version default. */
  installation?: string;
  build?: number;
}

export type SpriteState = {direction: Dir16; columns1: Columns1; variation?: never} | {
  columns1?: never;
  direction?: string | number;
  elevation?: "ground" | "elevated";
  color?: string;
  alignment?: number;
  frame?: number;
  variation?: number;
};

type Selector = {category: string; type?: never} | {type: string; category?: never};
export type SpriteQuery = Selector & {name: string; state?: SpriteState};
export type AssetQuery = {kind: "original"; path: string}
  | (Selector & {kind: "icon"; name: string; digest?: boolean; layersOnly?: boolean; capped?: boolean})
  | (SpriteQuery & {kind: "sprite"});
export type Requirement = {kind: "original"; path: string}
  /** Declare `capped` when the application reads icons through a capped snapshot or the controller. */
  | (Selector & {kind: "icon"; name?: string; capped?: boolean})
  | (Selector & {kind: "sprite"; name?: string; state?: SpriteState});

export interface AssetRequirements {
  required?: readonly Requirement[];
  optional?: readonly Requirement[];
  selections?: readonly string[];
}

export interface AssetGap {
  role?: string; order?: number; path?: string; sha256?: string; reason: string;
}

export interface ServiceImage extends AssetImage {
  readonly sha256: string;
}

export interface AssetLayer {
  role: string;
  order: number;
  section?: string;
  source: {path: string; sha256: string; width: number; height: number};
  image: ServiceImage;
  region: {left: number; top: number; width: number; height: number};
  tint: readonly [number, number, number, number];
  left?: number;
  top?: number;
  side?: number;
  scale?: number;
  shift?: readonly [number, number];
  blend?: string;
  renderLayer?: string;
}

export interface AssetResult {
  revision: string;
  kind: "original" | "sprite" | "icon";
  name?: string;
  type?: string;
  size?: number;
  state?: SpriteState;
  /** Resolved source picture. The requested heading remains in state.direction. */
  bodyDirection?: Dir16;
  image?: ServiceImage;
  layers: readonly AssetLayer[];
  gaps: readonly AssetGap[];
  digest?: string;
}

export type MissingSource = {kind: "installation"; game: string; installation?: string}
  | ({kind: "archive"} & Required<ModPin>);

export interface Selection {
  name: string;
  packId?: number;
  generation?: string;
  revision?: string;
  definitionIdentity?: DefinitionIdentity;
  phase: "unselected" | "acquiring" | "resolving" | "available" | "resolved" | "incomplete" | "ready" | "failed";
  missing?: readonly MissingSource[];
  error?: string;
  fingerprint?: string;
  lastConfirmedAt?: string;
  requirementsKey?: string;
  /** Another build replaced the Factorio client this was prepared with. Select it again to prepare it anew. */
  outdated?: boolean;
  /** The service supports `capped` icon requests. */
  iconLimits?: boolean;
}

export interface ApplicationCoverage {
  state: "untested" | "checking" | "complete" | "incomplete";
  checked: number;
  requiredGaps: number;
  optionalGaps: number;
}
export interface ApplicationStatus {
  name: string;
  coverage: ApplicationCoverage;
}

export interface PackStatus extends Selection {
  coverage?: ApplicationCoverage;
  applications?: readonly ApplicationStatus[];
  ready: boolean;
  checked?: number;
  gaps: readonly {application: string; required: boolean; query: Requirement; missing: readonly AssetGap[]}[];
}

export interface ServiceReader extends AssetReader {
  getIcon(query: IconQuery): Promise<ServiceImage | undefined>;
  getSignalIcon(signal: Signal): Promise<ServiceImage | undefined>;
  batch(queries: readonly AssetQuery[]): Promise<readonly AssetResult[]>;
  getOriginal(path: string): Promise<ServiceImage | undefined>;
  getLayers(query: SpriteQuery): Promise<AssetResult>;
  listIcons(category: string): Promise<readonly (IconEntry & {inputs: string; gaps: readonly AssetGap[]})[]>;
}

export interface TableGap { type: string; name: string; reason: string }
export interface OriginalSheet { path: string; sha256: string; size: number; width: number; height: number }
/** The game's own file. Layers of one sheet share its download. */
export interface WithSheet { readonly source: OriginalSheet; readonly image: ServiceImage }
export type Belt = BeltTable<BeltLayer & WithSheet>;
export interface PipeLayer extends LayerStyle, WithSheet { readonly region: Region }
export interface Pipe { readonly type: string; readonly name: string; readonly pictures: Readonly<Record<PipePicture, readonly PipeLayer[]>> }

export interface Vehicle {
  readonly type: VehicleType; readonly name: string;
  /** Pass it to `vehiclePicture`, `rampWheels` and `vehicleCells` from the `vehicles` entry point. */
  readonly prototype: Readonly<Record<string, unknown>>;
  /** Each usable file under the `filename` of a layer. A layer without one here can't be drawn, and `gaps` says why. */
  readonly files: Readonly<Record<string, WithSheet>>;
  /** Which definitions lack a file, have a picture outside of it, or can't be read. Some depend on the heading and slope,
   *  and only `vehiclePicture` names those. */
  readonly gaps: readonly {readonly path: string; readonly reason: VehicleGapReason}[];
}

export interface MachineQuery { type: string; name: string; options?: MachineOptions }
export interface Machine extends Omit<MachinePicture, "layers"> {
  readonly type: string; readonly name: string; readonly layers: readonly (MachineLayer & WithSheet)[];
}

export interface ServiceSnapshot extends ServiceReader {
  /** Group and subgroup order with concrete prototype references. Undefined on older services. */
  getIconMenu?(categories: readonly string[]): Promise<IconMenu | undefined>;
  getIcons?(queries: readonly IconQuery[]): Promise<readonly (ServiceImage | undefined)[]>;
  readonly name: string;
  readonly identity: string;
  readonly revision: string;
  readonly packId?: number;
  readonly definitionIdentity: DefinitionIdentity;
  /** Every kind of belt with its original sheet. Pass a row to `beltParts` from the `belts` entry point. */
  getBelts(): Promise<{rows: readonly Belt[]; gaps: readonly TableGap[]}>;
  /** Every kind of pipe with a named picture for each combination of sides. `pipePicture` names it. */
  getPipes(): Promise<{rows: readonly Pipe[]; gaps: readonly TableGap[]}>;
  /** Every kind of locomotive and wagon with its original files. `vehiclePicture` chooses the pictures without a request. */
  getVehicles(): Promise<{rows: readonly Vehicle[]; gaps: readonly TableGap[]}>;
  /** The answers of `machinePicture` in the order of the queries, each layer with its original sheet. */
  getMachines(queries: readonly MachineQuery[]): Promise<readonly Machine[]>;
  /** Explicitly request ground rail data. The first request may run a private measurement. */
  railProfile(): Promise<RailProfile & {definitionIdentity: DefinitionIdentity}>;
  /** Both checks contact the service. A failed connection rejects. */
  isCurrent(): Promise<boolean>;
  assertCurrent(): Promise<void>;
}

export interface ServicePack extends ServiceReader {
  /** Icons keep their full size. `capped` applies the catalog's limit of 64 or 128 px per category to
   *  `getIcon`, `getSignalIcon`, `listIcons` and `getInventory`, as the controller connection does.
   *  It rejects with code `INCOMPATIBLE_SERVICE` if the service predates the limits. */
  snapshot(options?: {capped?: boolean}): Promise<ServiceSnapshot>;
  status(): Promise<PackStatus>;
  onChange(listener: (value: PackStatus) => void): () => void;
}

export interface ArtworkSource {
  id: string; kind: "installation" | "mod"; name: string; version: string; count: number;
}

export interface OriginalEntry {
  path: string; sha256: string; size: number;
  /** Both are null for an invalid or unsupported PNG. */
  width: number | null; height: number | null;
}

export interface ClientInstallation {
  id: string;
  manifest: string | null;
  version: string;
  build: number | "unknown";
  edition: "full" | "steam" | "headless" | "unknown";
  platform: string;
  arch: string;
  bundled: readonly {name: string; version: string}[];
  verification: "checking" | "verified" | "missing" | "rejected" | "changed";
  verifiedAt: string | null;
  reason: string | null;
  /** The folder on the service machine. Null for a copy kept in the library's own storage. */
  location?: string | null;
  selections: readonly string[];
}

export interface ClientDownloads {
  /** Why this service can't download a client, or null when it can. */
  blocked: string | null;
  /** The same as a code: switched off, no client for this platform, no write access, or `xz` missing. */
  problem?: "off" | "platform" | "read_only" | "no_xz" | null;
  /** Where clients are saved. A `container` folder or an `unnamed` volume is lost with the container. */
  storage?: {
    path: string; kind: "volume" | "folder" | "unnamed" | "container"; name: string | null; freeBytes: number | null;
  } | null;
  current: {
    version: string; edition: "expansion" | "alpha";
    phase: "downloading" | "checking" | "unpacking" | "verifying" | "ready" | "failed";
    received: number; total: number | null; reason: string | null;
  } | null;
}

export interface DashboardSelection {
  selection: string;
  packId: number;
  name: string;
  declaredTarget: string;
  runtimeVersion: string | null;
  clientId: string | null;
  generation: string | null;
  state: "checking" | "waiting_for_client" | "waiting_for_mods" | "resolving" | "resolved"
    | "ready" | "incomplete" | "failed";
  reason: string | null;
  missingMods: readonly {name: string; version: string}[];
  revision: string | null;
  previousRevision: string | null;
  coverage: ApplicationCoverage;
  applications: readonly ApplicationStatus[];
  resolution: {
    finishedAt: string | null;
    outcome: "ran" | "reused" | "joined" | "failed" | null;
    runMs: number | null;
    reused: boolean | null;
  };
}

export interface DashboardSnapshot {
  schema: 1;
  ok: true;
  observedAt: string;
  requestKey: string | null;
  clients: readonly ClientInstallation[];
  missingClients: readonly {
    version: string; build: number | "unknown"; manifest: string | null; selections: readonly string[]; reason: string;
    /** The smallest edition that includes the pack's built-in mods. */
    edition?: "expansion" | "alpha";
  }[];
  downloads?: ClientDownloads;
  /** Every version and pack this controller selected or exported, with its current progress. */
  exports?: {packId: number; version: string; state: string; reason: string | null; missingMods: {name: string; version: string}[]}[];
  /** Every Factorio version and pack this controller has prepared, with its latest result. The key tells
   *  whether the pack's mods or startup settings have changed since. */
  prepared?: readonly {packId: number; version: string; requestKey: string; preparedAt: string; revision: string}[];
  selected: DashboardSelection | null;
}

/** Which parts of the service changed. It never contains them, so read what you need. */
export interface ServiceChange {
  readonly parts: readonly ServicePart[];
  /** The selections that changed. Without this list, any of them can have changed. */
  readonly selections?: readonly string[];
}

export interface AssetService {
  /** Hear of every change in the service. The first call names every part, and so does each one after which something
   *  could have been missed, such as a lost connection. A reader or application token never hears of a change of
   *  `dashboard` or `sources`, because it can't read them. An older service only gets asked, so the listener is then
   *  called for every part once each `pollMs`. */
  onChange(listener: (change: ServiceChange) => void): () => void;
  /** Controller or administrator only. Returns saved observations without starting work. */
  dashboard(): Promise<DashboardSnapshot>;
  /** Controller or administrator only. Starts one background download and returns at once. Follow it in
   *  `dashboard().downloads`. The service uses the Factorio account for this download and never stores it. */
  downloadClient(options: {version: string; edition: "expansion" | "alpha"; username: string; token: string}):
    Promise<ClientDownloads>;
  /** Controller or administrator only. Asks factorio.com whether the account may download this client.
   *  Nothing is downloaded or stored. */
  checkAccount(options: {version: string; edition: "expansion" | "alpha"; username: string; token: string}):
    Promise<{ok: boolean; reason: string | null; refused: boolean}>;
  listSources(): Promise<readonly ArtworkSource[]>;
  listArtwork(id: string, options?: {search?: string; offset?: number; limit?: number}):
    Promise<{id: string; offset: number; total: number; files: readonly OriginalEntry[]}>;
  /** A fresh integrity check of this retained source, independent of any pack. */
  getSourceOriginal(id: string, entry: OriginalEntry): Promise<{bytes: Buffer;
    work?: {reads: number; definitionRuns: number; decodes: number; transforms: number}}>;
  principal(): ServicePack;
  forPack(name: string): ServicePack;
  /** Read one saved result, such as a `prepared` row of the dashboard, even after its selection changed. */
  openRevision(revision: string, options?: {capped?: boolean}): Pick<ServiceSnapshot,
    "revision" | "batch" | "getIcon" | "getIcons" | "getSignalIcon" | "listIcons" | "getInventory" | "getIconMenu" | "getLayers" | "getOriginal">;
  pointer(name: string): Promise<Selection>;
  list(): Promise<readonly string[]>;
  declare(name: string, requirements: AssetRequirements | null): Promise<{application: string; installed: boolean}>;
  inspect(spec: PackSpec): Promise<{installation?: string;
    mods: readonly {id: string; name: string; version: string}[]; missing: readonly MissingSource[]}>;
  select(name: string, spec: PackSpec, options?: {packId?: number; expected?: string | null}): Promise<PackStatus>;
  retry(name: string, generation: string): Promise<PackStatus>;
  remove(name: string, expected?: string): Promise<Selection>;
  upload(pin: Required<ModPin>, stream: Readable | Uint8Array): Promise<Required<ModPin> & {id: string; sha256: string}>;
  stats(): {requests: number; downloads: number; imageBytes: number; hits: number; joined: number};
  close(): Promise<void>;
}
