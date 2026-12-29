# Changelog — Charts

Each section below becomes the GitHub release body for that tag (`v<version>` in `NE.Standard.UI.Charts`) and is removed from this file after the release is cut.

## 4.2.0

### Changed

- Built on the framework's 4.2.0 release.

### Fixed

- Scoped `window-change` to `ownTarget`, preserved enclosing row keys ahead of `point-click` dynamic parameters, and cancelled active gestures, settling timers, and point highlights when a chart becomes inert.
