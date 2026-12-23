# Working on Clusterio Asset Library

Read the [architecture overview](docs/architecture/README.md) before architectural work.

Run with Node 24 and pnpm. Run the workspace tests and git diff --check before pushing. Use codex/ branches for changes. Keep real artwork, client installs, mod archives, credentials and full game exports outside Git. Test with generated images and temporary directories.

Keep catalog lookup and validation in the shared reader. Put game-file resolution and compositing in reusable exporter modules. Consumers own presentation, Discord permissions and map rendering. Keep the reader usable without Clusterio, Docker or a Factorio installation. Do not depend on Clusterio test-only helpers. Never replace the standard export.

Coordinate changes in the linked issues. Verify migration parity before retiring an existing asset path in another repository. Publishing packages and changing live services are separate steps.
