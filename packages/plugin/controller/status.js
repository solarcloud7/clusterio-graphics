import {Value} from "@sinclair/typebox/value";
import {LibraryStatusRequest} from "../index.js";

const failure = (code, reason) => ({schema: 1, ok: false, code, reason});
const incompatible = () => failure("incompatible", "The service does not support this status format.");

function pending(job, pack) {
  return {
    selection: job.name, packId: pack.id, name: pack.name, declaredTarget: pack.factorioVersion,
    runtimeVersion: job.spec?.game ?? null, clientId: null, generation: null,
    state: job.spec ? "checking" : "failed",
    reason: job.spec ? "Waiting for the current selection." : "Check the pack version, startup settings and mod pins.",
    missingMods: [], revision: null, previousRevision: null, applications: [],
    coverage: {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0},
    resolution: {finishedAt: null, outcome: null, runMs: null, reused: null},
  };
}

export function attachStatus(controller, current) {
  controller.handle(LibraryStatusRequest, async () => {
    const {client, job, pack} = current();
    if (!client) return failure("not_configured", "Configure the Asset Library connection on the controller.");
    if (job?.state === "incompatible") return failure("incompatible", job.detail);
    try {
      const {requestKey, ...snapshot} = await client.dashboard();
      const now = current();
      if (now.job !== job || now.client !== client || now.pack !== pack) {
        return failure("unavailable", "The selected pack changed. Refresh status.");
      }
      if (!Value.Check(LibraryStatusRequest.Response.jsonSchema, snapshot) || !snapshot.ok) return incompatible();
      const selected = snapshot.selected;
      if (!pack || pack.isDeleted) snapshot.selected = null;
      else if (!job.spec || requestKey !== job.spec.inputKey || selected?.packId !== pack.id ||
          selected.selection !== job.name || selected.runtimeVersion !== job.spec.game) {
        snapshot.selected = pending(job, pack);
      } else {
        selected.name = pack.name;
        selected.declaredTarget = pack.factorioVersion;
      }
      return snapshot;
    } catch (error) {
      if (error.status === 404) return incompatible();
      if (error instanceof TypeError && error.cause || error.name === "TimeoutError") {
        return failure("unreachable", "The controller could not reach the Asset Library.");
      }
      return failure("unavailable", "Could not retrieve Asset Library status.");
    }
  });
}
