# Clusterio controller integration

[Service setup](service.md) · [Client examples](consumers/service.md) · [Architecture](architecture/02-service-boundaries.md)

The Clusterio Asset Library plugin, `asset_library`, prepares artwork for the controller's default mod pack. It runs the Asset Library in its own process beside the controller. No game server stops, and no second container, address or shared password is needed.

```mermaid
flowchart LR
    A[Administrator] -->|follows the setup page| P[Asset Library plugin]
    subgraph Controller
        P -->|starts| L[Asset Library process]
        M[Mod store] -->|mods in the pack| L
    end
    F[factorio.com] -->|full game, once per version| V[(Docker volume<br/>for Factorio versions)]
    L <--> V
    L --> D[(Finished artwork in the<br/>controller's database folder)]
    D --> C[Chat Relay and other apps]
```

## Setup

1. Give the controller a Docker volume for Factorio versions. See [below](#keep-factorio-versions-on-a-docker-volume).
2. Install the plugin on the controller. Upgrade the plugin and the shared library in consuming applications together. Consumers need library 0.8.0 or newer to find it. See [moving from the earlier name](#move-from-the-graphics-plugin).
3. Open **Asset Library** at `/asset-library` and add the Factorio account. Check where versions are saved, then select a Factorio version and mod pack in the **Default** row and download that version. See [below](#export-artwork-for-an-instance).

This needs `asset_library.browse`, `asset_library.status`, `asset_library.manage` and Clusterio's `core.controller.update_config`. Testing an account sends it to factorio.com without downloading the game. Only an account that works is saved, in Clusterio's own settings. The page never receives the token back. It shows the username with a green check, a red mark if factorio.com refuses it, or a warning if it couldn't be tested, such as while factorio.com limits requests. That is tried again after five minutes. A saved account is tested once by itself after the controller starts or the account changes. Factorio.com gives the same answer for a wrong, expired or replaced token. An account without Space Age passes the test. Downloading a version for a pack with Space Age then says what is missing. An account that owns Space Age always gets it, so one download serves every pack.

### Keep Factorio versions on a Docker volume

Factorio versions are downloaded to `asset_library.game_directory`. Make that folder a named volume. The game is about 5 GB for each version. A named volume keeps it when the container is updated or replaced, so each version is downloaded once. The page warns when the folder would be lost with the container. **Change** on the page selects another folder. The controller has to be able to write there. The library starts again with the new folder, and versions in the old one stay where they are. The page can't add a volume to the container, so mount it first. Without the setting, versions go into `asset-library/factorio` inside the controller's database folder.

```yaml
services:
  controller:
    volumes:
      - factorio-versions:/factorio-versions

volumes:
  factorio-versions:
    external: true
```

Create it with `docker volume create factorio-versions`. An external volume also survives `docker compose down --volumes`. Allow 12 GB of free space while a version installs. On Linux the controller's image needs `xz` to unpack a download.

A full game that is already on a volume can be used without a download. Mount it read-only in a folder named after its version, such as `factorio-client:/factorio-versions/2.1.25:ro`. The library notices it without a restart. Headless servers don't contain the artwork.

On a development machine, clusters are created and removed often, and factorio.com refuses an address that keeps downloading. The [download cache](https://github.com/clusterio/clusterio-docker/tree/main/tools/factorio-cache) of clusterio-docker downloads each version once for all of them.

Finished artwork and saved results are in `asset-library/library` inside the controller's database folder. Keep that folder on a volume too.

### Settings

| Setting | Meaning |
| --- | --- |
| `asset_library.run_library` | Runs the library beside the controller. On by default. |
| `asset_library.game_directory` | Folder for Factorio versions. Can be changed on the page. |
| `asset_library.game_version` | Factorio version for the default pack. Usually [selected on the page](#export-artwork-for-an-instance). Without it, the version on the pack is used if it is exact. |
| `asset_library.instance_artwork` | Versions and packs selected for instances. Set on the page. |
| `asset_library.service_url` | Address of a library that runs elsewhere. Replaces the built-in one. |
| `asset_library.service_selection` | Name of this cluster's selection in a shared library. Each export adds its version and pack to it, such as `cluster:2.1.25:3`. So the name itself can't end like that. |

The process has a lower priority than the controller, listens only on the local machine and starts again if it stops. Published artwork stays valid while it restarts.

### Use a library that runs elsewhere

Several clusters can share one [separate service](service.md). Set `asset_library.service_url` to its address and the same dedicated `FACTORIO_ASSET_CONTROLLER_TOKEN` in both environments. Set `FACTORIO_ASSET_SELECTION` on the service when the cluster uses a selection other than `clusterio.default`. Keep read and administration credentials separate.

The selection's `lastConfirmedAt` records the last selection or reconciliation observed by the library. A successful read does not establish a live connection to the controller. Clearing the default pack withdraws the assignment and never deletes original files.

### Move from the `graphics` plugin

This plugin was called `graphics` before. Clusterio treats `asset_library` as a new plugin, so nothing carries over by itself.

1. Update the shared library in Chat Relay and other consumers to 0.8.0. It finds the plugin by either name and prefers the new one.
2. Install `asset_library`, then remove `graphics` from the controller and its hosts. Don't run both for the same selection.
3. Set the [settings](#settings) you changed again, and grant the `asset_library` permissions to the roles that had `graphics` ones. `clusterioctl graphics` is now `clusterioctl asset-library`.

The new plugin runs only on the controller. Settings such as `graphics.host_id`, `graphics.data_directory`, `graphics.executable` and `graphics.cache_directory` have no replacement. Keep any existing offline catalogs until their consumers have migrated.

## Browse items and original artwork

Open **Asset Library** at `/asset-library`. **Items** lists the icons of the controller's default pack by name. It is the first view unless no pack is selected. Every typed word has to match, and spaces, hyphens and underscores count as the same, so `iron plate` finds `iron-plate`. A category filter narrows the list. Opening an item shows its icon larger with its category, size and pack revision. **Files** browses every imported source by path. Opening a file shows the picture first, then its facts and the result of the read. How the read was checked stays closed until somebody opens it.

The controller reads icons through one snapshot of its current publication and drops it when the publication changes. The page then loads the new list, or says why there is none. The controller tells every open page when the items or files changed, and the page asks for its own list again. A failed or missing icon on this page never withdraws the publication, not even after HTTP 401, 403 or 409. The next synchronization decides that. One message carries at most eight icons of up to 80 KiB each. A connection can have four of these requests in progress, and all connections together 32.

Grant `asset_library.browse` only to operators allowed to read PNGs from **every retained installation and mod**, including unassigned sources. This permission is separate from `asset_library.manage` and disabled by default. The controller authenticates to the service. The browser receives no service credentials.

To test with no default pack, use a separate empty service and [import a single mod](service.md#import-a-mod-without-a-pack). [Connect the controller to it](#use-a-library-that-runs-elsewhere) and open the page. Without a pack it starts with **Files**. Listing files reads metadata. Opening a supported PNG or fetching it again requests fresh bytes through the shared client. A successful check should show one original read, zero definition runs, zero decodes and zero transformations. Damage should fail the next read, even if the previous image displayed successfully.

Each large PNG travels in bounded messages on the authorized control connection. Unfinished transfers expire after 30 seconds of inactivity and are discarded if the controller changes service or shuts down. The next read rechecks the original.

## Status and recovery

```sh
clusterioctl asset-library status 42
clusterioctl asset-library rebuild 42
```

Both commands require `asset_library.manage`. The existing `rebuild` command requests reconciliation and reuse of verified work. It never calls Clusterio's exporter. Use `pnpm service status clusterio.default` with the service URL and a reader credential for a detailed gap report.

`state` describes synchronization. `coverage` describes the publication that is still available, so a `waiting` controller can report `ready` or `incomplete` coverage. It is empty without a publication.

A waiting controller retries after a connection or archive failure. The same rules apply to an ordinary synchronization and to a repair:

| Failure | Publication |
| --- | --- |
| Connection failure, timeout, HTTP 408, 429 or 5xx | Kept while the pack inputs are unchanged |
| Repair archive missing, unreadable or damaged in the controller store | Kept. The other artwork stays usable |
| Changed or deleted pack, another service or selection | Withdrawn |
| HTTP 401, 403 or 409, or an answer about another selection, generation, revision or icon | Withdrawn, also when a consumer's own read finds it |
| Service without icon size limits | Withdrawn. The state is `incompatible` until the service is upgraded |
| TLS trust failure, another HTTP error, a malformed answer or an unrecognized error while reading the current selection | Withdrawn, for a synchronization and a consumer's new snapshot alike |

After a refusal, artwork comes back when the library accepts a whole attempt again. If only a mod file is missing or damaged on the controller then, the rest of the artwork is usable.

The controller's log names the cause of each failure, such as `ECONNREFUSED`, and says once more when it is solved. While the library can't be reached, that is logged once, however many parts of the plugin notice it. Any other failure is logged again only after its reason changed or it worked in between. Preparing a large pack may take as long as it needs. A `rebuild` logs a repeated failure again. Each withdrawal is logged with its reason, and the page shows the reason in the **Default** row. The service's own words are only in the log, except for why it couldn't prepare a pack. A folder of the controller is named only on the status page. Its levels follow Clusterio's: `warn` for a failure, `error` for something unexpected, `audit` for what a user did and `info` when something works again or artwork is withdrawn because somebody changed the pack or a setting.

New image requests fail during an outage. If the generation and revision still match afterwards, consumers keep the same snapshot identity and open reviews stay valid. When a repair restores missing files, consumers get a new snapshot identity under the same revision. They must read the inventory again and reopen any review. Once a snapshot is open, a missing image, an invalid query or an unreadable image does not withdraw the publication. If the service cannot compute an icon's visual digest, the inventory omits that icon and the controller logs a warning with its name. A missing installation requires local service registration. A damaged mod object can be repaired with its exact archive. An invalid pin or settings change cannot authorize the old selection. The plugin ignores late completions, and the service checks assignment generations before updating pointers.

## Dashboard access

Grant `asset_library.browse` to open `/asset-library`, find the selected pack's items, browse source files and read original artwork. Add `asset_library.status` for the account, storage and **Instances** table. `asset_library.manage` allows testing the account, downloading Factorio and exporting artwork. All three default to off, and none includes another.

Changing the selectors needs Clusterio's `core.controller.update_config` permission. The instances and packs also need `core.instance.list`, `core.instance.subscribe`, `core.mod_pack.list` and `core.mod_pack.subscribe`. Offering versions that aren't installed needs `core.external.get_factorio_versions`. Without them the table shows only the default.

The page updates by itself. It subscribes to `LibraryStatusEvent` with `asset_library.status` and to `ArtworkChangedEvent` with `asset_library.browse`, the way Clusterio's own pages do. The first event has the whole status, and each later one only the parts that changed. `ArtworkChangedEvent` only says that the items or files changed. After a lost connection the page gets what it missed.

What happens on the controller is announced at once. The library [announces its changes](../contracts/README.md#changes) too, such as the progress of a download or a new Factorio version. The controller listens to them, reads what changed once for all open pages, and passes it on. If nothing changes, it doesn't ask. That read never launches Factorio, rechecks coverage or decodes artwork. Only work that failed or still waits is tried again after a while, because nothing announces that it would succeed now: the default pack after 30 seconds, the status and the lists of an open page after 5 seconds, and an account test without an answer after 5 minutes. A library up to version 0.9.0 can't announce anything, so it is asked every 5 seconds instead.

`resolved` means definitions are available with no checked needs. `ready` requires checks with no required gaps. Applications appear only when they declare needs for this selection. Two applications can each show one check for the same asset while the overall count stays at one.

### Export artwork for an instance

Artwork belongs to one Factorio version with one mod pack. The **Instances** table has a row for the default and one for every instance. Each row selects a version and a pack.

```mermaid
flowchart LR
    V[Factorio version] --> E[Export]
    P[Mod pack] --> E
    E --> A[(Artwork for this<br/>version and pack)]
    A --> M[Magnifying glass<br/>shows it]
    A -->|default row only| C[Chat Relay and other apps]
```

| Control | What it does |
| --- | --- |
| Factorio version | Any release from 2.0. A green check means it is installed. |
| Download button | Installs the selected version, with a progress bar below it. |
| Mod pack | Any pack in Clusterio. |
| Export | Prepares the artwork. No game server is started or stopped. An unchanged pack reuses the finished result. |
| Magnifying glass | Opens the exported items below the table. An older export stays viewable after its pack changed. Looking never starts an export. The latest artwork stays readable while a pack is exported again. |

The **Default** row sets Clusterio's **Default Mod Pack** and `asset_library.game_version`. Its artwork is prepared by itself. Game servers without their own mod pack also load this pack the next time they start, so the page names them first.

An instance starts with the version and pack of its game server. Another choice only decides which artwork is exported. It never changes the game server. **Reset to server** removes the choice, which is saved in `asset_library.instance_artwork`.

The selected version decides, not the version written on the pack. Built-in mods always use the version of the game. Factorio 2.1 has the recycler as a mod of its own, so it is added when a pack enables Quality or Space Age and doesn't list it.

## Consumer access

Prefer `AssetLibrary.connectService({url, token}).forPack("clusterio.default")` for new applications. Use a reader credential. This works without a Clusterio connection. A remote snapshot may finish on its original revision. Its `assertCurrent()` is asynchronous.

For an existing controller consumer, `await AssetLibrary.connect(context)` still provides a principal-only view. The bridge tracks Clusterio assignments and invalidates synchronous `assertCurrent()` on replacement. Explicit instance or pack IDs outside the current default return no artwork. A missing provider yields an empty reader. This compatibility behavior protects workflows such as Discord approval. It does not make the controller a permanent image store.

The plugin reports `{packId, state, available, coverage, revision, detail}` for a pack. Without artwork, `detail` says why.

| State | `available` | Meaning |
| --- | --- | --- |
| `unavailable` | No | There is no default pack, it can't be used, it isn't this pack, or the library isn't connected |
| `checking` | Kept during a retry | The pack has just changed or is being checked |
| `acquiring` | No | A Factorio version or a mod file is missing. `detail` names it |
| `resolved`, `ready` | Yes | The artwork can be used. `ready` also passed an application's checks |
| `incomplete` | Yes | Some artwork is missing. The rest can be used |
| `waiting` | Kept during an outage, while the built-in library restarts, or while only a mod file of the controller is missing or damaged. Not after a refusal | The last attempt failed. The controller tries again by itself |
| `failed`, `incompatible` | No | The pack can't be prepared, or the library refuses the controller or is too old |

When a read finds that the artwork is no longer valid, the publication is withdrawn at once. The caller gets the error first. The change is announced to the other listeners afterwards, and a listener that asks for the status then gets the new one.

The [controller and direct reader paths](architecture/02-service-boundaries.md#two-ways-to-reach-the-service) both use the independent service. Clusterio core and its standard export operation are unchanged.
