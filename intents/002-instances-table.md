# Instances table

Status: Waiting for approval

One table selects, downloads, exports and shows artwork. It looks like Chat Relay's channel routing.

## Done when

- [x] A default row and a row for every instance, linking to the instance
- [x] A Factorio version selector with a download button that becomes a green check
- [x] Progress bar while a version downloads
- [x] A mod pack selector that works with any version
- [x] The default row sets Clusterio's default pack and version, and names the servers that follow it
- [x] An Export button that works while games run
- [x] A magnifying glass that opens the exported items
- [x] The page keeps itself up to date without a Refresh button
- [x] An export of a pack that isn't the default leaves the default's artwork alone
- [x] Checked with real packs, including a 2.0 pack with Factorio 2.1.25
- [ ] Approved by the owner

## Decisions

- An instance's choice only decides its artwork. It never changes the game server.
- The version belongs to the selection, not to the mod pack.
