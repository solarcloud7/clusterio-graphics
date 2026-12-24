# Rename the plugin to Clusterio Asset Library

Status: Doing

The plugin was called `graphics`. Its name now says what it is.

## Done when

- [x] Plugin, settings, permissions and command use the new name
- [x] The shared library finds the plugin by either name
- [x] The documentation explains how to move
- [ ] Shared library 0.8.0 is published with the new name
- [ ] Chat Relay uses library 0.8.0

## Decisions

- Chat Relay versions with an older library can't find the renamed plugin. They show no icon previews or event pictures until they are updated. Chat and emojis already added keep working.
