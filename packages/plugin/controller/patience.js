import {isTimeout} from "./failures.js";

// Preparing a large pack can take longer than a request may wait. The library keeps working, so join it again.
// A retry also resumes work that a restarted library lost. `check` throws once nobody needs the answer anymore.
export async function patiently(client, name, request, check) {
  for (;;) {
    try { return await request(); } catch (error) { if (!isTimeout(error)) throw error; }
    check();
    const found = await client.pointer(name);
    if (found.phase !== "resolving" && !found.revision) return found;
    request = () => client.retry(name, found.generation);
  }
}
