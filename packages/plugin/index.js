import {Type} from "@sinclair/typebox";
import {controllerConfigFields} from "./web/config.js";

const name = "asset_library";
const response = schema => ({jsonSchema: schema, fromJSON: value => value});

export class LibraryCommand {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.manage";
  static jsonSchema = Type.Object({
    action: Type.Union([Type.Literal("status"), Type.Literal("rebuild")]),
    packId: Type.Integer(),
  }, {additionalProperties: false});
  static Response = response(Type.Object({
    packId: Type.Integer(), state: Type.String(), revision: Type.String(),
    available: Type.Boolean(), coverage: Type.String(), detail: Type.String(),
  }));
  static fromJSON({action, packId}) { return new LibraryCommand(action, packId); }
  constructor(action, packId) { Object.assign(this, {action, packId}); }
}

// An exact Factorio or mod version, and the SHA-256 that names a revision or a file.
const exact = /^\d+\.\d+\.\d+$/, sha256 = /^[a-f0-9]{64}$/;
export const isVersion = value => exact.test(value);
export const isDigest = value => sha256.test(value);

// The last look at these Factorio files failed for a moment. The library looks again when an export needs them.
export const isUnread = ({verification, reason}) => verification === "checking" && !!reason;

const digest = Type.String({pattern: sha256.source});
const count = Type.Integer({minimum: 0});
const dimension = Type.Integer({minimum: 1, maximum: 16384});
const path = Type.String({minLength: 1, maxLength: 8192});
const object = fields => Type.Object(fields, {additionalProperties: false});
const entry = {path, sha256: digest, size: count};
const nullable = Type.Union([dimension, Type.Null()]);
const choice = (...values) => Type.Union(values.map(value => Type.Literal(value)));
const text = Type.String();

// The categories with a size limit in the shared library. Their icons are small enough to send as they are.
export const itemCategories = ["item", "fluid", "recipe", "virtual-signal", "entity", "quality", "asteroid-chunk",
  "technology", "achievement", "space-location"];
export const pictureBatch = 8;
const category = choice(...itemCategories);
const identifier = Type.String({minLength: 1, maxLength: 512});
const snapshot = Type.String({minLength: 1, maxLength: 36});
const release = Type.String({pattern: exact.source, maxLength: 32});
// Artwork belongs to one Factorio version with one mod pack.
const pair = {packId: Type.Integer({minimum: 0}), version: release};
export const instanceChoice = object({instanceId: Type.Integer(), ...pair});
const pixels = Type.Integer({minimum: 1, maximum: 128});

export class ArtworkRequest {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.browse";
  static jsonSchema = Type.Union([
    object({action: Type.Literal("sources")}),
    object({action: Type.Literal("list"), id: digest, search: Type.String({maxLength: 256}),
      offset: count, limit: Type.Integer({minimum: 1, maximum: 200})}),
    object({action: Type.Literal("open"), id: digest,
      file: object({...entry, width: dimension, height: dimension})}),
    object({action: Type.Literal("next"), transfer: Type.String({maxLength: 36}), offset: count}),
    object({action: Type.Literal("items"), search: Type.String({maxLength: 256}), category: Type.Optional(category),
      offset: count, limit: Type.Integer({minimum: 1, maximum: 200}), snapshot: Type.Optional(snapshot), pair: Type.Optional(object(pair))}),
    object({action: Type.Literal("pictures"), snapshot,
      items: Type.Array(object({type: identifier, name: identifier}), {minItems: 1, maxItems: pictureBatch})}),
  ]);
  static Response = response(Type.Union([
    object({error: text, state: Type.Optional(choice("unconfigured", "no_pack", "resolving", "changed"))}),
    object({sources: Type.Array(object({id: digest, kind: Type.Union([Type.Literal("mod"), Type.Literal("installation")]),
      name: Type.String(), version: Type.String(), count}))}),
    object({id: digest, offset: count, total: count,
      files: Type.Array(object({...entry, width: nullable, height: nullable}))}),
    object({part: Type.String(), offset: count, transfer: Type.Optional(Type.String()),
      work: Type.Optional(object({reads: count, definitionRuns: count, decodes: count, transforms: count}))}),
    object({snapshot, pack: object({name: text, revision: digest}), offset: count, total: count,
      categories: Type.Array(object({name: category, count})),
      items: Type.Array(object({category, type: identifier, name: identifier, available: Type.Boolean()}), {maxItems: 200})}),
    object({pictures: Type.Array(Type.Union([
      object({type: identifier, name: identifier, width: pixels, height: pixels, png: text}),
      object({type: identifier, name: identifier, state: choice("missing", "failed")}),
    ]), {maxItems: pictureBatch})}),
  ]));
  static fromJSON(data) { return new ArtworkRequest(data); }
  constructor(data) { Object.assign(this, data); }
}

const maybe = schema => Type.Union([schema, Type.Null()]);
const build = Type.Union([Type.Integer({minimum: 1}), Type.Literal("unknown")]);
const component = object({name: text, version: text});
const coverage = object({
  state: choice("untested", "checking", "complete", "incomplete"),
  checked: count, requiredGaps: count, optionalGaps: count,
});
const client = object({
  id: text, manifest: maybe(digest), version: text, build, edition: choice("full", "steam", "headless", "unknown"),
  platform: text, arch: text, bundled: Type.Array(component),
  verification: choice("checking", "verified", "missing", "rejected", "changed"),
  verifiedAt: maybe(text), reason: maybe(text), selections: Type.Array(text), location: Type.Optional(maybe(text)),
});
const edition = choice("expansion", "alpha");
const downloads = object({
  blocked: maybe(text), account: Type.Boolean(), username: Type.Optional(maybe(text)),
  accountTestedAt: Type.Optional(maybe(text)), accountError: Type.Optional(maybe(text)), accountRefused: Type.Optional(Type.Boolean()), accountChecking: Type.Optional(Type.Boolean()),
  movable: Type.Optional(Type.Boolean()),
  problem: Type.Optional(maybe(choice("off", "platform", "read_only", "no_xz"))),
  storage: Type.Optional(maybe(object({path: text, kind: choice("volume", "folder", "unnamed", "container"),
    name: maybe(text), freeBytes: maybe(count)}))),
  current: maybe(object({version: text, edition,
    phase: choice("downloading", "checking", "unpacking", "verifying", "ready", "failed"),
    received: count, total: maybe(count), reason: maybe(text)})),
});
const selected = object({
  selection: text, packId: Type.Integer(), name: text, declaredTarget: text, runtimeVersion: maybe(text),
  clientId: maybe(text), generation: maybe(text),
  state: choice("checking", "waiting_for_client", "waiting_for_mods", "resolving", "resolved",
    "ready", "incomplete", "failed"),
  reason: maybe(text), missingMods: Type.Array(component), revision: maybe(digest), previousRevision: maybe(digest),
  coverage, applications: Type.Array(object({name: text, coverage})),
  resolution: object({finishedAt: maybe(text), outcome: maybe(choice("ran", "reused", "joined", "failed")),
    runMs: maybe(count), reused: maybe(Type.Boolean())}),
});

const failure = {ok: Type.Literal(false), code: choice("not_configured", "unreachable", "incompatible", "unavailable"), reason: text};
// Each part of the status changes on its own.
const statusParts = {
  clients: Type.Array(client),
  missingClients: Type.Array(object({version: text, build, manifest: maybe(digest),
    selections: Type.Array(text), reason: text, edition: Type.Optional(edition)})),
  exports: Type.Array(object({packId: Type.Integer(), version: text,
    state: choice("ready", "changed", "working", "waiting", "failed"), exportedAt: maybe(text), reason: maybe(text)})),
  choices: Type.Array(instanceChoice),
  downloads: maybe(downloads),
  selected: maybe(selected),
};

export class LibraryStatusRequest {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.status";
  static jsonSchema = object({});
  static Response = response(Type.Union([
    object({schema: Type.Literal(1), ...failure}),
    object({schema: Type.Literal(1), ok: Type.Literal(true), observedAt: text, ...statusParts,
      exports: Type.Optional(statusParts.exports), choices: Type.Optional(statusParts.choices), downloads: Type.Optional(downloads)}),
  ]));
  static fromJSON(data) { return new LibraryStatusRequest(data); }
  constructor(data) { Object.assign(this, data); }
}

// Clusterio's shape for a subscription to several rows. Nothing here is ever deleted.
const updatesOf = rows => object({updates: Type.Array(rows, {minItems: 1})});
const row = (id, rest) => object({id, updatedAtMs: Type.Integer(), isDeleted: Type.Literal(false), ...rest});

// The parts of the status that changed. While the library can't answer, only `library` changes, and the others keep the last answer.
export class LibraryStatusEvent {
  static type = "event";
  static plugin = name;
  static src = "controller";
  static dst = "control";
  static permission = LibraryStatusRequest.permission;
  static jsonSchema = updatesOf(Type.Union([
    row(Type.Literal("library"), {value: Type.Union([object({ok: Type.Literal(true)}), object(failure)])}),
    ...Object.entries(statusParts).map(([id, value]) => row(Type.Literal(id), {value})),
  ]));
  static fromJSON({updates}) { return new LibraryStatusEvent(updates); }
  constructor(updates) { this.updates = updates; }
}

// The items or the files changed, so list them again. Somebody who may only browse learns nothing else.
export class ArtworkChangedEvent {
  static type = "event";
  static plugin = name;
  static src = "controller";
  static dst = "control";
  static permission = ArtworkRequest.permission;
  static jsonSchema = updatesOf(row(choice("items", "files")));
  static fromJSON({updates}) { return new ArtworkChangedEvent(updates); }
  constructor(updates) { this.updates = updates; }
  toJSON() { return {updates: this.updates.map(({value, ...row}) => row)}; }
}

// Names only the version and the pack it is for, which decides the edition. The controller supplies the Factorio account and never sends it to a browser.
export class ClientDownloadRequest {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.manage";
  static jsonSchema = object({version: release, packId: Type.Optional(pair.packId)});
  static Response = response(object({error: Type.Optional(text)}));
  static fromJSON(data) { return new ClientDownloadRequest(data); }
  constructor(data) { Object.assign(this, data); }
}

export class ExportRequest {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.manage";
  static jsonSchema = object(pair);
  static Response = response(object({error: Type.Optional(text)}));
  static fromJSON(data) { return new ExportRequest(data); }
  constructor(data) { Object.assign(this, data); }
}

// Ask whether the library could keep Factorio versions in a folder. Clusterio stores the setting afterwards.
export class GameFolderRequest {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.manage";
  static jsonSchema = object({path: Type.String({minLength: 1, maxLength: 1024})});
  static Response = response(object({error: Type.Optional(text)}));
  static fromJSON(data) { return new GameFolderRequest(data); }
  constructor(data) { Object.assign(this, data); }
}

// Ask factorio.com whether an account works, before or after it is saved. Clusterio stores it, never this plugin.
export class AccountCheckRequest {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "asset_library.manage";
  static jsonSchema = object({account: Type.Optional(object({
    username: Type.String({minLength: 1, maxLength: 256}), token: Type.String({minLength: 1, maxLength: 256})}))});
  static Response = response(object({error: Type.Optional(text)}));
  static fromJSON(data) { return new AccountCheckRequest(data); }
  constructor(data) { Object.assign(this, data); }
}

export const plugin = {
  webEntrypoint: "./web", routes: ["/asset-library"],
  name, title: "Clusterio Asset Library",
  description: "Connect the controller default mod pack to the Factorio Asset Library.",
  controllerEntrypoint: "controller/index.js", ctlEntrypoint: "ctl.js",
  controllerConfigFields,
  permissions: [{
    name: "asset_library.manage", title: "Manage Clusterio Asset Library",
    description: "Check coverage, export artwork, test the Factorio account and download Factorio.", grantByDefault: false,
  }, {
    name: LibraryStatusRequest.permission, title: "View Asset Library status",
    description: "See registered clients, selected pack and declared application coverage.", grantByDefault: false,
  }, {
    name: ArtworkRequest.permission, title: "Browse original artwork",
    description: "View the selected pack's icons and retained PNGs from every imported installation and mod.", grantByDefault: false,
  }],
  messages: [LibraryCommand, ArtworkRequest, LibraryStatusRequest, ClientDownloadRequest, ExportRequest, GameFolderRequest, AccountCheckRequest,
    LibraryStatusEvent, ArtworkChangedEvent],
};
