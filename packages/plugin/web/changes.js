import {useCallback, useMemo, useSyncExternalStore} from "react";
import {MapSubscriber} from "@clusterio/lib";

// Clusterio subscribes to an event again after every new connection. Without the permission that would be refused
// and logged each time, so it isn't even tried then.
export function subscriber(control, Event) {
  return new MapSubscriber(Event, control, undefined, () => (control.accountRoles ?? []).some(({permissions}) =>
    permissions.includes("core.admin") || permissions.includes(Event.permission)));
}

// The page asks for nothing by itself. These hooks read what the controller announces, as on Clusterio's own pages.
const nothing = [new Map(), false, null];

function useRows(events) {
  const subscribe = useCallback(listener => events?.subscribe(listener) ?? (() => {}), [events]);
  return useSyncExternalStore(subscribe, () => events?.getSnapshot() ?? nothing);
}

// `status` is the latest answer, and `shown` the last good one. A short failure must not close a form somebody is
// filling in.
export function useStatus(events) {
  const [rows, synced, error] = useRows(events);
  const {status, shown} = useMemo(() => {
    const {library, ...parts} = Object.fromEntries([...rows].map(([id, {value}]) => [id, value]));
    return {status: library && {schema: 1, ...library}, shown: parts.clients && {schema: 1, ok: true, ...parts}};
  }, [rows]);
  // Clusterio keeps the last error until its next answer, also after an event has arrived.
  return {status, shown, error: synced ? undefined : error?.message};
}

// When the items and the files last changed. There is no answer before the page is subscribed, so a list that waits
// for one can't miss a change in between.
export function useArtworkChanges(events, canBrowse) {
  const [rows, synced, error] = useRows(events);
  // Without a subscription the lists say what is wrong.
  if (!synced && !error && canBrowse) return undefined;
  return {items: rows.get("items")?.updatedAtMs, files: rows.get("files")?.updatedAtMs};
}
