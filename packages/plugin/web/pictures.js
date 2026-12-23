import {pictureBatch} from "../index.js";

const requests = 2, kept = 500;

// Ask for pictures in small groups, two messages at a time. A picture nobody waits for
// any more is skipped, and pictures of one pack are never kept for the next.
export function pictureLoader(getPictures) {
  const cache = new Map();
  let current, waiting = [], active = 0, timer;

  function keep(key, picture) {
    cache.set(key, picture);
    if (cache.size > kept) cache.delete(cache.keys().next().value);
  }

  async function ask(jobs) {
    const {snapshot} = jobs[0];
    try {
      const pictures = await getPictures(snapshot, jobs.map(({item: {type, name}}) => ({type, name})));
      for (const [i, {key, done}] of jobs.entries()) {
        const picture = pictures[i];
        if (picture.png && snapshot === current) keep(key, picture);
        done?.({picture});
      }
    } catch (error) {
      for (const {done} of jobs) done?.({error});
    }
    active--;
    pump();
  }

  function pump() {
    timer = undefined;
    while (active < requests && waiting.length) {
      active++;
      void ask(waiting.splice(0, pictureBatch));
    }
  }

  // Answers once with a picture or an error, unless the returned function cancels it first.
  // A fresh picture skips the kept ones and goes ahead of the others.
  return function load(snapshot, item, done, {fresh = false} = {}) {
    if (snapshot !== current) {
      current = snapshot;
      cache.clear();
      waiting = [];
    }
    const key = JSON.stringify([item.type, item.name]);
    if (!fresh && cache.has(key)) {
      done({picture: cache.get(key)});
      return () => {};
    }
    const job = {snapshot, item, key, done};
    if (fresh) waiting.unshift(job);
    else waiting.push(job);
    // Tiles that appear together share their messages.
    timer ??= setTimeout(pump, 10);
    return () => {
      job.done = undefined;
      waiting = waiting.filter(other => other !== job);
    };
  };
}
