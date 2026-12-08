# Changelog — Charts

Each section below becomes the GitHub release body for that tag (`v<version>` in `NE.Standard.UI.Charts`) and is removed from this file after the release is cut.

## 2.17.2

### Fixed

- **Live WebSocket collection patches on inactive (`0×0`) tabs:** attaches `ResizeObserver` immediately when `applyChange`, `applyWindow`, or `applyTotal` mutates a chart mounted inside a hidden `0×0` tab, and forces a full redraw on `0×0 → W×H` reveal whenever an empty `"Nothing to draw"` placeholder is still mounted.
