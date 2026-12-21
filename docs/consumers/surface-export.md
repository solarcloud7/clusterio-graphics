# Surface Export • destination icons

[Consumer guides](README.md) · [Current Surface Export icon lookup](https://github.com/solarcloud7/clusterio-surface-export/blob/ab4a445a40283a78f6d1af1389c6302015632e1f/docker/seed-data/external_plugins/surface_export/web/icons.tsx)

**Integration example.** Surface Export already uses Clusterio’s standard metadata and web components. A gateway can optionally request a more detailed destination image without teaching the browser how to read Clusterio Asset Library sheets.

## A gateway to Nauvis

```mermaid
sequenceDiagram
  participant UI as Gateway view
  participant C as Consumer controller
  participant G as Asset Library
  UI->>C: Request the selected destination
  C->>C: Check access to this instance
  C->>G: Pin the configured pack and request Nauvis
  alt Current matching tile
    G-->>C: Image with dimensions
    C->>C: Encode PNG and check snapshot freshness
    C-->>UI: Return image and dimensions
  else Missing
    G-->>C: No matching artwork
    C-->>UI: Show the destination label
  else Pack changed
    G-->>C: Stale snapshot
    C-->>UI: Discard stale result and refresh
  end
```

| Step | Decision |
| --- | --- |
| Select | Resolve the correct instance, mod pack and prototype name on the controller. A localized label is for display. |
| Read | Call [`pack.getIcon({category: "space-location", name: "nauvis"})`](integrating.md#read-from-a-controller-plugin). The `space-location` category covers planets and other locations. |
| Deliver | Add the selected PNG and dimensions to an authorized consumer response. Keep catalog paths, ZIPs and full sheets off the wire. |
| Display | Reserve a fixed box for the icon. Keep the localized label visible and reuse the standard component if the image is absent. |

The controller can reuse one validated reader for a list of destinations. The browser receives only what it displays. The Asset Library plugin has no built-in HTTP route for this example.

**Acceptance check.** Give two packs different images for `nauvis`. Switch the destination while the first request is in flight. Discard the late response and verify that the current icon or label fits the same box.
