# Clusterio Graphics

Optional high-resolution prototype icons for Clusterio plugins and offline map tools. A graphics-capable host builds a complete catalog once per mod pack revision. Each consumer uses the same reader and keeps its existing fallback when Graphics is unavailable.

[Design and migration plan](docs/graphics.md) · [Full-pack measurements](docs/review.md) · [Implementation tracker](https://github.com/solarcloud7/clusterio-graphics/issues)

The initial milestone covers the shared Node library and offline exporter. Host integration, transfer and consumer adapters follow separately. No changes to Clusterio core are required.
