// Radial and part-of-whole chart rendering (pie, share bar, radar) and shared SVG/formatting primitives for `drawChart`.

import { PlainRadius, pointReach } from "./chart-bubbles.ts";
import type { ChartAxis, ChartModel } from "./chart-model.ts";
import { momentDate } from "./chart-moment.ts";
import type { LegendEntry, LegendRest } from "./chart-legend.ts";
import { ChartAttributes, ChartClasses, ChartVariables, ChartWords } from "./chart-names.ts";
import { coord } from "./chart-path.ts";
import type { ChartPoint, Segment } from "./chart-path.ts";
import { sectorsOf, spotAt } from "./chart-pie.ts";
import type { Sector, Spot } from "./chart-pie.ts";
import { radarEdges, radarOutline, radarRadius, radarReach, radarSpokes, ringLabel, spokeAnchor, spokeAngle } from "./chart-radar.ts";
import type { ChartData, ChartRow, ChartSeriesData } from "./chart-rows.ts";
import { shareWhole, sharesOf } from "./chart-share.ts";
import type { Share } from "./chart-share.ts";
import { ticks } from "./chart-ticks.ts";
import type { Plot, Scale } from "./chart-ticks.ts";
import type { Span } from "./chart-window.ts";
import type { ClientStrings, DomNames, DomRegistry, NumberCulturePack, NumberFormatting, Popups, SeriesColors, TemporalCulturePack, TemporalFormatting, Tooltips } from "ne-standard-ui";

export const SvgNamespace = "http://www.w3.org/2000/svg";

/** The air around the plot: a line of labels under it, a line more for a caption, and a hair of room at the far edges. */
export const PlotInset = 12;
export const LabelGap = 8;
/** A label's own line, which is what tells whether the one beside the plot has room for the next. */
export const LabelHeight = 16;

/** How a legend's share of the whole is written: a per cent to a tenth. */
const ShareFormat = "P1";
const CentreSelector = `:scope > .${ChartClasses.area} > .${ChartClasses.centre}`;

/** What a draw takes from the framework: how a value and a word are written, and the attribute names it writes as the framework does. */
export type ChartFormatting = {
    readonly numbers: NumberFormatting;
    readonly temporal: TemporalFormatting;
    readonly strings: ClientStrings;
    readonly names: DomNames;
    readonly focusReturn: Popups["focusReturn"];
    readonly ensureId: DomRegistry["ensureId"];
    readonly colors: SeriesColors;
    /**
     * A value standing on its own among words a tooltip reads as inline markup — a shared tooltip's x — made to read as written
     * (`tooltips.escape`); a word's arguments are escaped by `strings.format` under `markup`.
     */
    readonly escape: Tooltips["escape"];
};

/** What one chart holds between draws: what the server said, the rows as they now stand, and the series the viewer put away. */
export type ChartState = {
    readonly root: HTMLElement;
    readonly model: ChartModel;
    readonly rows: ChartRow[];
    readonly hidden: Set<string>;
    /** The stretch of the x axis the viewer moved to, or null for the whole of what the data reaches. */
    view: Span | null;
    /**
     * Whether the rows changed while the window stood at the far end: the next draw slides it along to a point past it before drawing,
     * and clears this.
     */
    follow: boolean;
    /** The box the canvas was last measured at by a draw, once the legend beside it was in step. */
    width: number;
    height: number;
    /** The id this chart's clip goes by, taken from the page's run of ids the first time the plot is cut. */
    clip: string | null;
    /** Cached measured widths of axis/spoke tick labels under `labelFont`. */
    labelWidths?: Map<string, number>;
    labelFont?: string;
};

/** Computed font signature for `.ui-chart__label`, used to invalidate cached label widths and configure offscreen 2D canvas measurement. */
export type ChartLabelFont = {
    readonly key: string;
    readonly canvasFont: string;
    readonly letterSpacing: string;
};

/** How a value is written on each axis, settled once per draw so a tick and a tooltip read the same. */
export type ChartFormats = {
    readonly x: string | null;
    readonly y: string | null;
};

/** A radar's spokes, their names, and the room the names leave beside the rim: across each side, and down. */
type RadarFrame = {
    readonly spokes: readonly number[];
    readonly names: readonly string[];
    readonly across: number;
    readonly down: number;
};

/**
 * A pie's and a share bar's legend: an entry per part rather than per series, named by the row's x as the x axis writes it, coloured
 * by its place. Where the legend is a table, each writes its value and its share of what the drawn parts share out; one put aside has
 * no share of it.
 */
export function partEntries(
    model: ChartModel,
    data: ChartData,
    hidden: ReadonlySet<string>,
    total: number | null,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    colors: number
): LegendEntry[] {
    const points = data.series.length > 0 ? data.series[0].points : [];
    const shares = sharesOf(keptValues(points, hidden), total);

    return points.map((point, index) => {
        const entry = {
            key: point.key,
            caption: formatValue(model.x, formats.x, point.x, data.categories, numbers, dates, formatting),
            color: formatting.colors.color(index, colors)
        };

        if (!model.legendValues)
            return entry;

        if (point.y === null)
            return { ...entry, value: formatting.strings.text(ChartWords.noReading), share: formatting.strings.text(ChartWords.noReading) };

        const value = formatValue(model.y, formats.y, point.y, [], numbers, dates, formatting);

        return hidden.has(point.key) ? { ...entry, value } : { ...entry, value, share: formatting.numbers.format(shares[index].length, ShareFormat, numbers) };
    });
}

/** Every point's value as a whole shared out reads it: one the legend put aside holds none. */
function keptValues(points: readonly ChartPoint[], hidden: ReadonlySet<string>): (number | null)[] {
    return points.map(point => (hidden.has(point.key) ? null : point.y));
}

/** What the kept parts leave of a share bar's total, named in the legend; none where they reach it or there is none. */
export function restEntry(
    model: ChartModel,
    data: ChartData,
    hidden: ReadonlySet<string>,
    total: number | null,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting
): LegendRest | null {
    const values = keptValues(data.series.length > 0 ? data.series[0].points : [], hidden);
    const whole = shareWhole(values, total);
    const rest = whole - shareWhole(values, null);

    if (rest <= 0)
        return null;

    const caption = model.remainderCaption ?? formatting.strings.text(ChartWords.rest);

    if (!model.legendValues)
        return { caption };

    return { caption, value: formatValue(model.y, formats.y, rest, [], numbers, dates, formatting), share: formatting.numbers.format(rest / whole, ShareFormat, numbers) };
}

/** A share bar's total off its root, as the server and a bound one's push write it; none where it is unset or no number. */
export function readTotal(root: Element): number | null {
    const total = Number.parseFloat(root.getAttribute(ChartAttributes.total) ?? "");

    return Number.isFinite(total) ? total : null;
}

/** The turn shared out between the first series' points; a sector the legend hid takes no angle, and colours stay where they were. */
export function drawPie(
    canvas: SVGSVGElement,
    state: ChartState,
    data: ChartData,
    width: number,
    height: number,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    colors: number
): void {
    const model = state.model;
    const points = data.series.length > 0 ? data.series[0].points : [];
    const shown: { point: ChartPoint; index: number }[] = [];

    for (let i = 0; i < points.length; i++) {
        if (!state.hidden.has(points[i].key))
            shown.push({ point: points[i], index: i });
    }

    const sectors = sectorsOf(shown.map(entry => entry.point.y));
    const centre = { x: width / 2, y: height / 2 };
    const radius = Math.min(width, height) / 2 - PlotInset;
    const inner = radius * model.donut;
    const group = append(canvas, "g", ChartClasses.plot);

    for (let i = 0; i < shown.length; i++) {
        if (sectors[i].sweep <= 0 || radius <= 0)
            continue;

        const point = shown[i].point;
        const shape = append(group, "g", ChartClasses.series);

        shape.setAttribute(ChartAttributes.series, point.key);
        shape.style.setProperty(ChartVariables.seriesColor, formatting.colors.color(shown[i].index, colors));

        // A ring from the hole to the rim, which the stylesheet cuts to the sector's own angles (the contract's mixins/arc.less).
        const sector = append(shape, "circle", ChartClasses.sector);

        sector.setAttribute("cx", coord(centre.x));
        sector.setAttribute("cy", coord(centre.y));
        sector.setAttribute("r", coord((radius + inner) / 2));
        sector.setAttribute("stroke-width", coord(radius - inner));
        sector.style.setProperty(ChartVariables.arcStart, degrees(sectors[i].start));
        sector.style.setProperty(ChartVariables.arcSweep, degrees(sectors[i].sweep));
        sector.setAttribute(ChartAttributes.point, point.key);
        // The group is named by its row, so the sector itself says which series a press on it belongs to.
        sector.setAttribute(ChartAttributes.series, data.series[0].series.key);

        if (!model.tooltip)
            continue;

        // The tooltip stands against the middle of the sector's own arc: the ring's box is the whole turn's, whatever the cut.
        const middle = spotAt(centre, (radius + inner) / 2, sectors[i].start + sectors[i].sweep / 2);
        const mark = append(shape, "circle", ChartClasses.sectorAnchor);

        // A point's words, the series naming what the value counts.
        sector.setAttribute(ChartAttributes.sectorTooltip, tooltipText(model, data.series[0], point.x, point.y ?? 0, data.categories, formats, numbers, dates, formatting));
        mark.setAttribute("cx", coord(middle.x));
        mark.setAttribute("cy", coord(middle.y));
        mark.setAttribute("r", "1");
    }

    drawSectorEdges(group, sectors, centre, radius, inner);

    // The words over the hole are the framework's to write; the drawing gives them the square the hole holds to wrap in, and hides
    // them while the empty word stands there.
    const words = state.root.querySelector<HTMLElement>(CentreSelector);
    const room = `${coord(Math.max(inner, 0) * Math.SQRT2)}px`;

    if (words !== null && words.style.maxWidth !== room)
        words.style.maxWidth = room;

    words?.classList.toggle(ChartClasses.centreHidden, points.length === 0);

    if (points.length === 0)
        drawEmpty(canvas, { left: 0, top: 0, width, height }, formatting);
}

/** An angle as the stylesheet writes one. */
function degrees(radians: number): string {
    return `${coord((radians * 180) / Math.PI)}deg`;
}

/** The line at the start of every sector that has a neighbour, from the hole to the rim; a sector alone on the turn has none. */
function drawSectorEdges(group: SVGElement, sectors: readonly Sector[], centre: Spot, radius: number, inner: number): void {
    const drawn = sectors.filter(sector => sector.sweep > 0);

    if (drawn.length < 2 || radius <= 0)
        return;

    for (const sector of drawn) {
        const from = spotAt(centre, inner, sector.start);
        const to = spotAt(centre, radius, sector.start);
        const lineElement = append(group, "line", ChartClasses.sectorEdge);

        lineElement.setAttribute("x1", coord(from.x));
        lineElement.setAttribute("y1", coord(from.y));
        lineElement.setAttribute("x2", coord(to.x));
        lineElement.setAttribute("y2", coord(to.y));
    }
}

/**
 * A share bar: the first series' kept points one after another along the bar, on whole pixels, and what they leave of the total as
 * its empty track. A part the legend hid takes none of it, and colours stay where they were; one followed by another piece of the bar
 * stops a pixel short of it, so neighbours read apart on the ground, as a sector's edge parts them.
 */
export function drawShare(
    canvas: SVGSVGElement,
    state: ChartState,
    data: ChartData,
    width: number,
    height: number,
    total: number | null,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    colors: number
): void {
    const model = state.model;
    const points = data.series.length > 0 ? data.series[0].points : [];
    const parts = sharesOf(keptValues(points, state.hidden), total);
    const last = lastDrawn(parts);
    const end = last < 0 ? 0 : Math.round((parts[last].start + parts[last].length) * width);
    const group = append(canvas, "g", ChartClasses.plot);

    for (let i = 0; i < points.length; i++) {
        if (parts[i].length <= 0)
            continue;

        const point = points[i];
        const start = Math.round(parts[i].start * width);
        const rawLength = Math.round((parts[i].start + parts[i].length) * width) - start;
        const length = Math.max(1, rawLength - ((i < last || end < width) && rawLength > 1 ? 1 : 0));
        const shape = append(group, "g", ChartClasses.series);
        const segment = append(shape, "rect", ChartClasses.segment);

        shape.setAttribute(ChartAttributes.series, point.key);
        shape.style.setProperty(ChartVariables.seriesColor, formatting.colors.color(i, colors));
        segment.setAttribute("x", coord(start));
        segment.setAttribute("y", "0");
        segment.setAttribute("width", coord(length));
        segment.setAttribute("height", coord(height));
        segment.setAttribute(ChartAttributes.point, point.key);
        // The group is named by its row, so the part itself says which series a press on it belongs to.
        segment.setAttribute(ChartAttributes.series, data.series[0].series.key);

        if (model.tooltip)
            segment.setAttribute(formatting.names.tooltip, tooltipText(model, data.series[0], point.x, point.y ?? 0, data.categories, formats, numbers, dates, formatting));
    }

    if (end >= width)
        return;

    const rest = append(group, "rect", ChartClasses.rest);

    rest.setAttribute("x", coord(end));
    rest.setAttribute("y", "0");
    rest.setAttribute("width", coord(width - end));
    rest.setAttribute("height", coord(height));
}

/** The last part that takes any of the bar, or -1 where none does. */
function lastDrawn(parts: readonly Share[]): number {
    for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i].length > 0)
            return i;
    }

    return -1;
}

/** The radar's spokes and their names, measured against the chart's cached label widths. */
export function readRadarFrame(
    canvas: SVGSVGElement,
    model: ChartModel,
    data: ChartData,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    state?: ChartState,
    font: ChartLabelFont | null = null
): RadarFrame {
    const spokes = radarSpokes(data.series.map(entry => entry.drawn));
    const names = spokes.map(spoke => formatValue(model.x, formats.x, spoke, data.categories, numbers, dates, formatting));
    const widths = ensureLabelWidths(canvas, state, font, names);
    const widest = names.reduce((longest, name) => Math.max(longest, widths.get(name) ?? 0), 0);

    return { spokes, names, across: widest + LabelGap + PlotInset, down: LabelHeight + LabelGap + PlotInset };
}

/** The radar: spokes, rings and each kept series' filled outline; a hidden series keeps its spokes, so the shape the rest make doesn't turn. */
export function drawRadar(
    drawing: SVGSVGElement,
    frame: RadarFrame,
    state: ChartState,
    data: ChartData,
    visible: readonly ChartSeriesData[],
    y: Scale,
    width: number,
    height: number,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    colors: number
): void {
    const model = state.model;
    const spokes = frame.spokes;
    const centre = { x: width / 2, y: height / 2 };
    const radius = radarRadius(width, height, frame.across, frame.down);
    const values = state.rows.length > 0 || model.y.min !== null || model.y.max !== null ? ticks(model.y.kind, y, model.y.ticks) : [];
    const rings = values.map(value => ({ value, text: formatValue(model.y, formats.y, value, [], numbers, dates, formatting) }));

    if (spokes.length > 0 && radius > 0)
        drawRadarFrame(drawing, model, frame.names, rings, y, centre, radius);

    const group = append(drawing, "g", ChartClasses.plot);
    // Every band under every series' outline and marks: a later series' band laid over an earlier one would take its corners from
    // the pointer.
    const bands = append(group, "g", ChartClasses.bands);

    for (const entry of visible)
        drawRadarSeries(group, bands, model, entry, spokes, y, centre, radius, data.categories, formats, numbers, dates, formatting, colors);

    // Over the series, which a ring's value is read against, haloed in the ground so a line under it does not cross it.
    if (spokes.length > 0 && radius > 0)
        drawRingLabels(drawing, rings, y, centre, radius, spokes.length);

    if (state.rows.length === 0)
        drawEmpty(drawing, { left: 0, top: 0, width, height }, formatting);
}

/** What the series are read against: rings, rim, spokes and their names, where the axes ask for them. */
function drawRadarFrame(
    canvas: SVGSVGElement,
    model: ChartModel,
    names: readonly string[],
    rings: readonly { readonly value: number; readonly text: string }[],
    y: Scale,
    centre: Spot,
    radius: number
): void {
    const count = names.length;

    if (model.y.grid) {
        const grid = append(canvas, "g", ChartClasses.grid);

        for (const ring of rings) {
            const reach = radarReach(y, ring.value, radius);

            if (reach > 0 && reach < radius)
                radarRing(grid, ChartClasses.gridLine, count, centre, reach);
        }
    }

    const axes = append(canvas, "g", ChartClasses.axes);

    radarRing(axes, ChartClasses.axisLine, count, centre, radius);

    for (let i = 0; i < count; i++) {
        const angle = spokeAngle(i, count);
        const tip = spotAt(centre, radius, angle);
        const name = spotAt(centre, radius + LabelGap, angle);

        if (model.x.grid)
            line(axes, ChartClasses.axisLine, centre.x, centre.y, tip.x, tip.y);

        text(axes, ChartClasses.label, names[i], name.x, spokeNameBaseline(angle, name.y), spokeAnchor(angle));
    }
}

/** One ring: the shape through every spoke at the same reach, drawn as its sides. */
function radarRing(parent: SVGElement, className: string, count: number, centre: Spot, reach: number): void {
    const spots: Spot[] = [];

    for (let i = 0; i < count; i++)
        spots.push(spotAt(centre, reach, spokeAngle(i, count)));

    segmentGroup(parent, className, radarEdges(spots));
}

/** Where a spoke's name sits for its tip: above one at the top of the turn, under one at the bottom, level beside the rest. */
function spokeNameBaseline(angle: number, y: number): number {
    const down = Math.sin(angle);

    return down < -0.3 ? y : down > 0.3 ? y + 12 : y + 4;
}

/** One series closed into a shape over the spokes, its outline at the centre on a spoke it has no value on. */
function drawRadarSeries(
    group: SVGElement,
    bands: SVGElement,
    model: ChartModel,
    entry: ChartSeriesData,
    spokes: readonly number[],
    y: Scale,
    centre: Spot,
    radius: number,
    categories: readonly string[],
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    colors: number
): void {
    const markers = entry.series.markers ?? model.markers;
    const byPlace = new Map<number, ChartPoint>();

    for (const point of entry.drawn) {
        if (!byPlace.has(point.x))
            byPlace.set(point.x, point);
    }

    const points = spokes.map(spoke => byPlace.get(spoke) ?? null);
    const spots = points.map((point, i) => spotAt(centre, radarReach(y, point?.y ?? null, radius), spokeAngle(i, spokes.length)));
    const shape = append(group, "g", ChartClasses.series);
    const color = colorOf(entry, colors, formatting.colors);

    shape.setAttribute(ChartAttributes.series, entry.series.key);
    shape.style.setProperty(ChartVariables.seriesColor, color);
    // The band stays a path: its edge lies under the outline, and it is four-fifths transparent.
    drawBand(bands, entry.series.key, color, radarOutline(spots));
    segmentGroup(shape, ChartClasses.line, radarEdges(spots));

    // As on a line: a chart that draws no marks still needs something for a tooltip or a point click to anchor on.
    if (!markers && !model.tooltip && !model.pressable)
        return;

    for (let i = 0; i < points.length; i++) {
        const point = points[i];

        if (point === null || point.y === null)
            continue;

        const tooltip = model.tooltip ? tooltipText(model, entry, point.x, point.y, categories, formats, numbers, dates, formatting) : null;

        drawPointMark(shape, point.key, spots[i].x, spots[i].y, markers ? PlainRadius - 1 : PlainRadius + 1, markers, tooltip, formatting.names);
    }
}

/**
 * Each ring's value on the middle of its first side, half a spoke off the corners the series have there; one that would sit on the
 * one written before it is left out.
 */
function drawRingLabels(canvas: SVGSVGElement, rings: readonly { readonly value: number; readonly text: string }[], y: Scale, centre: Spot, radius: number, count: number): void {
    const labels = append(canvas, "g", ChartClasses.axes);
    let last = Number.NaN;

    for (const ring of rings) {
        const reach = radarReach(y, ring.value, radius);
        const spot = ringLabel(centre, reach, count);

        if (reach <= 0 || (Number.isFinite(last) && Math.abs(spot.y - last) < LabelHeight))
            continue;

        last = spot.y;
        text(labels, `${ChartClasses.label} ${ChartClasses.ringLabel}`, ring.text, spot.x, spot.y + 4, "middle");
    }
}

/** One series' band, in the layer of bands under every series: keyed and coloured as its series is, so it is read as one with it. */
export function drawBand(bands: SVGElement, key: string, color: string, outline: string): void {
    const fill = append(bands, "path", ChartClasses.fill);

    fill.setAttribute(ChartAttributes.series, key);
    fill.style.setProperty(ChartVariables.seriesColor, color);
    fill.setAttribute("d", outline);
}

/** A value as its axis writes it: a name, a moment under its pattern, or a number under its format. */
export function formatValue(
    axis: ChartAxis,
    format: string | null,
    value: number,
    categories: readonly string[],
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting
): string {
    if (axis.kind === "Category") {
        const index = Math.round(value);

        return index >= 0 && index < categories.length ? categories[index] : "";
    }

    return axis.kind === "Time"
        ? formatting.temporal.format(momentDate(value), format, dates)
        : formatting.numbers.format(value, format, numbers);
}

const MaxCachedLabels = 512;
const LabelFontRem = 0.6875;
let offscreenContext: CanvasRenderingContext2D | null | undefined;

function getOffscreenMeasureContext(): CanvasRenderingContext2D | null {
    if (offscreenContext !== undefined)
        return offscreenContext;

    if (typeof document === "undefined") {
        offscreenContext = null;
        return null;
    }

    const probe = document.createElement("canvas") as HTMLCanvasElement & { getContext?: (contextId: "2d") => CanvasRenderingContext2D | null };
    const context = typeof probe.getContext === "function" ? probe.getContext("2d") : null;

    offscreenContext = context !== null && typeof context.measureText === "function" ? context : null;
    return offscreenContext;
}

/** Reads the computed font of `.ui-chart__label` without mutating the DOM; returns null in stub test environments without `getComputedStyle`. */
export function readLabelFont(root: HTMLElement, canvas: SVGSVGElement): ChartLabelFont | null {
    if (typeof getComputedStyle !== "function")
        return null;

    const sample = canvas.querySelector(`.${ChartClasses.label}`);

    if (sample !== null) {
        const style = getComputedStyle(sample);
        const variantCaps = style.fontVariantCaps === "small-caps" ? "small-caps" : "normal";
        const canvasFont = `${style.fontStyle || "normal"} ${variantCaps} ${style.fontWeight || "400"} ${style.fontSize || "11px"} ${style.fontFamily || "sans-serif"}`;
        const letterSpacing = style.letterSpacing || "normal";

        return {
            key: `${canvasFont}|${letterSpacing}|${style.fontVariant || ""}|${style.fontFeatureSettings || ""}|${style.fontVariantNumeric || ""}`,
            canvasFont,
            letterSpacing
        };
    }

    const style = getComputedStyle(root);
    const docRoot = root.ownerDocument?.documentElement;
    const rem = docRoot !== null && docRoot !== undefined ? (Number.parseFloat(getComputedStyle(docRoot).fontSize) || 16) : 16;
    const fontSize = `${Math.round(rem * LabelFontRem * 1000) / 1000}px`;
    const variantCaps = style.fontVariantCaps === "small-caps" ? "small-caps" : "normal";
    const canvasFont = `${style.fontStyle || "normal"} ${variantCaps} ${style.fontWeight || "400"} ${fontSize} ${style.fontFamily || "sans-serif"}`;
    const letterSpacing = style.letterSpacing || "normal";

    return {
        key: `${canvasFont}|${letterSpacing}|${style.fontVariant || ""}|${style.fontFeatureSettings || ""}|${style.fontVariantNumeric || ""}`,
        canvasFont,
        letterSpacing
    };
}

/** Populates and returns cached pixel widths for `labels` on `state`, invalidating when `font` changes and batching misses. */
export function ensureLabelWidths(
    canvas: SVGSVGElement,
    state: ChartState | undefined,
    font: ChartLabelFont | null,
    labels: readonly string[]
): ReadonlyMap<string, number> {
    const widths = state === undefined ? new Map<string, number>() : (state.labelWidths ??= new Map<string, number>());

    if (state !== undefined && font !== null && state.labelFont !== font.key) {
        widths.clear();
        state.labelFont = font.key;
    }

    if (widths.size > MaxCachedLabels)
        widths.clear();

    const missing: string[] = [];
    const queued = new Set<string>();

    for (const label of labels) {
        if (!widths.has(label) && !queued.has(label)) {
            queued.add(label);
            missing.push(label);
        }
    }

    if (missing.length === 0)
        return widths;

    const context = font === null ? null : getOffscreenMeasureContext();

    if (context !== null && font !== null) {
        context.font = font.canvasFont;

        const hasCanvasLetterSpacing = "letterSpacing" in context;
        const extraLetterSpacing = !hasCanvasLetterSpacing && font.letterSpacing !== "normal"
            ? (Number.parseFloat(font.letterSpacing) || 0)
            : 0;

        if (hasCanvasLetterSpacing)
            (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = font.letterSpacing === "normal" ? "0px" : font.letterSpacing;

        for (const label of missing) {
            const extra = extraLetterSpacing !== 0 ? Math.max(0, label.length - 1) * extraLetterSpacing : 0;

            widths.set(label, context.measureText(label).width + extra);
        }

        return widths;
    }

    // Fallback when 2D canvas measurement is unavailable (such as stub DOM unit tests): measure all missing labels in one `<tspan>` pass.
    const element = document.createElementNS(SvgNamespace, "text");
    const spans: SVGTextContentElement[] = [];

    element.setAttribute("class", ChartClasses.label);
    element.setAttribute("visibility", "hidden");

    for (const label of missing) {
        const span = document.createElementNS(SvgNamespace, "tspan") as SVGTextContentElement;

        span.textContent = label;
        element.appendChild(span);
        spans.push(span);
    }

    canvas.appendChild(element);

    for (let i = 0; i < missing.length; i++)
        widths.set(missing[i], spans[i].getComputedTextLength());

    element.remove();

    return widths;
}

/** A point's two circles where it stands: the mark, and the fixed-size one the pointer answers, carrying the tooltip. */
export function drawPointMark(shape: SVGElement, key: string, x: number, y: number, radius: number, painted: boolean, tooltip: string | null, names: DomNames): void {
    const at = { x: coord(x), y: coord(y) };
    const group = append(shape, "g", ChartClasses.point);

    group.setAttribute(ChartAttributes.point, key);

    const marker = append(group, "circle", painted ? ChartClasses.marker : `${ChartClasses.marker} ${ChartClasses.bareMarker}`);

    marker.setAttribute("cx", at.x);
    marker.setAttribute("cy", at.y);
    marker.setAttribute("r", coord(radius));

    // A separate, fixed-size hit target: a marker that grows under the pointer would slip from under it, and a mark of three is
    // hard to find.
    const hit = append(group, "circle", ChartClasses.hit);

    hit.setAttribute("cx", at.x);
    hit.setAttribute("cy", at.y);
    hit.setAttribute("r", coord(pointReach(radius)));

    if (tooltip !== null)
        hit.setAttribute(names.tooltip, tooltip);
}

/** What a point says on hover: its series, its x and its value, each written as its own axis writes it. */
export function tooltipText(
    model: ChartModel,
    series: ChartSeriesData,
    x: number,
    value: number,
    categories: readonly string[],
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting
): string {
    const left = formatValue(model.x, formats.x, x, categories, numbers, dates, formatting);
    const right = formatValue(model.y, formats.y, value, [], numbers, dates, formatting);

    return pointWords(series.series.caption, left, right, formatting);
}

/** A point's words from its caption and its written values, each as written: a tooltip reads its words as inline markup, the template's own kept. */
export function pointWords(caption: string, x: string, y: string, formatting: Pick<ChartFormatting, "strings">): string {
    return formatting.strings.format(ChartWords.point, { series: caption, x, y }, true);
}

/** A chart with no rows keeps its frame and says there is nothing in it. */
export function drawEmpty(canvas: SVGSVGElement, plot: Plot, formatting: ChartFormatting): void {
    const word = formatting.strings.text(ChartWords.empty);

    if (word.length === 0)
        return;

    text(canvas, ChartClasses.empty, word, plot.left + plot.width / 2, plot.top + plot.height / 2, "middle");
}

/** The colour of a series: the one the author gave, or its place in the theme's categorical run, cycled by the run's length. */
export function colorOf(series: ChartSeriesData, colors: number, palette: SeriesColors): string {
    if (series.series.color !== null && series.series.color.length > 0)
        return series.series.color;

    return palette.color(series.index, colors);
}

export function append(parent: Element, tag: string, className: string): SVGElement {
    const element = document.createElementNS(SvgNamespace, tag);

    element.setAttribute("class", className);
    parent.appendChild(element);

    return element;
}

/** A line as `<line>` pieces under one group, since Chrome antialiases a path as a staircase (`lineSegments`). */
export function segmentGroup(parent: Element, className: string, segments: readonly Segment[]): void {
    const group = append(parent, "g", className);

    for (const segment of segments) {
        const element = document.createElementNS(SvgNamespace, "line");

        element.setAttribute("x1", coord(segment.x1));
        element.setAttribute("y1", coord(segment.y1));
        element.setAttribute("x2", coord(segment.x2));
        element.setAttribute("y2", coord(segment.y2));
        group.appendChild(element);
    }
}

export function line(parent: Element, className: string, x1: number, y1: number, x2: number, y2: number): void {
    const element = append(parent, "line", className);

    element.setAttribute("x1", coord(x1));
    element.setAttribute("y1", coord(y1));
    element.setAttribute("x2", coord(x2));
    element.setAttribute("y2", coord(y2));
}

export function text(parent: Element, className: string, value: string, x: number, y: number, anchor: string): SVGElement {
    const element = append(parent, "text", className);

    element.setAttribute("x", coord(x));
    element.setAttribute("y", coord(y));
    element.setAttribute("text-anchor", anchor);
    element.textContent = value;

    return element;
}
