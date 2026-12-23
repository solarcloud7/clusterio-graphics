# Implementation and evidence

[Architecture](README.md) · [Acceptance criteria](12-acceptance.md) · [Earlier audit](a-migration.md)

The [original failure](a-migration.md#the-replaced-archive) involved two reads of a mutable ZIP. A declaration of ownership means little unless a later definition run and a first image request use the very same retained bytes. That is the reason acquisition, selection and processing have independent identities and tests.

## What runs where

One Node service owns a private storage directory. The [controller plugin](../../packages/plugin/controller/index.js) and [standalone importer](../../packages/service/cli/main.js) submit equivalent inputs. The [client](../../packages/asset-library/client/remote.js) uses the [HTTP interface](../../contracts/README.md). Only the plugin loads Clusterio. The package split is internal to one repository. There is one public application dependency.

1. [Import](../../packages/service/src/acquisition/sources.js) verifies an operator-registered installation or pinned archive, writes file objects, then publishes a manifest. The controller never chooses an executable. An explicit inventory inspection checks retained bytes. Importing a different archive that contains an identical file shares that file's object.
2. [Resolution](../../packages/service/src/definitions/resolve.js) checks the definition key before creating [views](../../packages/service/src/definitions/views.js). On a miss, the full client sees the retained game and selected unpacked mods. Private settings and output protect concurrent jobs. It runs `--dump-data`. Standard Clusterio exports and game icon dumps play no part.
3. [Assignments](../../packages/service/src/packs/selections.js) record the desired inputs, a generation and the resulting immutable revision. A late result cannot move a newer pointer. Requirement registration persists across restarts. Readiness checks declared families and individual assets against verified files and supported states. It does no pixel work.
4. [Selection](../../packages/service/src/assets/selection.js) interprets the effective prototype in the pinned revision. [Processing](../../packages/service/src/processing/images.js) coordinates crops, resizes, tints and requested composites by their inputs. Caches have their own integrity records. Reuse survives a path change, a new pack label and a restart.
5. The [transport](../../packages/asset-library/client/transport.js) downloads image bytes only on access. It joins simultaneous requests for the same digest, verifies the result and shares a bounded cache. Applications own scene layout, Discord review and presentation.

## Graphical coverage

The service supports named icons and layered icons, including starmap artwork, full original PNGs, simple single-file sprites and animations, directional sets, rail body pieces and rotated rail-signal structures and static pieces. A request can return a subset of layers with specific gaps. Service icons use the first layer's native size up to the compositor's 2,048 px limit. Exact originals retain the complete file. The standalone offline catalog still uses its original category caps.

The selector handles the state fields in the [v1 contract](../../contracts/README.md). It is not a complete Factorio renderer. Unsupported layouts such as striped or multi-file animations, runtime tint inputs and missing alignment data need explicit handling. The rail body request excludes connection endings, water reflections, circuit connector overlays and lighting effects outside the sprite layers. No consumer migration should rely on an unverified state.

## What the tests establish

The default suite uses generated images, real ZIPs and temporary storage. Tests substitute the Factorio process boundary. They check the files and command that reach that boundary, then emit a controlled log and effective prototype dump. Neither those logs nor a working HTTP client establish engine pixel parity.

| Scenario | Observable evidence |
|---|---|
| A ZIP changes between verification and image use | [Offline regression](../../test/archive-ownership.test.js) and [service lifetime](../../packages/service/test/lifetime.test.js) keep the original pixels |
| Distinct settings run concurrently | [View tests](../../packages/service/test/definitions.test.js) check shared file identities, private outputs, cleanup and restart without rematerialization |
| A, B, C and a fourth combination | [Combination test](../../packages/service/test/combinations.test.js) introduces a mod with identical art and scripts. Only its metadata adds bytes. A fresh process resolves another combination after both external sources disappear |
| A new app, missing shadow or changed mapping | [Lifetime test](../../packages/service/test/lifetime.test.js) checks required and optional gaps, exact frame colors, placement-only changes and one new tint |
| Two clients and a default switch | [HTTP test](../../test/end-to-end/service.test.js) checks one shared preparation, separate transfers, local hits, old reads and rejection of a stale approval after switching away and back |
| Five hundred twelve shifted overlays and two simple icons | [Reuse workload](../../packages/service/test/reuse.test.js) observes two decodes, one crop, one tint and 512 composites for 514 distinct results. The third original is already a finished icon. Repeating the batch adds no decode, transform, encode or PNG payload read before delivery |
| Controller changes, missing archives and repair | [Plugin tests](../../packages/plugin/test/graphics.test.js) use Clusterio's ModPack, ModStore and hooks. The fixture rejects export access and host dispatch. Matching standalone and controller defaults share one definition run. A damaged object triggers one matching archive transfer |
| Cleanup and shutdown | [Cleanup](../../packages/service/test/cleanup.test.js) protects all retained revisions and shared inputs. [CLI test](../../test/end-to-end/cli.test.js) starts a separate server process, verifies disconnection behavior and repairs after restart |

## Real installation checks

The following results are local to a clean Windows x64 Steam installation of Factorio 2.0.77, build 84539, with Space Age enabled. Both commands start with a new temporary store. They never run the standard exporter. A separate reference dump in the controller test is a test expense.

| Check | What happened |
|---|---|
| [Standalone artwork](../../test/end-to-end/real-artwork.mjs) with `pnpm run test:artwork /game/data` | The service verified 19,738 files and stored 19,272 distinct objects. Ten icon categories and ten rail and signal types were ready with zero pixel operations. Clusterio imports were blocked. |
| Rail and signal delivery | 1,007 states returned 4,083 layers. All 1,496 distinct regions matched the requested rectangles in 25 original PNGs, including their alpha channels. Each complete sheet matched its source bytes. |
| Icon delivery and reuse | 2,088 icons produced 1,407 distinct downloadable PNGs. Across the icons and sprites together, the service decoded 990 distinct originals and three prepared images, each once. A second client requested the full set again and got matching image identities with no new image operations. |
| [Controller selection](../../packages/plugin/test/real-principal.mjs) with `pnpm run test:principal /game/data` | A simulated controller used the plugin and Clusterio’s startup serializer. A generated mod changed iron to copper. The old pinned reader kept iron, its original PNG matched the installation, and the warm rebuild and switch added no pixel work to the 717-entry inventory. The unpacked mod and original ZIP produced matching prototype dumps and checksums. |

The standalone revision was `dc9542d7dc53d48ff5fe10c23ff9c5de0ebff960f390880905d34d97828f0f8e`. These counts describe this version and workload. The numbers can change with different artwork, request order and cache pressure.

Two costs were easy to miss in smaller tests. Creating hard links changed the file timestamps used for integrity checks. The next pack switch rehashed 18,705 unchanged files. [Tracking verified link creation](../../packages/service/src/storage/store.js) brought the extra count to zero. A change through a view and a cold process still trigger verification. Separately, five rail sheets each need 128 MiB of decoded pixels. The first broad workload decoded 25 sheets 175 times. [Grouping requested regions by source](../../packages/service/src/assets/library.js) and keeping completed sprite crops out of the decoded cache reduced that to 25 decodes. A warm run alone would have hidden both problems.

A separate archive-only check used the five saved mod ZIPs for Factorio 2.1.25. Their local bytes supplied the test pins. Maraxsis used the unversioned `maraxsis/` root. All 908 original files, including 368 PNGs, matched the retained bytes across 874 distinct objects. This check did not authenticate the archive publisher, run the mods or resolve a 2.1.25 pack.

## Shared Linux installation and controller selection

A local scratch Clusterio 2.1.2 controller submitted a 2.1-labelled copy of the Space Age pack to an empty service store. The copy explicitly enabled Recycler alongside the other four built-ins and six pinned mods. The live settings file and the controller's startup-only serialization differed in bytes. All 33 typed startup values matched. A full Linux 2.1.25 client (build 88022) on a read-only volume returned prototype checksum `427785789`, the same 12 component checksums and the same dump digest as the independent reference.

The service indexed 20,853 client files in place. All 913 stored objects came from mods. The Factorio run took 3.914 seconds, separate from 23.5 seconds of startup indexing and a full pre-launch check. Container memory including file cache reached the 2 GiB limit without an out-of-memory event. Repeating the selection and restarting both scratch processes reused the same revision with no further launch. Reading the Recycler PNG through the controller matched the mounted file. No image decoding or transformation occurred.

The registered controller handlers ran over a virtual control link with real service HTTP. Two test applications declared the same original. Status went from `resolved` with untested coverage to `ready` with one overall check and one check per application. The two idle local games stayed near 60 updates per second. This test covers a matching 2.1 target. Live WebSocket access, loaded game performance and migration of external consumers remain separate checks.

## Boundaries still needing evidence

- **Does Chat Relay get every icon from the library?** The [paired fixture test](../../test/contracts/chat-relay.test.js) compares the dimensions, visible pixels and inventory digests of all 12 original Chat Relay fixture icons through HTTP. The plate aliases share a download. This cannot establish all call sites in a separate checkout. The paired consumer check remains separate.
- **Does the entire fresh pack workflow avoid duplicate rendering?** The generated controller path fails on a Clusterio export read or host dispatch and measures service operations. An independently requested Clusterio export still has its own cost. Verify any deployment automation and consumer processing separately.
- **Visual parity** still requires comparing rendered output with Factorio. `pnpm run test:principal /game/data /mods` checks a trusted staged mod set against a ZIP-based reference. Matching extracted pixels verifies the crop. The [capture workflow](../shared-capture.md) is the independent check of which state, orientation, alignment and placement Factorio actually draws.
- **Storage and availability** currently use one writer and a compatible local worker. A lock protects the ownership boundary. Read-only files protect ordinary work, with trusted worker isolation left to the deployment. There is no distributed scheduler, multi-writer failover or automatic retirement of old revisions. The explicit cleanup command refuses to break a retained revision.

The [original design questions](b-open-decisions.md) remain a record of choices and evidence needed. The mechanisms above describe this implementation. External migrations require separate approval.
