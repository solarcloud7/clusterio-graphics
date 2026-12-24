# Working on Clusterio Asset Library

Read the [architecture overview](docs/architecture/README.md) before architectural work.

Run with Node 24 and pnpm. Run the workspace tests and git diff --check before pushing. Use codex/ branches for changes. Keep real artwork, client installs, mod archives, credentials and full game exports outside Git. Test with generated images and temporary directories.

Keep catalog lookup and validation in the shared reader. Put game-file resolution and compositing in reusable exporter modules. Consumers own presentation, Discord permissions and map rendering. Keep the reader usable without Clusterio, Docker or a Factorio installation. Do not depend on Clusterio test-only helpers. Never replace the standard export.

Name a fixed set of values once, such as states, roles or reasons. Export a frozen object from the file that owns it, like `export const BeltRole = Object.freeze({start: "start", body: "body", end: "end"})`, and use `BeltRole.start` instead of repeating the string. Derive the type from it. Do not use TypeScript's `enum`, because the packages run as plain JavaScript. The values stay readable strings in answers and saved files.

Coordinate changes in the linked issues. Verify migration parity before retiring an existing asset path in another repository. Publishing packages and changing live services are separate steps.
