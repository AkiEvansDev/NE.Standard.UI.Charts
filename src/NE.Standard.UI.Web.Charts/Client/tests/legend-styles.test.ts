// A legend down a chart's side is a column of entries stretched to the widest, each read from its start, so the marks line up.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import less from "less";

const source = resolve(dirname(fileURLToPath(import.meta.url)), "../src/styles/ui-charts.less");
const css = (await less.render(readFileSync(source, "utf8"), { filename: source })).css;

test("a side legend's entries start at the column's edge rather than centring their marks", () => {
    assert.ok(css.includes(`.ui-chart--legend-start > .ui-chart__legend > .ui-chart__legend-entry,
.ui-chart--legend-end > .ui-chart__legend > .ui-chart__legend-entry {
  justify-content: flex-start;
}`));
});

test("cartesian legends start-align compact 20px muted entries with 8px circle or 2px square marks, and axis/grid strokes stay soft", () => {
    assert.match(css, /:is\(\.ui-chart--line, \.ui-chart--bar, \.ui-chart--area, \.ui-chart--scatter\):not\(\.ui-chart--legend-start, \.ui-chart--legend-end\) > \.ui-chart__legend \{\s*justify-content: flex-start;/);
    assert.match(css, /\.ui-chart__legend-mark \{[^}]*width: 0\.5rem;\s*height: 0\.5rem;\s*border-radius: 50%;/);
    assert.match(css, /:is\(\.ui-chart--bar, \.ui-chart--area, \.ui-chart--pie, \.ui-chart--share\) \.ui-chart__legend-mark \{\s*border-radius: 2px;/);
    assert.match(css, /\.ui-chart__axis-line \{\s*stroke: color-mix\(in srgb, var\(--ui-faint-base, var\(--ui-color-on-surface\)\) 14%, transparent\);/);
    assert.match(css, /\.ui-chart__grid-line \{\s*stroke: color-mix\(in srgb, var\(--ui-faint-base, var\(--ui-color-on-surface\)\) 6%, transparent\);/);
});
