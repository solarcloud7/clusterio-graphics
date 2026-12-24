// A change names at most so many selections. Beyond that it counts for all of them, so that a message stays small.
const maxNames = 100;

// Tell listeners which parts changed, and never the content. Whoever needs a part reads it with its own permissions.
export function changes() {
  const listeners = new Set();
  let parts = new Set(), names = new Set(), all = false;

  // Changes of one moment become one message.
  function flush() {
    const change = {parts: [...parts]};
    if (parts.has("selections") && !all && names.size <= maxNames) change.selections = [...names];
    [parts, names, all] = [new Set(), new Set(), false];
    for (const listener of listeners) listener(change);
  }

  return {
    // `part` is one of the `serviceParts` of the library. `name` is one selection, and without it all of them changed.
    announce(part, name) {
      if (!listeners.size) return;
      if (!parts.size) setImmediate(flush);
      parts.add(part);
      if (part !== "selections") return;
      if (name === undefined) all = true;
      else names.add(name);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    listening: () => listeners.size > 0,
    close() { listeners.clear(); },
  };
}
