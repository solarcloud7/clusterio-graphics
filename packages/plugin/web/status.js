import {LibraryStatusRequest} from "../index.js";

export function libraryStatusClient(control) {
  return Object.freeze({
    getStatus() { return control.send(new LibraryStatusRequest({})); },
  });
}
