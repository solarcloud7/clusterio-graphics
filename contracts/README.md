# Asset service v1

The [JSON schema](asset-service.v1.json) describes requests and responses. The [public client types](../packages/asset-library/client/remote.d.ts) describe the corresponding Node interface. The [contract test](../test/contracts/service.test.js) validates live JSON, including incomplete results. See [service setup](../docs/service.md) for trust and storage requirements.

All paths below follow `/v1/`. Authenticate with a bearer token. JSON requests use `application/json`. Only archive uploads and PNG downloads carry binary data. A rejected request has an HTTP error status and a JSON `error`. A valid asset query can return gaps with HTTP 200.

| Method | Path | Result |
|---|---|---|
| GET | `dashboard` | Controller or administrator only. Recorded client inventory, missing versions, scoped selections, `exports` and `prepared` artwork for each version and pack, application counts and last resolution. See `DashboardSnapshot` in the public client types. |
| POST | `clients` | Controller or administrator only. Download a full client with `{version, edition, username, token}`. Returns at once. Progress is in `dashboard`. |
| GET | `selections` | Current assignment names |
| GET | `selections/{name}` | Lightweight pointer, generation, phase, revision and definition identity when resolved |
| POST | `account` | Test a Factorio account with factorio.com. The reply is `{ok, reason, refused}`. Only a denied username or token is `refused`. Nothing is stored |
| GET | `selections/{name}/status` | Fresh coverage report with required and optional gaps |
| POST | `selections/{name}` | Select `{spec, packId?, expected?}`. A supplied expected generation, or null for a new name, guards against stale updates |
| POST | `selections/{name}/retry` | Retry `{generation}` after a repair or upload |
| DELETE | `selections/{name}?expected=…` | Withdraw an assignment, optionally checking the generation |
| POST | `inspect` | Verify inventory for a pack specification without launching Factorio |
| PUT | `archives/{sha1}?name=…&version=…` | Stream a pinned ZIP, returning the verified archive and manifest identities |
| GET | `sources` | Retained mod and installation manifests, versions and PNG counts |
| GET | `sources/{id}/artwork?search=…&offset=…&limit=…` | Relative PNG paths and descriptors in manifest order. Case-insensitive search, zero-based offset, default page size 100, maximum 200 |
| GET | `sources/{id}/originals/{sha256}?path=…&size=…` | Freshly verified original PNG from that manifest |
| PUT / DELETE | `applications/{name}` | Install or withdraw requirements |
| POST | `revisions/{revision}/batch` | One to 256 asset requests, results in request order |
| GET | `revisions/{revision}/icons/{category}` | Names, types, input identities and gaps without rendering. `?capped=true` plans each icon at its limited size |
| GET | `revisions/{revision}/belts` | Every kind of belt with its original sheet, the row of each direction, curve and end, and its animation |
| GET | `revisions/{revision}/pipes` | Every kind of pipe with a named picture for each combination of connected sides |
| GET | `revisions/{revision}/images/{sha256}` | Exact prepared PNG. Include `?original=…` for the verified source path of an original |
| GET | `stats` | Administrative counters for this process |

A source ID identifies the complete file manifest. The count includes invalid or unsupported PNGs, which have null dimensions and cannot be downloaded. A download must match the exact relative path, encoded size and digest. The `x-asset-work` response header on each successful request contains a JSON object with `reads` (verified original reads), `definitionRuns`, `decodes` and `transforms` (crops, resizes, tints and composites). Counts cover operations started by this service request. Browser display and client transfers are separate. A missing header means measurement is unavailable.

A reader can list assignments, inspect status and read revision assets. An application credential adds declaration management for that name. A controller credential adds inspection, archive supply and assignment updates to its configured selection. Only controller and administrator credentials can browse the artwork of every retained source, including unassigned sources. An administrator can operate all assignments and declarations. Local installation paths, capture execution and cleanup are never network inputs.

| Status | Meaning | What to do |
|---|---|---|
| 400, 413, 415 | The service checked the request and refused it. `error` says what is wrong with it. | Change the request |
| 401, 403 | The credential is unknown, or isn't allowed to do this. | Check the token |
| 404 | The selection, revision, source, picture or address is unknown. | Ask for something else |
| 409 | The selection changed in the meantime. | Read the selection again |
| 500 | The service failed, such as on a damaged file. Its log says why. | Keep what you have and tell the administrator |
| 503 | The service can't do this right now, such as with a full disk, or it is stopping. | Keep what you have and try again |

An error the service doesn't know is always a fault, never a refused request. The log names the cause without tokens, addresses or folders, and repeats the same fault at most once a minute.

## Requests and images

Pin the returned `revision` once for a job. Use `generation` to distinguish changes to the assignment, including switching away and back. The service keeps older revisions readable. Use a fresh check immediately before a current-selection action.

```json
[
  {"kind": "icon", "category": "item", "name": "iron-plate", "digest": true},
  {"kind": "sprite", "type": "rail-signal", "name": "rail-signal",
   "state": {"direction": "east", "elevation": "elevated", "color": "green", "alignment": 0}},
  {"kind": "original", "path": "__base__/graphics/icons/iron-plate.png"}
]
```

Use a concrete `type` or a unique `category` match. The service reports missing and ambiguous names explicitly. A completed icon has an `image` and its component `layers`. `layersOnly` skips flattening. `digest` requests a visible-pixel identity for a completed icon. `capped: true` limits a completed icon to its category's [documented size](../docs/graphics.md#icon-sizes) and never enlarges it. Only icon queries accept it, including the ones in an application declaration. The result repeats `capped: true` and the selection reports `iconLimits: true`, because an older service ignores the option and returns the full image. Results follow the request order and repeat the revision, kind, name and type, so a client can reject an answer to another request. If only the digest fails, the icon keeps its `image` and has a gap with the role `digest`. A sprite returns individual layers. A missing layer leaves the others available and includes its order, role, path and reason when known.

Frame and variation numbers are zero-based. Direction can be a compass name or a Factorio direction from 0 through 15. For signals the service resolves the color and direction through the effective picture set and its alignment table. Supply an alignment index when the selected direction has multiple possible frames. A missing required state can leave a gap. See [supported definitions and omitted attachments](../docs/architecture/07-asset-selection.md#graphical-coverage).

A layer's `source` identifies the whole PNG. Its `region` is in source pixels. Sprite `shift` is the relative Factorio shift, `scale` the drawing scale, and `renderLayer` the declared render layer when available. Icon `left` and `top` are pixel offsets in the composition. Tint, crop and any icon resampling are already applied. Drawing order, world position and final presentation remain with the application.

An image descriptor contains `sha256`, `width`, `height` and encoded byte `size`. For an unchanged original the descriptor includes `original`. Echo that value as the image request's original path. The shared client does this automatically, checks bytes and dimensions, caches by content identity, and returns independent buffers.
