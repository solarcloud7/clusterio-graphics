/** Factorio's name of the picture for one combination of connected sides. */
export type PipePicture = "straight_vertical_single" | "ending_up" | "ending_right" | "corner_up_right" | "ending_down"
  | "straight_vertical" | "corner_down_right" | "t_right" | "ending_left" | "corner_up_left" | "straight_horizontal"
  | "t_up" | "corner_down_left" | "t_left" | "t_down" | "cross";

export const pipeRuleVersion: 1;
export const pipePictures: readonly PipePicture[];
/** The picture for a pipe that is connected on the sides that are true. */
export function pipePicture(sides: {north: boolean; east: boolean; south: boolean; west: boolean}): PipePicture;
