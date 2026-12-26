# Changelog — Charts

Each section below becomes the GitHub release body for that tag (`v<version>` in `NE.Standard.UI.Charts`) and is removed from this file after the release is cut.

## 4.0.0

### Breaking Changes

- Extracted `IMarkerChartComponent` (`ShowMarkers`) for `LineChartComponent` and `RadarChartComponent`, and consolidated `IShareChartComponent` and `IStackedChartComponent` properties.
- Migrated the browser client plugin to framework `ContractVersion = 5` and aligned Less tokens.

### Added

- Added `ITooltipComponent` and `IAccessibleNameComponent` support to `ChartComponentBase` and `GaugeComponent`, and optional-binding support (`optional: false`) on `BindVisibleRange`.

### Changed

- Eliminated forced synchronous reflows in chart layout and drawing, refreshed charts on web-font reload, and tightened accessible-name and localized-word rendering.
- Built on the framework's 4.0.0 release.
