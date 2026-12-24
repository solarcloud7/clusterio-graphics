// The picture of a pipe for each combination of connected sides. The names are Factorio's own.
export const pipeTypes = Object.freeze(["pipe", "infinity-pipe"]);

export const pipeRuleVersion = 1;

// What a layer is. A body is ordinary artwork. So is a glow, which the game then draws once more as a light.
export const layerRoles = Object.freeze(["body", "shadow", "light", "glow"]);

// North counts 1, east 2, south 4 and west 8.
export const pipePictures = Object.freeze(["straight_vertical_single", "ending_up", "ending_right", "corner_up_right",
  "ending_down", "straight_vertical", "corner_down_right", "t_right", "ending_left", "corner_up_left",
  "straight_horizontal", "t_up", "corner_down_left", "t_left", "t_down", "cross"]);

// Say for each side whether the pipe is connected there. All four must be known, because a wrong guess is a wrong picture.
export function pipePicture(sides) {
  const connected = ["north", "east", "south", "west"].map(side => sides?.[side]);
  if (!connected.every(value => typeof value === "boolean")) throw new TypeError("Expected true or false for each side");
  return pipePictures[connected.reduce((sum, value, i) => sum + (value ? 2 ** i : 0), 0)];
}
