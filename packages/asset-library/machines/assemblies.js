const siloExclusions = {
  base_night_sprite: "night",
  hole_light_sprite: "light",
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

export function assemblies({prototype, visit, gap, exclude, options}) {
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
  function part(key) {
    if (!Object.hasOwn(prototype, key)) return;
    if (!options.includeShadows && (key === "shadow_sprite" || key === "satellite_shadow_animation")) {
      return exclude(key, "shadow");
    }
    visit(prototype[key], key, parked);
  }
  part("shadow_sprite");
  part("satellite_shadow_animation");
  part("hole_sprite");
  part("door_back_sprite");
  part("door_front_sprite");
  // The day casing can have an aperture for the robot hatch or cover it.
  if (Object.hasOwn(prototype, "robot_door")) {
    const door = prototype.robot_door;
    if (!door || typeof door !== "object" || Array.isArray(door)) gap("robot_door", "invalid-door");
    else if (Object.hasOwn(door, "animation")) visit(door.animation, "robot_door.animation", parked);
  }
  part("base_day_sprite");
  part("arm_01_back_animation");
  part("arm_02_right_animation");
  part("arm_03_front_animation");
  part("base_front_sprite");
  part("satellite_animation");
  for (const [key, reason] of Object.entries(siloExclusions)) {
    if (Object.hasOwn(prototype, key)) exclude(key, reason);
  }
}
