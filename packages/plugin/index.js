import {Type} from "@sinclair/typebox";

export const chunkSize = 192 * 1024;
const name = "graphics";
const data = Type.String({maxLength: 4 * chunkSize / 3});
const response = schema => ({jsonSchema: schema, fromJSON: value => value});

export class GraphicsTransfer {
  static type = "request";
  static plugin = name;
  static src = "controller";
  static dst = "host";
  static jsonSchema = Type.Object({
    job: Type.String({pattern: "^[a-f0-9-]{36}$"}),
    action: Type.Union(["begin", "write", "build", "read", "release"].map(s => Type.Literal(s))),
    file: Type.String({maxLength: 70}),
    offset: Type.Integer({minimum: 0, maximum: 256 * 1024 ** 2}),
    data,
  }, {additionalProperties: false});
  static Response = response(Type.Object({data, size: Type.Integer({minimum: 0})}));
  static fromJSON(json) { return new GraphicsTransfer(json); }
  constructor({job, action, file = "", offset = 0, data = ""}) {
    Object.assign(this, {job, action, file, offset, data});
  }
}

export class GraphicsCommand {
  static type = "request";
  static plugin = name;
  static src = "control";
  static dst = "controller";
  static permission = "graphics.manage";
  static jsonSchema = Type.Object({
    action: Type.Union([Type.Literal("status"), Type.Literal("rebuild")]),
    packId: Type.Integer(),
  }, {additionalProperties: false});
  static Response = response(Type.Object({
    packId: Type.Integer(), state: Type.String(), revision: Type.String(),
    available: Type.Boolean(), detail: Type.String(),
  }));
  static fromJSON({action, packId}) { return new GraphicsCommand(action, packId); }
  constructor(action, packId) { Object.assign(this, {action, packId}); }
}

export const plugin = {
  name, title: "Clusterio Asset Library",
  description: "Build icon catalogs on one host and share them across controller plugins.",
  hostEntrypoint: "host.js", controllerEntrypoint: "controller.js", ctlEntrypoint: "ctl.js",
  controllerConfigFields: {
    "graphics.host_id": {
      type: "number", optional: true, title: "Catalog build host ID",
      description: "Use a host with the matching full client and mods. Clear to disable builds.",
    },
    "graphics.pack_overrides": {
      type: "object", initialValue: {}, access: ["controller", "control"],
      title: "Verified legacy pack inputs",
      description: "Pin a verified export, exact client version and enabled mods by pack ID. See docs/clusterio.md.",
    },
  },
  hostConfigFields: {
    "graphics.data_directory": {
      type: "string", optional: true, title: "Client data directory",
      description: "Full Factorio client data directory on the build host. Leave empty on other hosts.",
    },
  },
  permissions: [{
    name: "graphics.manage", title: "Manage Clusterio Asset Library",
    description: "Check catalog status and request rebuilds.", grantByDefault: false,
  }],
  messages: [GraphicsTransfer, GraphicsCommand],
};
