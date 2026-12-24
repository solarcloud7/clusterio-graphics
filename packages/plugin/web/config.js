// The selection of a controller that names none. The service has the same one.
export const defaultSelection = "clusterio.default";

// Clusterio renders these fields in its existing administration UI.
export const controllerConfigFields = {
  "asset_library.run_library": {
    type: "boolean", initialValue: true, restartRequired: true, title: "Run the Asset Library on this controller",
    description: "Prepares artwork in its own process beside the controller. Not used while an external library is set.",
  },
  "asset_library.game_directory": {
    type: "string", optional: true, title: "Folder for Factorio game files",
    description: "Each full Factorio version gets its own folder in here. In Docker, make this a volume. "
      + "Defaults to a folder beside the controller's database.",
  },
  "asset_library.service_url": {
    type: "string", optional: true, title: "External Asset Library address",
    description: "Only for a library that runs elsewhere. Set its token in FACTORIO_ASSET_CONTROLLER_TOKEN.",
  },
  "asset_library.service_selection": {
    type: "string", initialValue: defaultSelection, title: "Service selection",
    description: "Use a separate name for each controller sharing the service.",
  },
  "asset_library.instance_artwork": {
    type: "object", initialValue: {}, title: "Artwork chosen for instances",
    description: "Factorio version and mod pack to export for an instance, by its ID. Set on the Asset Library page.",
  },
  "asset_library.game_version": {
    type: "string", optional: true, title: "Exact Factorio version for partial targets",
    description: "For a pack targeting 2.1, pin an installed release such as 2.1.25.",
  },
};
