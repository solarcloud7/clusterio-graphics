import {AsyncLocalStorage} from "node:async_hooks";

// Count work started by this request. Taking a difference of service-wide
// totals would also charge it for other applications working concurrently.
const active = new AsyncLocalStorage();

export async function measure(work) {
  const counts = {reads: 0, definitionRuns: 0, decodes: 0, transforms: 0};
  const result = await active.run(counts, work);
  return {result, counts};
}

export function count(key) {
  const counts = active.getStore();
  if (counts) counts[key]++;
}
