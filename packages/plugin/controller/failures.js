// What can fail, as the log names it.
export const areas = Object.freeze(["synchronization", "status", "items", "files", "inventory", "pack", "connection",
  "process", "download", "account test"]);

// Name each network failure. An unrecognized failure says nothing about the service.
const networkErrors = new Set(["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH",
  "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT"]);

export const isOutage = ({status, name, cause}) =>
  status >= 500 || status === 408 || status === 429 || name === "TimeoutError" || networkErrors.has(cause?.code);
export const isRejection = ({status, code}) => [401, 403, 409].includes(status) || code === "INCOMPATIBLE_SERVICE";
export const isTimeout = ({name, cause}) =>
  name === "TimeoutError" || ["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(cause?.code);
// There was no answer at all. The library is stopped, too slow or not trusted.
export const isUnanswered = error => isTimeout(error) || error instanceof TypeError && !!error.cause;

// An error whose message was written for the page.
export const plain = message => Object.assign(new Error(message), {reason: message});

// For the log. A failed fetch says why only in its cause.
export function describeError({message, cause}) {
  const why = cause && (cause.code ?? cause.message);
  return why && !message.includes(why) ? message + " (" + why + ")" : message;
}

// For the page and other plugins. The text of the service stays in the log.
export function explain(error) {
  const {reason, code, status, message} = error;
  if (reason) return reason;
  if (code === "INCOMPATIBLE_SERVICE") return message;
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
// fails and the network names one reason after another, so that counts as a single failure.
export function failureLog(logger) {
  const told = new Map();

  function tell(area, text, {key = text, unanswered = false, unexpected} = {}) {
    if (!areas.includes(area)) throw new Error("Unknown area " + area);
    const known = told.get(key);
    told.set(key, {affected: new Set(known?.affected).add(area), unanswered});
    if (known && !known.again) return;
    if (unexpected) logger.error(text + "\n" + unexpected.stack);
    else logger.warn(text);
  }

  // Forget the failures that ended, and say whether there were any.
  function end(ended) {
    const keys = [...told].filter(([, failure]) => ended(failure)).map(([key]) => key);
    for (const key of keys) told.delete(key);
    return keys.length > 0;
  }

  function answered() {
    const back = end(({unanswered}) => unanswered);
    if (back) logger.info("The Asset Library can be reached again.");
    return back;
  }

  return {
    tell,
    failed(area, error) {
      const {reason, status, local, code} = error, key = describeError(error), unanswered = isUnanswered(error);
      if (status || local) answered();
      if (unanswered && [...told.values()].some(failure => failure.unanswered && !failure.again)) return;
      const expected = unanswered || reason || status || code === "INCOMPATIBLE_SERVICE";
      tell(area, "Asset Library " + area + " failed. " + key, {key, unanswered, unexpected: expected ? undefined : error});
    },
    worked(area) {
      const back = answered();
      if (end(({affected}) => affected.has(area)) && !back) logger.info("Asset Library " + area + " works again.");
    },
    forget(area) { end(({affected}) => affected.has(area)); },
    // Somebody who asks for another try wants to see how it went.
    again() { for (const failure of told.values()) failure.again = true; },
  };
}
