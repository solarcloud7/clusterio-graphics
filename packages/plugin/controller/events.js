import {isDeepStrictEqual} from "node:util";

// Tell the open pages which parts of a state changed, with one event for everything that changed together.
// Clusterio checks the permission of `Event` when a page subscribes. `onWatch` runs for each page that does.
export function announcer(controller, Event, onWatch) {
  const rows = new Map(), pages = new Set();
  let last = 0;

  controller.subscriptions.handle(Event, async ({action, filters, lastRequestTimeMs}, src) => {
    // A page that somebody left replaces its subscription with an empty one.
    if (action === "unsubscribe" || filters.isEmpty()) {
      pages.delete(src.id);
      return null;
    }
    pages.add(src.id);
    onWatch();
    // Answer with what is known. The page already gets events, so an answer that waited for the library could
    // arrive after a newer one and undo it.
    const missed = [...rows.values()].filter(({updatedAtMs}) => updatedAtMs > lastRequestTimeMs);
    return missed.length ? new Event(missed) : null;
  });

  return {
    row: id => rows.get(id),
    set(values) {
      const changed = Object.entries(values).filter(([id, value]) => !rows.has(id) || !isDeepStrictEqual(rows.get(id).value, value));
      if (!changed.length) return;
      // A page asks for everything after its last event and ignores a second one with the same time.
      last = Math.max(Date.now(), last + 1);
      const updates = changed.map(([id, value]) => {
        // Clusterio sends the answer to a new page a moment after it was given. It holds the same row, so it can't
        // bring back a value from before this change.
        const row = rows.get(id) ?? {id, isDeleted: false};
        rows.set(id, row);
        return Object.assign(row, {updatedAtMs: last, value});
      });
      controller.subscriptions.broadcast(new Event(updates));
    },
    // Clusterio doesn't say when a tab was closed or lost the permission. This throws then.
    watched() {
      for (const id of pages) try { controller.wsServer.controlConnections.get(id).user.checkPermission(Event.permission); } catch { pages.delete(id); }
      return pages.size > 0;
    },
    forget() { rows.clear(); },
  };
}

// How long to wait before the next look at the library, during work and otherwise.
export const defaultReadMs = Object.freeze({busy: 2_000, idle: 10_000});

// Read something from the library while somebody looks at it, one read at a time. Call `changed` after a change.
// A change during a read causes one more, and only the last result is used.
// For now it also asks again after `pause`, because the library can't announce its own changes yet. That is one timer
// for all pages, and it rests while nobody looks.
export function reader({read, use, pause, watched, rest = () => {}, failed}) {
  let running = false, again = false, stopped = false, timer;

  async function run() {
    clearTimeout(timer);
    if (stopped) return;
    if (running) return void (again = true);
    if (!watched()) return rest();
    running = true;
    let result;
    try {
      do {
        // Several changes in one moment need only one read.
        await undefined;
        again = false;
        result = await read();
      } while (again);
      if (!stopped) use(result);
    } catch (error) { failed(error); }
    running = false;
    if (stopped) return;
    timer = setTimeout(run, pause(result));
    timer.unref();
  }

  return {
    changed: () => void run(),
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
