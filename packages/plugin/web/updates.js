import {useEffect, useRef} from "react";

export const interval = 10_000;

// Keep a view up to date while somebody looks at it: every few seconds, and at once when the tab is shown again.
// One check runs at a time.
export function useUpdates(check, enabled = true) {
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    if (!enabled) return undefined;
    let busy = false, again = false;
    async function run() {
      if (document.hidden) return;
      if (busy) return void (again = true);
      busy = true;
      try { await latest.current(); } finally { busy = false; }
      if (again) {
        again = false;
        void run();
      }
    }
    const timer = setInterval(() => busy || run(), interval);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [enabled]);
}
