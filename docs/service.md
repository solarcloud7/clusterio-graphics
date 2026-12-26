# Run the Factorio Asset Library

[Architecture](architecture/README.md) · [API](../contracts/README.md) · [Controller setup](clusterio.md)

The Clusterio plugin [runs this library by itself](clusterio.md#setup). Use this guide to run it separately, for example without Clusterio or for several clusters.

One private service manages verified sources, Factorio runs and the processing cache for all connected applications. An administrator can supply a single read-only client installation for each build. A standalone import and a controller selection use the same resolver. The workspace supplies a Node 24 application. No service, client installation or game data is bundled in the public npm package.

## Shared icons on first selection

When a new selection resolves, the Clusterio service and the standalone CLI prepare shared icons before publishing the revision. This includes the supported inventory categories and item groups. Large packs take longer to appear the first time. Missing icons remain gaps, and applications can still read the rest. The service reuses prepared image operations and digests across consumers. Reopening an unchanged selection skips this pass. Applications choose their own display sizes.

This starts when the library receives the pack, including a controller default or an explicit export. Adding a pack to Clusterio alone does not select it. Programs that embed the service directly can enable the same behavior with `openService({directory, prepareIcons: true})`.

The service needs verified game and mod files and matching resolved definitions. A definition cache miss still requires Factorio to run `--dump-data`. A save's prototype names alone do not specify the icon layers.

## First registration

Install the workspace with `pnpm install --frozen-lockfile`. Choose storage on a private local filesystem with hard links and directory links. Keep it outside the checkout, the Factorio installation and cluster data directories. Run these PowerShell examples from the workspace root.

### Shared installation

Mount a parent folder with one **clean trusted full client** per subdirectory. Set `FACTORIO_ASSET_CLIENT_ROOT` to the parent on the service machine, for example `/clients` with the volume at `/clients/2125`. For an embedded service use `openService({directory, clientRoot})`. Give the worker read and execute access. Keep other writers out of the installation, including during verification. Registration is local. There is no upload through Clusterio or HTTP. The service can also [download a missing client](#download-a-missing-client).

At startup the service reads each version from `data/base/info.json`, checks for base graphics, hashes the tree and stores a manifest. It reads originals and executes Factorio directly on the mount. Only mods need a separate file view. Build and edition remain unknown until confirmed by a run or a matching saved revision. Preserve the mount while any revision needs it. Add a new build in its own directory and restart the service to discover it. Replacing files in an existing directory invalidates that registration.

By default every new Factorio launch rechecks the entire tree by content. A saved result avoids the launch and that second scan. Only for a guaranteed immutable snapshot with no other writers, set `FACTORIO_ASSET_IMMUTABLE_CLIENTS=true` to recheck the tree, file identities and timestamps before launch instead. Startup still hashes every file. A read-only mount alone does not prevent another process from writing the backing volume.

### Download a missing client

Set `FACTORIO_ASSET_CLIENT_DOWNLOADS=true` and give the service write access to its client folder. Games and other programs should keep mounting that folder read-only. When the selected pack needs a client that isn't installed, an administrator can start the download from the Asset Library page in Clusterio. The folder of every installed client is shown on the same page.

```mermaid
flowchart LR
    A[Administrator presses<br/>Download] --> C[Controller adds its<br/>Factorio account]
    C --> S[Asset Library downloads<br/>from factorio.com]
    S --> H{Matches the published<br/>checksum?}
    H -->|No| X[Delete it and<br/>show the reason]
    H -->|Yes| U[Unpack into a new<br/>version folder]
    U --> V[Verify every file]
    V --> P[The waiting pack<br/>continues]
```

The account comes from the controller settings `controller.factorio_username` and `controller.factorio_token`. It must own the edition being downloaded. A pack that enables built-in mods needs Space Age. The controller sends the account to the service for that download only. The service never stores it, logs it or returns it. Use HTTPS or a private network between them.

An interrupted download continues from where it stopped. A folder that already exists is never changed. A finished version appears under its final name only after it is complete on disk. A full client that another program puts in the folder is noticed while a pack waits for it. Downloads work on Linux x64 and Windows x64. On Linux the service also needs `xz`, which slim Node images leave out. The page says so when it is missing, and when the service can't write to the client folder.

### Stored copy

Use this separate local import when the original installation must be removable. Skip it for a shared mount.

```powershell
$env:FACTORIO_ASSET_DIRECTORY = 'D:\assets\library'
pnpm service register 2.1.25 'D:\factorio\2.1.25'
```

Use a **clean trusted full installation**. The service copies every regular file, including files outside `data`. Do not register a live profile, a directory containing credentials or a tree with linked files. It expects `bin/x64/factorio.exe` on Windows x64 or the equivalent `factorio` binary on Linux. The optional third argument selects an executable inside the tree. An optional fourth argument pins a previously verified manifest digest. Keep the registration result for the operator's provenance record.

### Common checks

Registration trusts the local operator's choice of installation. It checks the built-in versions, runtime API and content identities. A matching version string alone cannot authenticate a binary. During resolution the service checks the reported version, client edition and loaded mod set, records the build and checks for settings errors. The definition key includes the supplied startup bytes. Both `full` and `steam` client editions are supported. Headless and demo editions cannot publish a revision. Use the optional `build` and `installation` fields in the pack to require a particular build number and manifest. Without `installation`, a new selection requires an unambiguous registration for that version. An already resolved selection stays pinned. Select the replacement manifest explicitly to move it.

The resolver runs on the service host for the registered operating system and architecture. Each run receives private settings, mod list, config, log and output paths. Reusable views share read-only file objects. Only use trusted installations and mods on a worker with restricted filesystem access. The application checks paths and sets file permissions. A hard link is not an isolation boundary against an account able to change those permissions. The worker currently runs under the service account.

## Import a mod without a pack

Use `pnpm service import-mod NAME VERSION SHA1 ARCHIVE.zip` with a trusted archive pin. Set `FACTORIO_ASSET_DIRECTORY` for a stopped local store or `FACTORIO_ASSET_URL` and the administrator credential for a running service. The service verifies the archive, retains its file tree and returns a manifest ID. No installation, selection or application declaration is required. This operation never runs the mod.

Selecting a pack is a separate operation. It chooses a game installation, enabled mods and startup settings. The service waits for missing inputs, then loads matching definitions or starts Factorio to resolve how these inputs interact. It checks declared coverage separately. A status with `checked: 0` gives no evidence that any application's artwork has been checked.

## Import a standalone pack

Save a configuration outside the checkout, for example `D:\assets\pack.json`.

```json
{
  "selection": "default",
  "game": "2.1.25",
  "mods": [{"name": "base", "version": "2.1.25"}]
}
```

```powershell
pnpm service inspect 'D:\assets\pack.json'
pnpm service import 'D:\assets\pack.json'
pnpm service status default
```

List only enabled mods, including base, the selected built-ins and every external dependency. Give each external mod an exact version and its expected `sha1`. Supply its ZIP using `"archives": {"paint": "mods/paint_1.0.0.zip"}`. The importer opens a local ZIP only for a missing pin. It checks the pinned SHA-1 and records the archive SHA-256 and original folder name. The ZIP must use one root, either `name/` or `name_version/`. Both forms require an exact name and version match in `info.json`. A mixed tree or a conflicting version fails import. The service verifies the entries, retains each distinct file by SHA-256 and discards the temporary ZIP. The original source can then go offline. A repack with identical file contents can reuse definitions after verifying the new archive.

Use `settingsFile` for the path of a compatible `mod-settings.dat` or `settings` for its base64 contents. All input file paths resolve relative to the configuration file. Omit both for defaults. `inspect` checks the retained inventory without changing the selection. `import` selects the pack and exits with code 2 when coverage is incomplete. Use `pnpm service retry default` after supplying missing inputs. The previous pinned revision remains readable when a replacement is pending.

## Start the service

Supply distinct secret values through the process environment. Use `FACTORIO_ASSET_READ_TOKEN` for trusted readers, `FACTORIO_ASSET_ADMIN_TOKEN` for remote administration, and `FACTORIO_ASSET_CONTROLLER_TOKEN` for optional Clusterio synchronization. Only the reader credential is required to start a read-only listener. The server accepts optional `FACTORIO_ASSET_APPLICATIONS` as a JSON map of application names to distinct reader credentials. These callers can also manage their own declarations. Keep credentials out of Git, URLs and logs.

```powershell
pnpm service serve 9467
```

The default listener is `127.0.0.1:9467`. Use an authenticated private network and a TLS reverse proxy for remote clients. The built-in listener speaks HTTP. `FACTORIO_ASSET_HOST` changes the bind address. The proxy must pass on `/v1/events` without buffering it, because that answer [stays open](../contracts/README.md#changes). A proxy that holds it back costs no artwork, but applications then ask every five seconds instead. Every authorized reader can see every retained revision served here, including original PNGs for enabled modules. Give access only to users entitled to the content.

One service process owns the store. In another shell set `FACTORIO_ASSET_URL` to the endpoint and supply the administration credential to use `import`, `inspect`, `repair`, `declare`, `undeclare`, `list`, `status`, `retry` and `remove` remotely. The local commands use the same implementation while the service is stopped. Installation registration, retained captures and permanent cleanup stay local. `Ctrl+C` requests shutdown. After an interruption inspect `writer.lock` and verify the recorded process and all workers have stopped before manually removing a stale lock. Then retry the desired selection. The next start removes unfinished imports of the service from `staging` and leaves other files there alone. Never share a writable store across processes.

## Declare installed applications

For example, save this as `atlas.json` and run `pnpm service declare atlas atlas.json`.

```json
{
  "selections": ["default", "clusterio.default"],
  "required": [{"kind": "sprite", "type": "straight-rail"}],
  "optional": [{"kind": "sprite", "type": "rail-chain-signal", "name": "rail-chain-signal"}]
}
```

Omit `selections` to apply the declaration everywhere. `required` and `optional` accept icon or sprite families, named assets, specific states, and original PNG paths. Membership comes from the effective prototypes. Add `capped: true` to an icon if the application reads it through the controller connection, so coverage checks the [limited size](graphics.md#icon-sizes). An empty required family produces a gap. So does each member the library can't draw, with its name, and the rest of the family is still checked. Coverage can be ready before any transformations. With no declared needs the pack is `resolved` with `untested` coverage. `ready` requires a checked need and no required gaps. Optional gaps remain visible. A disconnect leaves declarations installed. `pnpm service undeclare atlas` explicitly removes one.

## Ground rail evidence

An authenticated `POST /v1/revisions/{revision}/rail-profile` is the explicit
measurement request behind [snapshot.railProfile()](../packages/asset-library/README.md#ground-rail-bodies).
No payload is required. Dashboard reads, coverage checks and explicit frame
queries never run the probe. The first eligible request uses a private
`--create` workspace with the same client, enabled mods and startup bytes as
the definition run. Only a control script is added. The service verifies the
build, edition, mod checksums and prototype checksum before retaining the
observed entity positions under `rail-ids-v1` in the service directory.

The service runs one Factorio process at a time. Definition dumps and rail
measurements share a queue. Requests for the same revision share one measurement.
Cached results remain available while another pack runs.

After a failed measurement, the service returns the same gaps for that revision
for 60 seconds. The next explicit request can retry. Restarting the service
clears this cooldown. Verified measurements survive a restart.

A damaged evidence record also gives gaps. Restore a verified
backup or move the affected revision's record aside with the service stopped
before requesting a new measurement. The record is independent of the
disposable prepared images. A layout gap concerns one heading. Keep the
profile, frame table and art pinned to their revision across default changes.

## Retention and repair

- `pnpm service remove default` withdraws only the named assignment. The old revision and sources remain available to pinned readers.
- A failed layer includes the original path and reason. The controller can resupply a damaged mod from its pinned ZIP. For standalone repair, use `inspect` to check all retained files, provide the original archive in the pack configuration and run `pnpm service repair PACK.json`. Repair verifies every stored file, supplies only missing archives and leaves the selection unchanged. For damaged mounted data, restore the verified installation. The service notices it at a later request, because it looks at the folder every 10 seconds at most. If a file can't be read, for example on a damaged disk, it waits longer after each attempt, up to half an hour. It tries again sooner when the folder looks different. A file that only couldn't be read for a moment, for example because too many files are open, never marks an installation as changed. For an imported copy, register the matching original with the expected manifest. A different source belongs to a new revision.
- The service starts without a damaged `clients.json` or a damaged file in `installations`, and its log names the file. It makes the list of clients again from the client folder. Register a stored copy again. A damaged `assignments.json` stops the start, because a wrong guess could show wrong artwork. Restore it from a backup, or move it aside and select the packs again.
- Prepared objects under `prepared` and their indexes under `operations` are disposable. A corrupt result is re-created from verified originals on the next request. Never edit shared views or original objects in place.
- Stop the service before `pnpm service cleanup MANIFEST`. Inspect the preview of protected selections, saved revisions, shared files and exclusive bytes. Only `pnpm service cleanup MANIFEST --apply` removes an unreferenced source. This version conservatively protects every resolved revision, including former defaults. There is no automatic expiry or command for forcibly retiring a pinned revision.
- `pnpm capture:retained SCENE.json default` uses the selected retained view and definitions for a private diagnostic run. A capable graphical client is still required. Captures never run as a side effect of a read. See [reference capture](shared-capture.md).

See [graphical coverage](architecture/07-asset-selection.md#graphical-coverage) for supported selectors and [failure and recovery](architecture/11-recovery.md) for what remains usable when a dependency is unavailable.
