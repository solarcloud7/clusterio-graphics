import {still} from "./frames.js";

const siloExclusions = {
  base_night_sprite: "night",
  hole_light_sprite: "activity",
  red_lights_back_sprites: "activity",
  red_lights_front_sprites: "activity",
  rocket_glow_overlay_sprite: "activity",
  rocket_shadow_overlay_sprite: "activity",
  hole_frozen: "frozen",
  door_back_frozen: "frozen",
  door_front_frozen: "frozen",
  base_frozen: "frozen",
  base_front_frozen: "frozen",
};

export function assemblies({prototype, visit, gap, exclude}) {
  if (prototype.type === "agricultural-tower") {
    // The parked arm is visible. Even at rest it needs 3D projection, joint
    // orientations and telescoping crops that a flat sprite shift cannot express.
    const parts = prototype.crane?.parts;
    return gap("crane", Array.isArray(parts) && parts.length ? "unsupported-crane-geometry" : "invalid-crane");
  }
  if (prototype.type !== "rocket-silo") return;

  // Closed doors use their own shifts. Open offsets and the robot delivery
  // position describe movement, not additional sprite offsets. Keep the launch
  // and delivery sequences parked even if the caller advances the crafting frame.
  const parked = {frame: 0};
  function part(key, context) {
    if (Object.hasOwn(prototype, key)) visit(prototype[key], key, context);
  }
  part("shadow_sprite", {pick: still, role: "shadow"});
  part("satellite_shadow_animation", {...parked, role: "shadow"});
  part("hole_sprite", {pick: still});
  part("door_back_sprite", {pick: still});
  part("door_front_sprite", {pick: still});
  // The day casing can have an aperture for the robot hatch or cover it.
  if (Object.hasOwn(prototype, "robot_door")) {
    const door = prototype.robot_door;
    if (!door || typeof door !== "object" || Array.isArray(door)) gap("robot_door", "invalid-door");
    else if (Object.hasOwn(door, "animation")) visit(door.animation, "robot_door.animation", parked);
  }
  part("base_day_sprite", {pick: still});
  part("arm_01_back_animation", parked);
  part("arm_02_right_animation", parked);
  part("arm_03_front_animation", parked);
  part("base_front_sprite", {pick: still});
  part("satellite_animation", parked);
  for (const [key, reason] of Object.entries(siloExclusions)) {
    if (Object.hasOwn(prototype, key)) exclude(key, reason);
  }
}
