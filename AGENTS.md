# Working on Clusterio Asset Library

Read the [architecture overview](docs/architecture/README.md) before architectural work.

Run with Node 24 and pnpm. Run the workspace tests and git diff --check before pushing. Use codex/ branches for changes. Keep real artwork, client installs, mod archives, credentials and full game exports outside Git. Test with generated images and temporary directories.

Keep catalog lookup and validation in the shared reader. Put game-file resolution and compositing in reusable exporter modules. Consumers own presentation, Discord permissions and map rendering. Keep the reader usable without Clusterio, Docker or a Factorio installation. Do not depend on Clusterio test-only helpers. Never replace the standard export.

Coordinate changes in the linked issues. Verify migration parity before retiring an existing asset path in another repository. Publishing packages and changing live services are separate steps.

## Adding or changing artwork support

- Trace the same request through offline selection, service reads and coverage. Reuse one pure selector for equivalent decisions about layers, frames and placement. Derive them from the resolved prototype so a renamed mod with different artwork still works.
- Account for each declared artwork part with a layer, an explicit exclusion or a named gap. Selecting one child must never hide an unknown sibling. Return verified layers even when other required parts are missing.
- Test named requests and whole families. Remove a required source and verify coverage becomes incomplete. Restore it and check that shorter or repeated layers use their own frame mappings. Coverage must require no image processing.
- Check anchors, crops and pixels against saved game captures where available. Two consumers can agree on the same mistake. Identify cases without game evidence. Compare first and repeated requests separately to catch duplicate work.
- Give each module one responsibility. Make common operations a single clear call into shared logic. Keep validation, failure handling and recovery easy to follow. Split files where responsibilities diverge, regardless of line count.
