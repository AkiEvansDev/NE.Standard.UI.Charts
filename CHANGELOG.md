# Changelog — Charts

Each section below becomes the GitHub release body for that tag (`v<version>` in `NE.Standard.UI.Charts`) and is removed from this file after the release is cut.

## 2.16.0

- Adds two-finger pinch-to-zoom on zoomable plots, `pointerId` guarding on pan drags, and live one-finger band-axis scrub crosshairs/tooltips with `touch-action: pan-y` / `pan-x` on scrubbable plots; switches `Stepped` series to `step-after` (`H x_i V y_i` with reverse base steps on stacked areas) so markers sit directly on step corners; and builds on the framework's 2.16.0 release.
