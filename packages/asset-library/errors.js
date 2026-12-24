/** @type {typeof import("./index.js").errorCodes} */
export const errorCodes = Object.freeze([
  "INVALID_ARGUMENT", "CLOSED", "STALE", "SELECTION_UNAVAILABLE", "INCOMPATIBLE_SERVICE", "UNREACHABLE",
  "TIMEOUT", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "REQUEST_REFUSED", "SERVICE_UNAVAILABLE",
  "SERVICE_FAILED", "INVALID_RESPONSE", "INCOMPLETE_INVENTORY",
]);

// Add a stable code to an error and keep everything else it says. A plain assignment would fail
// for an aborted request, whose own numeric code is read-only.
/** @param {import("./index.js").AssetErrorCode} code @param {any} error @param {object} [details] */
export function coded(code, error, details) {
  Object.assign(error, details);
  return Object.defineProperty(error, "code", {value: code, enumerable: true, configurable: true, writable: true});
}

/** @param {import("./index.js").AssetErrorCode} code @param {string} message @param {object} [details] */
export const failure = (code, message, details) => coded(code, new Error(message), details);
export const invalid = message => coded("INVALID_ARGUMENT", new TypeError(message));
export const hasCode = error => errorCodes.includes(error?.code);

/** @type {Record<number, import("./index.js").AssetErrorCode>} */
const statuses = {401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT",
  408: "SERVICE_UNAVAILABLE", 429: "SERVICE_UNAVAILABLE", 502: "SERVICE_UNAVAILABLE", 503: "SERVICE_UNAVAILABLE", 504: "SERVICE_UNAVAILABLE"};
// `fetch` has no codes of its own. Undefined if the error says nothing about the network.
/** @returns {import("./index.js").AssetErrorCode | undefined} */
export function networkCode(error) {
  if (error?.name === "TimeoutError") return "TIMEOUT";
  if (error?.name === "TypeError" && ["fetch failed", "terminated"].includes(error.message)) return "UNREACHABLE";
}

export const statusCode = status => statuses[status] ?? (status >= 400 && status < 500 ? "REQUEST_REFUSED" : "SERVICE_FAILED");
