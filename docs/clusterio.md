# Clusterio controller integration

[Service setup](service.md) · [Client examples](consumers/service.md) · [Architecture](architecture/02-service-boundaries.md)

The `graphics` plugin follows the controller default. It serializes startup settings with Clusterio's own `ModPack` class and submits enabled mod pins to the independent service. When the service requests a missing archive, the plugin streams that exact pin from the controller's mod store. Applications can continue reading retained artwork while the controller is offline. The last service selection remains available until reconciliation.

The selection's `lastConfirmedAt` records the last selection or reconciliation observed by the service. After a service restart it falls back to the persisted selection time until another check. A successful service read does not establish a live connection to the controller.

## Setup

1. [Register a clean full installation](service.md#first-registration) on the service machine. No Clusterio host needs graphics files or an executable for this integration.
2. Set the same dedicated `FACTORIO_ASSET_CONTROLLER_TOKEN` in the service and controller environments. Set `FACTORIO_ASSET_SELECTION` on the service if the controller uses a selection other than `clusterio.default`. Keep read and administration credentials separate.
3. Run `pnpm install --frozen-lockfile` and `pnpm --filter @solarcloud7/clusterio-graphics build`. Install matching workspace builds of the private plugin on the controller and CLI and the updated client in consuming applications. The public package name and plugin ID stay unchanged. Upgrade the plugin, the service and the shared library together. Consumers need library 0.5.0 or newer. An older client only understands the old catalog provider and returns no icons.
4. Set `graphics.service_url` to the trusted service endpoint. Set `graphics.service_selection` to its assigned name. For a partial mod pack version such as `2.1`, set `graphics.game_version` to an exact version such as `2.1.25`, or [choose it on the page](#choose-the-mod-pack-and-factorio-version). Existing game servers can remain headless.
5. Choose the controller default. The plugin reconciles on startup, relevant changes, and periodic refresh. Clearing the default withdraws the assignment. Clearing the URL stops synchronization. Neither operation deletes original files.

The plugin has no host entry, private host message, rendering worker or catalog transfer queue. Retire `graphics.host_id`, `graphics.data_directory`, `graphics.executable` and `graphics.cache_directory` when upgrading. Keep any existing offline catalogs until their consumers have migrated. Do not enable two build paths for the same selection.

## Browse items and original artwork

Open **Asset Library** at `/asset-library`. **Items** lists the icons of the controller's default pack by name. It is the first view unless no pack is selected. Every typed word has to match, and spaces, hyphens and underscores count as the same, so `iron plate` finds `iron-plate`. A category filter narrows the list. Opening an item shows its icon larger with its category, size and pack revision. **Files** browses every imported source by path. Opening a file shows the picture first, then its facts and the result of the read. How the read was checked stays closed until somebody opens it.

The controller reads icons through one snapshot of its current publication and drops it when the publication changes. The page then loads the new list, or says why there is none. An open page notices a change at its next request. A failed or missing icon on this page never withdraws the publication, not even after HTTP 401, 403 or 409. The next synchronization decides that. One message carries at most eight icons of up to 80 KiB each. A connection can have four of these requests in progress, and all connections together 32.

Grant `graphics.browse` only to operators allowed to read PNGs from **every retained installation and mod**, including unassigned sources. This permission is separate from `graphics.manage` and disabled by default. The controller authenticates to the service. The browser receives no service credentials.

To test with no default pack, use a separate empty service and [import a single mod](service.md#import-a-mod-without-a-pack). Configure the URL and controller token, build the plugin and open the page. Without a pack it starts with **Files**. Listing files reads metadata. Opening a supported PNG or fetching it again requests fresh bytes through the shared client. A successful check should show one original read, zero definition runs, zero decodes and zero transformations. Damage should fail the next read, even if the previous image displayed successfully.

Each large PNG travels in bounded messages on the authorized control connection. Unfinished transfers expire after 30 seconds of inactivity and are discarded if the controller changes service or shuts down. The next read rechecks the original.

## Status and recovery

```sh
clusterioctl graphics status 42
clusterioctl graphics rebuild 42
```

Both commands require `graphics.manage`. The existing `rebuild` command requests reconciliation and reuse of verified work. It never calls Clusterio's exporter. Use `pnpm service status clusterio.default` with the service URL and a reader credential for a detailed gap report.

`state` describes synchronization. `coverage` describes the publication that is still available, so a `waiting` controller can report `ready` or `incomplete` coverage. It is empty without a publication.

A waiting controller retries after a connection or archive failure. The same rules apply to an ordinary synchronization and to a repair:

| Failure | Publication |
| --- | --- |
| Connection failure, timeout, HTTP 408, 429 or 5xx | Kept while the pack inputs are unchanged |
| Repair archive missing from the controller store | Kept. The other artwork stays usable |
| Changed or deleted pack, another service or selection | Withdrawn |
| HTTP 401, 403 or 409, or an answer about another selection, generation, revision or icon | Withdrawn, also when a consumer's own read finds it |
| Service without icon size limits | Withdrawn. The state is `incompatible` until the service is upgraded |
| TLS trust failure, another HTTP error, a malformed answer or an unrecognized error while reading the current selection | Withdrawn, for a synchronization and a consumer's new snapshot alike |

New image requests fail during an outage. If the generation and revision still match afterwards, consumers keep the same snapshot identity and open reviews stay valid. When a repair restores missing files, consumers get a new snapshot identity under the same revision. They must read the inventory again and reopen any review. Once a snapshot is open, a missing image, an invalid query or an unreadable image does not withdraw the publication. If the service cannot compute an icon's visual digest, the inventory omits that icon and the controller logs a warning with its name. A missing installation requires local service registration. A damaged mod object can be repaired with its exact archive. An invalid pin or settings change cannot authorize the old selection. The plugin ignores late completions, and the service checks assignment generations before updating pointers.

## Dashboard access

Grant `graphics.browse` to open `/asset-library`, find the selected pack's items, browse source files and read original artwork. Add `graphics.status` to view the client inventory and the controller selection on that page. Both permissions default to off. The inventory shows where each Factorio client is installed. With `graphics.manage`, a missing client can be [downloaded from the page](service.md#download-a-missing-client). Neither grants `graphics.manage`.

A refresh reads saved observations. It never launches Factorio, rechecks coverage or decodes artwork. `resolved` means definitions are available with no checked needs. `ready` requires checks with no required gaps. Applications appear only when they declare needs for this selection. Two applications can each show one check for the same asset while the overall count stays at one.

A partial target must match the configured version. A pack labelled `2.0` cannot select `2.1.25`. An exact target supplies its own version. List the intended built-ins explicitly, including Recycler when enabled.

### Choose the mod pack and Factorio version

The page follows Clusterio's **Default Mod Pack** and can change it, so there is one selection. Game servers without their own mod pack use the same default. They load a new pack the next time they start. The page names those servers before you save.

```mermaid
flowchart LR
    P[Asset Library page] -->|saves| D[Clusterio's<br/>Default Mod Pack]
    D --> L[Asset Library<br/>prepares its artwork]
    D --> G[Game servers without<br/>their own pack]
    O[Game servers with<br/>their own pack] -.->|not affected| D
```

| Pack is made for | Factorio version |
| --- | --- |
| An exact version, such as `2.1.25` | That version. Change it on the pack's own page. |
| A version line, such as `2.1` | Choose any `2.1` release. The page suggests an installed one, or else the newest. |

The page also lists running game servers with their Factorio version and mod pack. Each entry links to Clusterio's page for it.

Changing the selection needs Clusterio's `core.controller.update_config` permission. The picker and the server list also need `core.instance.list`, `core.instance.subscribe`, `core.mod_pack.list` and `core.mod_pack.subscribe`. Offering releases that aren't installed needs `core.external.get_factorio_versions`.

## Consumer access

Prefer `AssetLibrary.connectService({url, token}).forPack("clusterio.default")` for new applications. Use a reader credential. This works without a Clusterio connection. A remote snapshot may finish on its original revision. Its `assertCurrent()` is asynchronous.

For an existing controller consumer, `await AssetLibrary.connect(context)` still provides a principal-only view. The bridge tracks Clusterio assignments and invalidates synchronous `assertCurrent()` on replacement. Explicit instance or pack IDs outside the current default return no artwork. A missing provider yields an empty reader. This compatibility behavior protects workflows such as Discord approval. It does not make the controller a permanent image store.

The [controller and direct reader paths](architecture/02-service-boundaries.md#two-ways-to-reach-the-service) both use the independent service. Clusterio core and its standard export operation are unchanged.
