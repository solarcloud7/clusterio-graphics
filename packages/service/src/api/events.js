import {serviceParts} from "@solarcloud7/clusterio-asset-library";
import {accept} from "../refusal.js";

// An application needs one. The rest is room for its restarts and for several applications with one token.
const maxStreams = 16;
// A listener that doesn't read is cut off. It gets everything again when it connects the next time.
const maxWaiting = 64 * 1024;

// Server-sent events over one open answer for each listener. The first message names every part, so a first read, a
// lost connection and a missed message are the same for the listener.
export function eventStreams(service, keepAliveMs = 2_000) {
  const open = new Map();
  let closed = false;

  function start(response, role) {
    accept(!closed, "The Asset Library is stopping.", 503);
    // The role is one object for each token.
    accept([...open.values()].filter(other => other.role === role).length < maxStreams,
      "This token has too many open event streams.", 503);
    // As for reading them: every token may see the names of the selections, and only a controller the rest.
    const visible = role.admin || role.selection ? serviceParts : ["selections"];
    function write(text) {
      response.write(text);
      if (response.writableLength > maxWaiting) response.destroy();
      if (response.destroyed) stop();
    }
    function send({parts, selections}) {
      parts = parts.filter(part => visible.includes(part));
      if (parts.length) write("data: " + JSON.stringify({parts, selections}) + "\n\n");
    }
    const leave = service.onChange(send);
    // A service that froze or vanished closes nothing. Without this sign of life, a listener couldn't tell that from a
    // quiet service. It also finds a listener that vanished.
    const timer = setInterval(write, keepAliveMs, ":\n\n");
    timer.unref();
    function stop() {
      clearInterval(timer);
      leave();
      open.delete(response);
    }
    open.set(response, {role, stop});
    response.once("close", stop);
    // Without `close`, the connection would stay open after the end and hold up the shutdown.
    response.writeHead(200, {"content-type": "text/event-stream", connection: "close", "x-accel-buffering": "no"});
    send({parts: serviceParts});
  }

  return {start, close() {
    closed = true;
    for (const [response, {stop}] of [...open]) {
      stop();
      // Whoever doesn't read can't hold up the shutdown either.
      if (response.writableLength) response.destroy();
      else response.end();
    }
  }};
}
