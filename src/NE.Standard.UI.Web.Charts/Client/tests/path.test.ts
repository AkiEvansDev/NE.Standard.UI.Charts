import assert from "node:assert/strict";
import test from "node:test";

import { areaPath, coord, linePath } from "../src/chart-path.ts";
import type { ChartPoint } from "../src/chart-path.ts";

const plot = { left: 0, top: 0, width: 100, height: 100 };
const scale = { min: 0, max: 10, logarithmic: false };

function point(key: string, x: number, y: number | null): ChartPoint {
    return { key, x, y };
}

test("a coordinate is two decimals at most, and never a negative zero", () => {
    assert.equal(coord(12), "12");
    assert.equal(coord(12.345), "12.35");
    assert.equal(coord(-0.001), "0");
    assert.equal(coord(Number.NaN), "0");
});

test("a line joins its points, the low end of the range at the bottom", () => {
    const points = [point("a", 0, 0), point("b", 5, 5), point("c", 10, 10)];

    assert.equal(linePath(points, scale, scale, plot, false, false), "M0 100 L50 50 L100 0");
});

test("a stepped line holds each value across to the next point's x and steps onto its corner", () => {
    const points = [point("a", 0, 2), point("b", 5, 8)];

    assert.equal(linePath(points, scale, scale, plot, true, false), "M0 80 H50 V20");
});

test("every step jumps at the point's own x so markers sit on the corners", () => {
    const points = [point("a", 0, 2), point("b", 5, 8), point("c", 10, 4)];

    assert.equal(linePath(points, scale, scale, plot, true, false), "M0 80 H50 V20 H100 V60");
});

test("a smooth line passes through every point", () => {
    const points = [point("a", 0, 0), point("b", 5, 5), point("c", 10, 10)];

    assert.equal(linePath(points, scale, scale, plot, false, true), "M0 100 C8.33 91.67 33.33 66.67 50 50 C66.67 33.33 91.67 8.33 100 0");
});

test("a row with no value breaks the line, and a run of one point draws nothing but its own mark", () => {
    const points = [point("a", 0, 0), point("b", 2, null), point("c", 5, 5), point("d", 10, 10)];

    assert.equal(linePath(points, scale, scale, plot, false, false), "M0 100 M50 50 L100 0");
    assert.equal(linePath([point("a", 0, 0)], scale, scale, plot, false, false), "M0 100");
    assert.equal(linePath([], scale, scale, plot, false, false), "");
});

test("clipped linePath and areaPath drop off-plot runs while preserving Catmull-Rom tangents inside zoomed view", () => {
    const zoomed = { min: 40, max: 60, logarithmic: false };
    const many = Array.from({ length: 101 }, (_, i) => point(`p${i}`, i, i % 10));
    const unclippedSmooth = linePath(many, zoomed, scale, plot, false, true, false);
    const clippedSmooth = linePath(many, zoomed, scale, plot, false, true, true);

    assert.ok(clippedSmooth.length < unclippedSmooth.length / 3);
    // Every cubic curve segment ending inside [0..100] matches the unclipped curve verbatim.
    assert.ok(unclippedSmooth.includes(clippedSmooth.replace(/^M[^C]+/, "")));

    const clippedArea = areaPath(many, zoomed, scale, plot, false, false, true);

    assert.ok(clippedArea.length < areaPath(many, zoomed, scale, plot, false, false, false).length / 3);
    assert.ok(clippedArea.endsWith(" Z"));
});
