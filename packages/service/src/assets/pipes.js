import {pipePictures, pipeRuleVersion} from "@solarcloud7/clusterio-asset-library/pipes";
import {check} from "../storage/store.js";
import {checkRegion, sourceFile} from "./selection.js";
import {frame} from "./sprites.js";
import {describeSource, tables} from "./tables.js";

function pipe(pack, type, name, {pictures}) {
  const layers = picture => {
    const sprites = Object.values(pictures[picture]?.layers ?? [pictures[picture]]);
    check(sprites.length, "Missing pipe picture " + picture);
    return sprites.map(sprite => {
      check(sprite?.filename, "Missing pipe picture " + picture);
      const {region, scale, shift, tint, blend} = frame(sprite, {}, {}), entry = sourceFile(pack, sprite.filename);
      checkRegion(entry, region);
      return {region, scale, shift, tint, blend, shadow: sprite.draw_as_shadow === true, source: describeSource(sprite.filename, entry)};
    });
  };
  return {type, name, pictures: Object.fromEntries(pipePictures.map(picture => [picture, layers(picture)]))};
}

// Every kind of pipe of a pack in one answer, with a named picture for each combination of connected sides.
export const pipeTables = pack => tables(pack, pipeRuleVersion, prototype => prototype.pictures?.straight_vertical_single, pipe);
