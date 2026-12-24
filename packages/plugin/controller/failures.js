import {errorCodes} from "@solarcloud7/clusterio-asset-library";

// What can fail, as the log names it.
export const areas = Object.freeze(["synchronization", "status", "items", "files", "inventory", "pack", "connection",
  "process", "download", "account test"]);

// Text from packs, settings and other programs reaches the log and the page. A line break in it would look like
// another entry. Anything can be thrown, and some of it can't even be turned into text.
const unknown = "Unknown error";
function safely(read) {
  try { return read(); } catch { return unknown; }
}
export const oneLine = value => safely(() => String(value).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").slice(0, 4000));
export const quote = value => oneLine(JSON.stringify(value) ?? value).slice(0, 100);
// Only the trace of an unexpected error has several lines.
const trace = error => safely(() => error.stack
  ? [oneLine(error.message), ...error.stack.split("\n").filter(line => /^ +at /.test(line))].join("\n") : oneLine(error));

export function tidy(logger) {
  const write = level => (text, ...errors) => logger[level]([oneLine(text), ...errors.map(trace)].join("\n"));
  return {error: write("error"), warn: write("warn"), audit: write("audit"), info: write("info")};
}

// Someone can ask for any number of files. Forgetting the oldest failure only means that it is logged again.
const remembered = 500;

// Name each network failure. An unrecognized failure says nothing about the service.
const networkErrors = new Set(["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH",
  "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT"]);

export const isOutage = error => error?.status >= 500 || error?.status === 408 || error?.status === 429
  || error?.name === "TimeoutError" || networkErrors.has(error?.cause?.code);
export const isRejection = error => [401, 403, 409].includes(error?.status) || error?.code === "INCOMPATIBLE_SERVICE";
export const isTimeout = error => error?.name === "TimeoutError"
  || ["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(error?.cause?.code);
// There was no answer at all. The library is stopped, too slow or not trusted.
export const isUnanswered = error => isTimeout(error) || error?.code === "UNREACHABLE";

// The plugin ended this request itself, because it stops or uses another connection now.
export const isEnded = error => error?.code === "CLOSED";

// An error whose message was written for the page.
export const plain = message => Object.assign(new Error(message), {reason: oneLine(message)});

// Why the library couldn't prepare a pack. A dump that isn't JSON would show a part of itself.
export const unprepared = text => /(valid|end of|after|in) JSON\b/.test(text) ? "The data that Factorio wrote for this mod pack can't be read." : oneLine(text);

// For the log. A failed fetch says why only in its cause.
export function describeError(error) {
  const message = oneLine(error?.message ?? unknown), {cause} = error ?? {}, why = cause && oneLine(cause.code ?? cause.message ?? unknown);
  return why && !message.includes(why) ? message + " (" + why + ")" : message;
}

// For the page and other plugins. The text of the service stays in the log.
export function explain(error) {
  const {reason, code, status, message} = error ?? {};
  if (reason) return oneLine(reason);
  if (code === "INCOMPATIBLE_SERVICE") return oneLine(message);
  if (isEnded(error)) return "The connection to the Asset Library was replaced. Try again.";
  if (isTimeout(error)) return "The Asset Library took too long to answer.";
  if (isUnanswered(error)) return "The controller could not reach the Asset Library.";
  if (status === 401) return "The Asset Library doesn't accept the controller's token.";
  if (status === 403) return "The Asset Library doesn't allow this controller to do that.";
  if (status === 409) return "The Asset Library has something else than this controller selected.";
  if (status === 500) return "The Asset Library failed. Its log says why.";
  if (isOutage(error)) return "The Asset Library couldn't do this right now.";
  return "The Asset Library gave an unexpected answer. The controller's log says more.";
}

// Log a failure once, until its reason changes or it works again. While the library can't be reached, everything
// fails and the network names one reason after another, so that counts as a single failure. An `area` can have
// several operations, such as one for each file. One that works says nothing about the others.
export function failureLog(logger) {
  const told = new Map();

  function tell(area, text, {key = text, outage = false, unexpected, operation = area} = {}) {
    if (!areas.includes(area)) throw new Error("Unknown area " + area);
    // The library uses the same words for many failures. The same words elsewhere are still news.
    const known = [...told.values()].some(failure => failure.area === area && failure.key === key && !failure.again);
    const id = JSON.stringify([operation, key]);
    told.delete(id);
    told.set(id, {area, operation, key, outage});
    if (told.size > remembered) told.delete(told.keys().next().value);
    if (known) return;
    if (unexpected) logger.error(text, unexpected);
    else logger.warn(text);
  }

  // Forget the failures that ended, and say whether none of the others in the same area has the same reason.
  function end(ended) {
    const gone = [...told].filter(([, failure]) => ended(failure));
    for (const [id] of gone) told.delete(id);
    return gone.some(([, {area, key}]) => ![...told.values()].some(failure => failure.area === area && failure.key === key));
  }

  function answered() {
    const back = end(({outage}) => outage);
    if (back) logger.info("The Asset Library can be reached again.");
    return back;
  }

  return {
    tell,
    failed(area, error, operation = area) {
      // Why the connection was replaced is logged there. This says nothing about the library.
      if (isEnded(error)) return;
      const {reason, status, local, code} = error ?? {}, key = describeError(error), outage = isOutage(error) && !status;
      if (status || local) answered();
      if (outage && [...told.values()].some(failure => failure.outage && !failure.again)) return;
      const expected = reason || status || errorCodes.includes(code);
      tell(area, "Asset Library " + area + " failed. " + key, {key, outage, operation, unexpected: expected ? undefined : error});
    },
    // Only call this after an answer of the library, never for one that was already here.
    worked(area, operation = area) {
      const back = answered();
      if (end(failure => failure.operation === operation) && !back) logger.info("Asset Library " + area + " works again.");
    },
    forget(area) { end(({operation}) => operation === area); },
    // Somebody who asks for another try wants to see how it went.
    again() { for (const failure of told.values()) failure.again = true; },
  };
}
