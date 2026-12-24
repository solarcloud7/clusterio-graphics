import {still} from "./frames.js";

function directionalPictures({prototype, side, sides, record, visit, gap, exclude}) {
  const {pictures} = prototype;
  if (!record(pictures)) return gap("pictures", "missing-graphics");
  const boiler = prototype.type === "boiler";
  // Only a two-direction generator can use an axis in place of an absent opposite pose.
  if (!boiler && prototype.two_direction_only === true && !Object.hasOwn(pictures, side)) {
    if (side === "south") side = "north";
    if (side === "west") side = "east";
  }
  for (const other of sides) if (other !== side && Object.hasOwn(pictures, other)) exclude("pictures." + other, "direction");
  const path = "pictures." + side;
  const pose = pictures[side];
  if (!record(pose)) return gap(path, "missing-direction");
  const body = boiler ? "structure" : "animation";
  visit(pose[body], path + "." + body, {sourceCentre: true});
  if (boiler && Object.hasOwn(pose, "patch")) {
    visit(pose.patch, path + ".patch", {renderLayer: "higher-object-under", sourceCentre: true, pick: still});
  }
  for (const [key, reason] of boiler ? [["fire", "activity"], ["fire_glow", "activity"]] : [["frozen_patch", "frozen"]]) {
    if (Object.hasOwn(pose, key)) exclude(path + "." + key, reason);
  }
}

function heat({prototype, exclude, record}, field) {
  const source = prototype[field];
  if (!record(source)) return;
  for (const [key, reason] of [["pipe_covers", "connections"], ["heat_pipe_covers", "connections"],
    ["heat_picture", "activity"], ["heat_glow", "activity"]]) {
    if (Object.hasOwn(source, key)) exclude(field + "." + key, reason);
  }
}

export function direct(selection) {
  const {prototype, visit, exclude, animations} = selection;
  switch (prototype.type) {
    case "lab":
      return animations(prototype, "", "off_animation", "on_animation");
    case "burner-generator":
      return animations(prototype, "", "idle_animation", "animation", {sourceCentre: true});
    case "generator":
    case "boiler":
      if (prototype.energy_source?.type === "heat") heat(selection, "energy_source");
      return directionalPictures(selection);
    case "reactor":
      // The common picture selector draws the reactor itself after its lower body.
      if (Object.hasOwn(prototype, "lower_layer_picture")) visit(prototype.lower_layer_picture, "lower_layer_picture", {pick: still});
      if (Object.hasOwn(prototype, "heat_lower_layer_picture")) exclude("heat_lower_layer_picture", "activity");
      if (Object.hasOwn(prototype, "working_light_picture")) exclude("working_light_picture", "activity");
      for (const key of ["connection_patches_connected", "connection_patches_disconnected",
        "heat_connection_patches_connected", "heat_connection_patches_disconnected"]) {
        if (Object.hasOwn(prototype, key)) exclude(key, "connections");
      }
      heat(selection, "heat_buffer");
  }
}
