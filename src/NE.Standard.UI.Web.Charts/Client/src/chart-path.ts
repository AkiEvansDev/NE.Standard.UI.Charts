// A series as the SVG it becomes; the port of `ChartPath`, so a server- and a browser-drawn chart match exactly.

import { plotRight, plotX, plotY, within } from "./chart-ticks.ts";
import type { Plot, Scale } from "./chart-ticks.ts";

export type ChartPoint = {
    readonly key: string;
    readonly x: number;
    readonly y: number | null;
    /** A third value the point is sized by, where the series names one. */
    readonly size?: number | null;
    /** Where a stacked point's bar or band starts: the total of its own side of the stack under it; absent where it stands on zero. */
    readonly base?: number | null;
};

/** One straight piece of a drawn line, from one place to the next. */
export type Segment = {
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
};

type Vertex = {
    readonly x: number;
    readonly y: number;
};

/** About how long a piece of a curve is, in drawing units: short enough that the pieces read as the curve. */
const CurvePiece = 4;

/** The line through the points, broken wherever a row had no value — a run of one point draws nothing, and its marker shows it. */
export function linePath(points: readonly ChartPoint[], x: Scale, y: Scale, plot: Plot, stepped: boolean, smooth: boolean, clipped = false): string {
    let path = "";
    let run: Vertex[] = [];

    for (const point of points) {
        if (point.y !== null) {
            run.push({ x: plotX(plot, x, point.x), y: plotY(plot, y, point.y) });
            continue;
        }

        path = appendShownRun(path, run, plot, stepped, smooth, clipped);
        run = [];
    }

    return appendShownRun(path, run, plot, stepped, smooth, clipped);
}

/**
 * The band between a series' line and what it stands on — each point's own `base` in a stack, or the axis's zero — closed like
 * the line.
 */
export function areaPath(points: readonly ChartPoint[], x: Scale, y: Scale, plot: Plot, stepped: boolean, smooth: boolean, clipped = false): string {
    const zero = plotY(plot, y, within(y, 0));
    let path = "";
    let start = -1;

    for (let i = 0; i <= points.length; i++) {
        if (i < points.length && points[i].y !== null) {
            if (start < 0)
                start = i;

            continue;
        }

        if (start >= 0)
            path = appendShownBands(path, points, start, i - 1, x, y, plot, stepped, smooth, zero, clipped);

        start = -1;
    }

    return path;
}

/**
 * The line `linePath` describes as straight pieces: Chrome antialiases a path at four samples a pixel, a staircase, and a lone
 * line smoothly.
 */
export function lineSegments(points: readonly ChartPoint[], x: Scale, y: Scale, plot: Plot, stepped: boolean, smooth: boolean): Segment[] {
    const segments: Segment[] = [];
    let run: Vertex[] = [];

    for (const point of points) {
        if (point.y !== null) {
            run.push({ x: plotX(plot, x, point.x), y: plotY(plot, y, point.y) });
            continue;
        }

        addRunPieces(segments, run, stepped, smooth, plot);
        run = [];
    }

    addRunPieces(segments, run, stepped, smooth, plot);

    return segments;
}

/**
 * One unbroken run's pieces, the way `linePath` walks it: straight, stepped, or curved. A piece wholly beside the plot is left out,
 * or a window deep in many points would lay a piece of every one of them off the plot.
 */
function addRunPieces(segments: Segment[], run: readonly Vertex[], stepped: boolean, smooth: boolean, plot: Plot): void {
    if (run.length < 2)
        return;

    if (stepped) {
        addStepPieces(segments, run, plot);
        return;
    }

    for (let i = 1; i < run.length; i++) {
        if (smooth)
            addCurvePieces(segments, run, i, plot);
        else
            addShownSegment(segments, plot, run[i - 1].x, run[i - 1].y, run[i].x, run[i].y);
    }
}

/** The stair `steps` draws: each value holds across to the next point's x, then steps up or down onto it. */
function addStepPieces(segments: Segment[], run: readonly Vertex[], plot: Plot): void {
    for (let i = 1; i < run.length; i++) {
        const from = run[i - 1];
        const to = run[i];

        addShownSegment(segments, plot, from.x, from.y, to.x, from.y);
        addShownSegment(segments, plot, to.x, from.y, to.x, to.y);
    }
}

/** A piece from one place to another, left out where it lies wholly beside the plot. */
function addShownSegment(segments: Segment[], plot: Plot, fromX: number, fromY: number, toX: number, toY: number): void {
    if (!beside(plot, Math.min(fromX, toX), Math.max(fromX, toX)))
        addSegment(segments, fromX, fromY, toX, toY);
}

/** Whether a stretch across, from its least x to its greatest, lies wholly before or past the plot, where none of it shows. */
function beside(plot: Plot, least: number, greatest: number): boolean {
    return greatest < plot.left || least > plotRight(plot);
}

/**
 * The curve `curve` draws into a point, cut into pieces about `CurvePiece` long — none where it lies wholly beside the plot, and
 * no more than the plot's edge is long, which a curve through a value far off a zoomed plot would pass many times over.
 */
function addCurvePieces(segments: Segment[], run: readonly Vertex[], index: number, plot: Plot): void {
    const before = Math.max(0, index - 2);
    const after = Math.min(run.length - 1, index + 1);

    const startX = run[index - 1].x;
    const startY = run[index - 1].y;
    const endX = run[index].x;
    const endY = run[index].y;
    const firstX = startX + (endX - run[before].x) / 6;
    const firstY = startY + (endY - run[before].y) / 6;
    const secondX = endX - (run[after].x - startX) / 6;
    const secondY = endY - (run[after].y - startY) / 6;

    // The curve lies inside the four points it is drawn through and toward, so one whose four lie beside the plot shows nothing.
    if (beside(plot, Math.min(startX, firstX, secondX, endX), Math.max(startX, firstX, secondX, endX)))
        return;

    const reach = distance(startX, startY, firstX, firstY) + distance(firstX, firstY, secondX, secondY) + distance(secondX, secondY, endX, endY);
    const pieces = Math.max(1, Math.min(Math.ceil(reach / CurvePiece), Math.ceil(2 * (plot.width + plot.height) / CurvePiece)));
    let atX = startX;
    let atY = startY;

    for (let k = 1; k <= pieces; k++) {
        const t = k / pieces;
        const rest = 1 - t;
        const a = rest * rest * rest;
        const b = 3 * rest * rest * t;
        const c = 3 * rest * t * t;
        const d = t * t * t;
        const nextX = a * startX + b * firstX + c * secondX + d * endX;
        const nextY = a * startY + b * firstY + c * secondY + d * endY;

        addSegment(segments, atX, atY, nextX, nextY);
        atX = nextX;
        atY = nextY;
    }
}

function distance(fromX: number, fromY: number, toX: number, toY: number): number {
    return Math.sqrt((toX - fromX) * (toX - fromX) + (toY - fromY) * (toY - fromY));
}

/** A piece from one place to another; none where the two are the same place, which would draw a dot of the line's cap. */
export function addSegment(segments: Segment[], fromX: number, fromY: number, toX: number, toY: number): void {
    if (fromX !== toX || fromY !== toY)
        segments.push({ x1: fromX, y1: fromY, x2: toX, y2: toY });
}

/** A coordinate as the markup carries it: two decimals at most, and never a negative zero. */
export function coord(value: number): string {
    if (!Number.isFinite(value))
        return "0";

    const rounded = Math.round(value * 100) / 100;

    return String(rounded === 0 ? 0 : rounded);
}

function appendShownRun(path: string, run: readonly Vertex[], plot: Plot, stepped: boolean, smooth: boolean, clipped: boolean): string {
    if (!clipped || run.length === 0)
        return appendRun(path, run, 0, run.length - 1, stepped, smooth);

    if (run.length === 1)
        return beside(plot, run[0].x, run[0].x) ? path : appendRun(path, run, 0, 0, stepped, smooth);

    for (const [from, to] of visibleSubruns(run, plot, smooth))
        path = appendRun(path, run, from, to, stepped, smooth);

    return path;
}

function appendShownBands(
    path: string,
    points: readonly ChartPoint[],
    from: number,
    to: number,
    x: Scale,
    y: Scale,
    plot: Plot,
    stepped: boolean,
    smooth: boolean,
    zero: number,
    clipped: boolean
): string {
    if (!clipped || from === to) {
        if (clipped && from === to) {
            const px = plotX(plot, x, points[from].x);

            if (beside(plot, px, px))
                return path;
        }

        return appendBand(path, points, from, to, from, to, x, y, plot, stepped, smooth, zero);
    }

    const xs: Vertex[] = [];

    for (let i = from; i <= to; i++)
        xs.push({ x: plotX(plot, x, points[i].x), y: 0 });

    for (const [subFrom, subTo] of visibleSubruns(xs, plot, smooth))
        path = appendBand(path, points, from, to, from + subFrom, from + subTo, x, y, plot, stepped, smooth, zero);

    return path;
}

/** Vertex index ranges `[start, end]` within `run` whose segments cross or sit inside `[plot.left, plotRight]`. */
function visibleSubruns(run: readonly Vertex[], plot: Plot, smooth: boolean): [number, number][] {
    const ranges: [number, number][] = [];

    for (let i = 1; i < run.length; i++) {
        let minX = Math.min(run[i - 1].x, run[i].x);
        let maxX = Math.max(run[i - 1].x, run[i].x);

        if (smooth) {
            const before = Math.max(0, i - 2);
            const after = Math.min(run.length - 1, i + 1);
            const firstX = run[i - 1].x + (run[i].x - run[before].x) / 6;
            const secondX = run[i].x - (run[after].x - run[i - 1].x) / 6;

            minX = Math.min(minX, firstX, secondX);
            maxX = Math.max(maxX, firstX, secondX);
        }

        if (beside(plot, minX, maxX))
            continue;

        const sliceFrom = i - 1;
        const sliceTo = i;
        const previous = ranges.at(-1);

        if (previous !== undefined && sliceFrom <= previous[1])
            previous[1] = Math.max(previous[1], sliceTo);
        else
            ranges.push([sliceFrom, sliceTo]);
    }

    return ranges;
}

function appendRun(path: string, run: readonly Vertex[], from: number, to: number, stepped: boolean, smooth: boolean): string {
    if (run.length === 0 || from > to)
        return path;

    const prefix = path.length > 0 ? path + " " : "";

    return prefix + `M${coord(run[from].x)} ${coord(run[from].y)}` + segments(run, from, to, stepped, smooth);
}

function segments(run: readonly Vertex[], from: number, to: number, stepped: boolean, smooth: boolean): string {
    if (stepped)
        return steps(run, from, to);

    let result = "";

    for (let i = from + 1; i <= to; i++) {
        if (smooth) {
            result += curve(run, i);
            continue;
        }

        result += ` L${coord(run[i].x)} ${coord(run[i].y)}`;
    }

    return result;
}

/**
 * Step-after interpolation: each value holds across to the next point's x, where the step jumps to the new value so every point's
 * marker sits on its corner.
 */
function steps(run: readonly Vertex[], from: number, to: number): string {
    if (to - from < 1)
        return "";

    let result = "";

    for (let i = from + 1; i <= to; i++)
        result += ` H${coord(run[i].x)} V${coord(run[i].y)}`;

    return result;
}

/** Walks a step-after run backward along a stacked band's base so the lower edge meets the series underneath without gaps. */
function reverseSteps(bottom: readonly Vertex[], from: number, to: number): string {
    let result = "";

    for (let i = from + 1; i <= to; i++)
        result += ` V${coord(bottom[i].y)} H${coord(bottom[i].x)}`;

    return result;
}

/** One segment as a cubic whose handles follow the points on either side — a Catmull-Rom curve, which passes through every point. */
function curve(run: readonly Vertex[], index: number): string {
    const before = Math.max(0, index - 2);
    const after = Math.min(run.length - 1, index + 1);

    const firstX = run[index - 1].x + (run[index].x - run[before].x) / 6;
    const firstY = run[index - 1].y + (run[index].y - run[before].y) / 6;
    const secondX = run[index].x - (run[after].x - run[index - 1].x) / 6;
    const secondY = run[index].y - (run[after].y - run[index - 1].y) / 6;

    return ` C${coord(firstX)} ${coord(firstY)} ${coord(secondX)} ${coord(secondY)} ${coord(run[index].x)} ${coord(run[index].y)}`;
}

/** One unbroken stretch of the band: the tops from `subFrom` to `subTo`, then the bases back. */
function appendBand(
    path: string,
    points: readonly ChartPoint[],
    runFrom: number,
    runTo: number,
    subFrom: number,
    subTo: number,
    x: Scale,
    y: Scale,
    plot: Plot,
    stepped: boolean,
    smooth: boolean,
    zero: number
): string {
    const padFrom = smooth ? Math.max(runFrom, subFrom - 1) : subFrom;
    const padTo = smooth ? Math.min(runTo, subTo + 1) : subTo;
    const top: Vertex[] = [];

    for (let i = padFrom; i <= padTo; i++)
        top.push({ x: plotX(plot, x, points[i].x), y: plotY(plot, y, points[i].y as number) });

    const localFrom = subFrom - padFrom;
    const localTo = subTo - padFrom;
    let result = appendRun(path, top, localFrom, localTo, stepped, smooth);

    // Nothing under it: the band closes on the axis's zero, which is one straight edge whatever the line did.
    if (points[subFrom].base === undefined || points[subFrom].base === null)
        return result + ` L${coord(top[localTo].x)} ${coord(zero)} L${coord(top[localFrom].x)} ${coord(zero)} Z`;

    const bottom: Vertex[] = [];

    for (let i = padTo; i >= padFrom; i--)
        bottom.push({ x: plotX(plot, x, points[i].x), y: plotY(plot, y, points[i].base ?? 0) });

    const bottomFrom = padTo - subTo;
    const bottomTo = padTo - subFrom;

    result += ` L${coord(bottom[bottomFrom].x)} ${coord(bottom[bottomFrom].y)}`;

    return result + (stepped ? reverseSteps(bottom, bottomFrom, bottomTo) : segments(bottom, bottomFrom, bottomTo, false, smooth)) + " Z";
}
