function directionalPictures({prototype, side, sides, record, visit, gap, exclude, hasArt}) {
  const {pictures} = prototype;
  if (!record(pictures)) return gap("pictures", "missing-graphics");
  for (const [key, value] of Object.entries(pictures)) {
    if (!sides.includes(key) && hasArt(value)) gap("pictures." + key, "unsupported-artwork");
  }
  const boiler = prototype.type === "boiler";
  // Only a two-direction generator can use an axis in place of an absent opposite pose.
  if (!boiler && prototype.two_direction_only === true && !Object.hasOwn(pictures, side)) {
    if (side === "south") side = "north";
    if (side === "west") side = "east";
  }
  const path = "pictures." + side;
  const pose = pictures[side];
  if (!record(pose)) return gap(path, "missing-direction");
  const body = boiler ? "structure" : "animation";
  visit(pose[body], path + "." + body, {sourceCentre: true});
  if (boiler && Object.hasOwn(pose, "patch")) {
    visit(pose.patch, path + ".patch", {renderLayer: "higher-object-under", sourceCentre: true});
  }
  for (const [key, value] of Object.entries(pose)) {
    if (key === body || (boiler && key === "patch")) continue;
    const part = path + "." + key;
    if (boiler && (key === "fire" || key === "fire_glow")) exclude(part, "activity");
    else if (!boiler && key === "frozen_patch") exclude(part, "frozen");
    else if (hasArt(value)) gap(part, "unsupported-artwork");
  }
}

function heat({prototype, exclude, gap, hasArt, record}, field) {
  const source = prototype[field];
  if (!record(source)) return;
  for (const [key, value] of Object.entries(source)) {
    const path = field + "." + key;
    if (key === "pipe_covers" || key === "heat_pipe_covers") exclude(path, "connections");
    else if (key === "heat_picture") exclude(path, "activity");
    else if (key === "heat_glow") exclude(path, "light");
    else if (hasArt(value)) gap(path, "unsupported-artwork");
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
      if (Object.hasOwn(prototype, "lower_layer_picture")) visit(prototype.lower_layer_picture, "lower_layer_picture");
      if (Object.hasOwn(prototype, "heat_lower_layer_picture")) exclude("heat_lower_layer_picture", "activity");
      if (Object.hasOwn(prototype, "working_light_picture")) exclude("working_light_picture", "light");
      for (const key of ["connection_patches_connected", "connection_patches_disconnected",
        "heat_connection_patches_connected", "heat_connection_patches_disconnected"]) {
        if (Object.hasOwn(prototype, key)) exclude(key, "connections");
      }
      heat(selection, "heat_buffer");
  }
}
