// Variations on the agreed status examples.
import {statusFixtures} from "./status-fixtures.mjs";

const {ready} = statusFixtures;

export const client = change => ({...ready.clients[0], ...change});
export const pack = change => ({...ready.selected, name: "My Pack", applications: [],
  coverage: {...ready.selected.coverage, checked: 214}, ...change});
export const status = change => ({...ready, clients: [], missingClients: [], selected: null, ...change});
