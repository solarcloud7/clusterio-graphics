// Entities that are part of a pipeline. Their pictures don't belong to a graphics set.
import {still} from "./frames.js";

export function fluids({prototype, side, sides, visit, visitSide, gap, exclude}) {
  const has = key => Object.hasOwn(prototype, key);
  function ownSide(node, path) {
    visitSide(node, path, side);
    if (node && Object.hasOwn(node, "north")) for (const other of sides) if (other !== side && Object.hasOwn(node, other)) exclude(path + "." + other, "direction");
  }
  switch (prototype.type) {
    case "storage-tank": {
      const {picture, ...others} = prototype.pictures ?? {};
      ownSide(picture, "pictures.picture");
      for (const key of Object.keys(others)) {
        if (key === "frozen_patch") exclude("pictures." + key, "frozen");
        // The window and what is behind it depend on the fluid and its level.
        else gap("pictures." + key, "unsupported-fluid");
      }
      return;
    }
    case "pipe-to-ground":
      ownSide(prototype.pictures, "pictures");
      for (const key of ["visualization", "disabled_visualization"]) if (has(key)) exclude(key, "interface");
      return;
    case "pump":
    case "valve":
      visit(prototype.animations, "animations");
      if (has("glass_pictures")) visit(prototype.glass_pictures, "glass_pictures", {pick: still});
      if (has("fluid_animation")) gap("fluid_animation", "unsupported-fluid");
      if (has("wagon_connection_graphics")) exclude("wagon_connection_graphics", "transition");
  }
}
