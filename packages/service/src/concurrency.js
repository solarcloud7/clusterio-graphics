// Share a running operation, including its failure. A later caller can retry.
export function once(pending, key, fn) {
  if (!pending.has(key)) {
    const promise = Promise.resolve().then(fn).finally(() => pending.delete(key));
    pending.set(key, promise);
  }
  return pending.get(key);
}

export async function forEachLimit(values, limit, fn) {
  const iterator = values.values();
  let failure;
  async function consume() {
    while (!failure) {
      const {done, value} = iterator.next();
      if (done) break;
      try { await fn(value); }
      catch (error) { failure = error; }
    }
  }
  await Promise.all(Array.from({length: limit}, consume));
  if (failure) throw failure;
}

export function limitConcurrency(limit) {
  let available = limit;
  const waiting = [];
  return async work => {
    if (available > 0) available--;
    else await new Promise(resolve => waiting.push(resolve));
    try { return await work(); }
    finally {
      if (waiting.length) waiting.shift()();
      else available++;
    }
  };
}
