import {pipePictures, pipeRuleVersion} from "@solarcloud7/clusterio-asset-library/pipes";
import {check} from "../storage/store.js";
import {checkRegion} from "./selection.js";
import {layersOf, tables} from "./tables.js";

const types = ["pipe", "infinity-pipe"];

function pipe(pack, {pictures}) {
  return {pictures: Object.fromEntries(pipePictures.map(name => {
    check(pictures?.[name], "Missing pipe picture " + name);
    return [name, layersOf(pack, pictures[name]).map(({entry, region, style, source}) => {
      checkRegion(entry, region);
      return {...style, region, source};
    })];
  }))};
}

// Every kind of pipe of a pack in one answer, with a named picture for each combination of connected sides.
export const pipeTables = pack => tables(pack, pipeRuleVersion, type => types.includes(type), pipe);
