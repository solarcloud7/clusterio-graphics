// Clusterio renders these fields in its existing administration UI.
export const controllerConfigFields = {
  "graphics.service_url": {
    type: "string", optional: true, title: "Asset Library service URL",
    description: "Set the controller token in FACTORIO_ASSET_CONTROLLER_TOKEN. Clear this URL to disable sync.",
  },
  "graphics.service_selection": {
    type: "string", initialValue: "clusterio.default", title: "Service selection",
    description: "Use a separate name for each controller sharing the service.",
  },
  "graphics.game_version": {
    type: "string", optional: true, title: "Exact Factorio version for partial targets",
    description: "For a pack targeting 2.1, pin an installed release such as 2.1.25.",
  },
};
