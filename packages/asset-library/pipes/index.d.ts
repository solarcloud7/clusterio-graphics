/** Factorio's name of the picture for one combination of connected sides. */
export type PipePicture = "straight_vertical_single" | "ending_up" | "ending_right" | "corner_up_right" | "ending_down"
  | "straight_vertical" | "corner_down_right" | "t_right" | "ending_left" | "corner_up_left" | "straight_horizontal"
  | "t_up" | "corner_down_left" | "t_left" | "t_down" | "cross";

/** What a layer is. A body is ordinary artwork. So is a glow, which the game then draws once more as a light. */
export const layerRoles: readonly ["body", "shadow", "light", "glow"];
export type LayerRole = (typeof layerRoles)[number];

export interface Region { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** How to draw a layer. Draw the layers of a picture in their order. */
export interface LayerStyle {
  readonly role: LayerRole;
  /** The size of one sheet pixel, where 1 means 32 pixels for each tile. */
  readonly scale: number;
  /** In tiles, from the centre of the entity. */
  readonly shift: readonly [number, number];
  /** Red, green, blue and alpha from 0 to 1. */
  readonly tint: readonly number[];
  readonly blend: string;
}

/** The types of prototypes that are pipes. */
export const pipeTypes: readonly ["pipe", "infinity-pipe"];
export const pipeRuleVersion: 1;
export const pipePictures: readonly PipePicture[];
/** The picture for a pipe that is connected on the sides that are true. */
export function pipePicture(sides: {north: boolean; east: boolean; south: boolean; west: boolean}): PipePicture;
