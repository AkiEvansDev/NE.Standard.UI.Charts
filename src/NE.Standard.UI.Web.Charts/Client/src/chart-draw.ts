// Drawing a chart at the size it really got: text doesn't scale with a viewBox, so once the browser knows the box, the canvas
// is rebuilt here — grid, axes, and each series' path and marks.

import { bandWidth, barOf, barSlots } from "./chart-bars.ts";
import { PlainRadius, bubbleRadius, pointReach } from "./chart-bubbles.ts";
import { categoryNames, isHorizontal } from "./chart-model.ts";
import type { ChartAxis, ChartModel } from "./chart-model.ts";
import { momentDate } from "./chart-moment.ts";
import { fitTurn, placeSideLegend, syncLegend } from "./chart-legend.ts";
import type { LegendEntry, LegendRest } from "./chart-legend.ts";
import { ChartAttributes, ChartClasses, ChartKinds, ChartVariables, ChartWords, ClientNames, DrawnClipPrefix } from "./chart-names.ts";
import { areaPath, coord, linePath, lineSegments } from "./chart-path.ts";
import { sectorsOf, spotAt } from "./chart-pie.ts";
import type { Sector, Spot } from "./chart-pie.ts";
import { shareWhole, sharesOf } from "./chart-share.ts";
import type { Share } from "./chart-share.ts";
import { radarEdges, radarOutline, radarRadius, radarReach, radarSpokes, ringLabel, spokeAnchor, spokeAngle } from "./chart-radar.ts";
import type { ChartPoint, Segment } from "./chart-path.ts";
import { buildData } from "./chart-rows.ts";
import type { ChartData, ChartRow, ChartSeriesData } from "./chart-rows.ts";
import { stackSeries } from "./chart-stack.ts";
import { clampWindow, followWindow, windowExtent } from "./chart-window.ts";
import type { Span } from "./chart-window.ts";
import { defaultFormat, plotBottom, plotDown, plotRight, plotX, plotY, resolveRange, step, ticks, within } from "./chart-ticks.ts";
import type { Plot, Scale } from "./chart-ticks.ts";
import type { ClientStrings, DomNames, DomRegistry, NumberCulturePack, NumberFormatting, Popups, SeriesColors, TemporalCulturePack, TemporalFormatting, Tooltips } from "ne-standard-ui";

const SvgNamespace = "http://www.w3.org/2000/svg";

/** The air around the plot: a line of labels under it, a line more for a caption, and a hair of room at the far edges. */
const PlotInset = 12;
const TickHeight = 22;
const CaptionHeight = 16;
const LabelGap = 8;
/** A label's own line, which is what tells whether the one beside the plot has room for the next. */
const LabelHeight = 16;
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
};

/** What a draw settled on, so a wheel and a drag can be read against the picture they land on. */
export type ChartFrame = {
    readonly plot: Plot;
    readonly x: Scale;
    /** The whole of what the data reaches, which is what a window is clamped inside. */
    readonly whole: Span;
    /** Where the newest point stands, which a window reaches to stand at the far end and a followed one ends at; null with no data. */
    readonly newest: number | null;
    /** Every x the drawn series hold, with what one tooltip says there; empty where the chart names its points one at a time. */
    readonly columns: readonly ChartColumn[];
    /** The canvas the frame is drawn on, kept so a pointer's every move reads its box without a search of the chart. */
    readonly canvas: SVGSVGElement;
    /** The line a shared tooltip is read against; null where the chart shares none. */
    readonly rule: SVGElement | null;
};

/** One x as a shared tooltip reads it: its place on the band axis and what every drawn series says there, written when first read. */
export type ChartColumn = {
    readonly at: number;
    readonly text: string;
};

/** One mark of an axis: where it stands, the words under it, and how wide they are in this chart's own type. */
type ChartTickLabel = {
    readonly value: number;
    readonly text: string;
    readonly width: number;
};

/** How a value is written on each axis, settled once per draw so a tick and a tooltip read the same. */
type ChartFormats = {
    readonly x: string | null;
    readonly y: string | null;
};

/** Draws the chart over its own canvas; a chart the page has not laid out yet keeps the frame the server drew. */
export function drawChart(state: ChartState, formatting: ChartFormatting): ChartFrame | null {
    const canvas = state.root.querySelector<SVGSVGElement>(`.${ChartClasses.canvas}`);

    if (canvas === null)
        return null;

    const model = state.model;
    const built = buildData(state.rows, model, formatting.temporal.parse, formatting.numbers.parseInvariant);
    // Translated at every draw, so a language switch's redraw writes the names and any data-discovered series captions anew; a name's place is the rows' own text.
    const data: ChartData = {
        ...built,
        series: model.translateSeriesNames
            ? built.series.map((entry, index) => (index < model.series.length ? entry : { ...entry, series: { ...entry.series, caption: formatting.strings.resolveText(entry.series.key) } }))
            : built.series,
        categories: categoryNames(model.x, built.categories, text => formatting.strings.resolveText(text))
    };
    const visible = data.series.filter(series => !state.hidden.has(series.series.key));

    // The stack is of the series actually drawn: one the legend put aside leaves it rather than holding a gap in it.
    if (model.stacked)
        stackSeries(visible);

    const whole = resolveRange(model.x, data.xMin, data.xMax, data.categories.length);
    // Where the newest point stands, which a window reaches to stand at the far end and a followed one ends at — not the axis's rounded
    // end past it, which would show an empty stretch; a category's whole place, which its range reaches half a place past.
    const newest = data.xMin > data.xMax ? null : model.x.kind === "Category" ? whole.max : data.xMax;

    // A followed window slides before the draw, which draws it once; over data only, as with none the whole is a stand-in (1970). Only
    // a point past the window moves it: a change that brought none, a replace or a removal, leaves it where it stood.
    if (state.follow && state.view !== null && newest !== null && newest > state.view.to)
        state.view = followWindow(state.view, whole.min, newest);

    state.follow = false;

    const window = state.view === null ? null : clampWindow(state.view, whole.min, whole.max);
    const extent = windowExtent(visible.map(series => series.drawn), window);
    const x = window === null ? whole : { ...whole, min: window.from, max: window.to };
    // A radar's baseline is its centre, so zero is part of its range as it is of a bar's.
    const y = resolveRange(model.y, extent.min, extent.max, 0, model.kind === ChartKinds.area || model.kind === ChartKinds.bar || model.kind === ChartKinds.radar);
    const numbers = formatting.numbers.readCulture(state.root);
    const dates = formatting.temporal.readCulture(state.root);
    const formats: ChartFormats = {
        x: model.x.format ?? defaultFormat(model.x.kind, step(model.x.kind, x.min, x.max, model.x.ticks)),
        y: model.y.format ?? defaultFormat(model.y.kind, step(model.y.kind, y.min, y.max, model.y.ticks))
    };

    const colors = formatting.colors.count(state.root);
    const parts = model.kind === ChartKinds.pie || model.kind === ChartKinds.share;
    const total = model.kind === ChartKinds.share ? readTotal(state.root) : null;
    const listed = model.hideEmptySeries ? data.series.filter(entry => entry.points.some(point => point.y !== null)) : data.series;
    // A pie's and a share bar's legend names its parts rather than its series.
    const entries = parts
        ? partEntries(model, data, state.hidden, total, formats, numbers, dates, formatting, colors)
        : listed.map(entry => ({ key: entry.series.key, caption: entry.series.caption, color: colorOf(entry, colors, formatting.colors) }));
    const rest = model.kind === ChartKinds.share ? restEntry(model, data, state.hidden, total, formats, numbers, dates, formatting) : null;

    // The legend first: its entries move the plot's box, and a box measured before them would stretch the old frame into the new.
    if (model.legend !== "None")
        syncLegend(state.root, entries, rest, state.hidden, formatting.names, formatting.focusReturn, model.legendValues, model.legendColumns ?? null);

    // Beside the plot or under it, before the plot's box is measured: where the legend stands is what the plot is left.
    placeSideLegend(state.root, model.legend);

    // A radar's spoke names are measured before the box: they are what its turn leaves room for beside the rim, and the box a turn
    // beside its legend stands on is as wide as the turn needs.
    const radar = model.kind === ChartKinds.radar ? readRadarFrame(canvas, model, data, formats, numbers, dates, formatting) : null;
    const area = canvas.parentElement;

    if (area !== null)
        fitTurn(state.root, area, model.legend, model.kind === ChartKinds.pie ? 0 : radar === null ? null : 2 * (radar.across - radar.down));

    labelCanvas(canvas, entries, formatting);

    const box = canvas.getBoundingClientRect();
    const width = Math.round(box.width);
    const height = Math.round(box.height);

    state.width = width;
    state.height = height;

    if (width < 2 || height < 2)
        return null;

    canvas.setAttribute("viewBox", `0 0 ${coord(width)} ${coord(height)}`);

    // Drawn off the page and put in place in one step, or every appended element would be a mutation for every observer.
    const drawing = document.createElementNS(SvgNamespace, "svg");

    // A turn shared out has no axes to lay out, and no labels to measure: the sectors are the whole drawing.
    if (model.kind === ChartKinds.pie) {
        state.root.classList.remove(ClientNames.scrubbable);
        drawPie(drawing, state, data, width, height, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return null;
    }

    // Nor has a whole shared out along one bar: the parts and what they leave of the total are the whole drawing.
    if (model.kind === ChartKinds.share) {
        state.root.classList.remove(ClientNames.scrubbable);
        drawShare(drawing, state, data, width, height, total, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return null;
    }

    // Spokes round a centre rather than two axes along a box: the rings stand for the y axis, and nothing zooms or shares a tooltip.
    if (radar !== null) {
        state.root.classList.remove(ClientNames.scrubbable);
        drawRadar(drawing, radar, state, data, visible, y, width, height, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return null;
    }

    // A chart with nothing around it has no ticks to write and no gutters to leave: the plot is the box, less a hair of air.
    if (model.bare) {
        const bare = { left: 2, top: 2, width: width - 4, height: height - 4 };

        state.root.classList.remove(ClientNames.scrubbable);
        drawSeries(drawing, state, visible, bare, x, y, data.categories, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return { plot: bare, x, whole: { from: whole.min, to: whole.max }, newest, columns: [], canvas, rule: null };
    }

    // Measured before the canvas is cleared: a detached text has no length, and the plot's left edge is the widest label's own width.
    const measure = measurer(canvas);
    const hasRows = state.rows.length > 0;
    const xLabels = labelsOf(model.x, formats.x, x, data.categories, numbers, dates, formatting, measure.width, hasRows);
    const yLabels = labelsOf(model.y, formats.y, y, data.categories, numbers, dates, formatting, measure.width, hasRows);
    // The labels beside the plot are what its left edge has to make room for: the values, or the bands where the chart lies on
    // its side.
    const beside = isHorizontal(model) ? xLabels : yLabels;
    const widest = beside.reduce((longest, label) => Math.max(longest, label.width), 0);

    measure.release();

    const plot = resolvePlot(model, width, height, widest);

    drawGrid(drawing, model, plot, x, y, xLabels, yLabels);
    drawAxes(drawing, model, plot, x, y, xLabels, yLabels, width, height);
    drawSeries(drawing, state, visible, plot, x, y, data.categories, formats, numbers, dates, formatting, colors, { min: data.sizeMin, max: data.sizeMax });

    if (state.rows.length === 0)
        drawEmpty(drawing, plot, formatting);

    const columns = model.sharedTooltip
        ? buildColumns(model, visible, plot, x, data.categories, formats, numbers, dates, formatting)
        : [];

    const rule = columns.length > 0 ? drawRule(drawing, plot, isHorizontal(model)) : null;

    state.root.classList.toggle(ClientNames.scrubbable, rule !== null);
    canvas.replaceChildren(...drawing.childNodes);

    return { plot, x, whole: { from: whole.min, to: whole.max }, newest, columns, canvas, rule };
}

/**
 * A pie's and a share bar's legend: an entry per part rather than per series, named by the row's x as the x axis writes it, coloured
 * by its place. Where the legend is a table, each writes its value and its share of what the drawn parts share out; one put aside has
 * no share of it.
 */
function partEntries(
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
function restEntry(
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
function readTotal(root: Element): number | null {
    const total = Number.parseFloat(root.getAttribute(ChartAttributes.total) ?? "");

    return Number.isFinite(total) ? total : null;
}

/** What the canvas is announced as, as the server wrote it: the entries the legend names, or the chart's own word where there are none. */
function labelCanvas(canvas: SVGSVGElement, entries: readonly LegendEntry[], formatting: ChartFormatting): void {
    const label = entries.length > 0 ? wordList(entries.map(entry => entry.caption), formatting.strings) : formatting.strings.text(ChartWords.chart);

    if (canvas.getAttribute("aria-label") !== label)
        canvas.setAttribute("aria-label", label);
}

/** Captions as one list, each joined on by the package's word (`ui.chart.list`), so a language writes its own separator. */
export function wordList(captions: readonly string[], strings: ClientStrings): string {
    let list = captions.length > 0 ? captions[0] : "";

    for (let i = 1; i < captions.length; i++)
        list = strings.format(ChartWords.list, { list, next: captions[i] });

    return list;
}

/** The turn shared out between the first series' points; a sector the legend hid takes no angle, and colours stay where they were. */
function drawPie(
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

/**
 * A share bar: the first series' kept points one after another along the bar, on whole pixels, and what they leave of the total as
 * its empty track. A part the legend hid takes none of it, and colours stay where they were; one followed by another piece of the bar
 * stops a pixel short of it, so neighbours read apart on the ground, as a sector's edge parts them.
 */
function drawShare(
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
        const line = append(group, "line", ChartClasses.sectorEdge);

        line.setAttribute("x1", coord(from.x));
        line.setAttribute("y1", coord(from.y));
        line.setAttribute("x2", coord(to.x));
        line.setAttribute("y2", coord(to.y));
    }
}

/** A radar's spokes, their names, and the room the names leave beside the rim: across each side, and down. */
type RadarFrame = {
    readonly spokes: readonly number[];
    readonly names: readonly string[];
    readonly across: number;
    readonly down: number;
};

/** The radar's spokes and their names, measured on the live canvas before it is cleared: a detached text has no length. */
function readRadarFrame(
    canvas: SVGSVGElement,
    model: ChartModel,
    data: ChartData,
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting
): RadarFrame {
    const spokes = radarSpokes(data.series.map(entry => entry.drawn));
    const names = spokes.map(spoke => formatValue(model.x, formats.x, spoke, data.categories, numbers, dates, formatting));
    const measure = measurer(canvas);
    const widest = names.reduce((longest, name) => Math.max(longest, measure.width(name)), 0);

    measure.release();

    return { spokes, names, across: widest + LabelGap + PlotInset, down: LabelHeight + LabelGap + PlotInset };
}

/** The radar: spokes, rings and each kept series' filled outline; a hidden series keeps its spokes, so the shape the rest make doesn't turn. */
function drawRadar(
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

/** One series' band, in the layer of bands under every series: keyed and coloured as its series is, so it is read as one with it. */
function drawBand(bands: SVGElement, key: string, color: string, outline: string): void {
    const fill = append(bands, "path", ChartClasses.fill);

    fill.setAttribute(ChartAttributes.series, key);
    fill.style.setProperty(ChartVariables.seriesColor, color);
    fill.setAttribute("d", outline);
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

/** The marks of one axis, each already written in the page's culture and measured in its type. */
function labelsOf(
    axis: ChartAxis,
    format: string | null,
    scale: Scale,
    categories: readonly string[],
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    width: (text: string) => number,
    hasRows: boolean
): ChartTickLabel[] {
    // With no rows, an axis the author left open has no range worth marking — a clock would print a moment nobody asked about.
    if (!hasRows && axis.min === null && axis.max === null)
        return [];

    return ticks(axis.kind, scale, axis.ticks).map(value => {
        const text = formatValue(axis, format, value, categories, numbers, dates, formatting);

        return { value, text, width: width(text) };
    });
}

/** A value as its axis writes it: a name, a moment under its pattern, or a number under its format. */
function formatValue(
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

/** How wide a label is in this chart's own type; one hidden text does the measuring for all of them. */
function measurer(canvas: SVGSVGElement): { width: (text: string) => number; release: () => void } {
    const element = document.createElementNS(SvgNamespace, "text");
    const widths = new Map<string, number>();

    element.setAttribute("class", ChartClasses.label);
    element.setAttribute("visibility", "hidden");
    canvas.appendChild(element);

    return {
        width: text => {
            const cached = widths.get(text);

            if (cached !== undefined)
                return cached;

            element.textContent = text;

            const measured = element.getComputedTextLength();

            widths.set(text, measured);

            return measured;
        },
        release: () => element.remove()
    };
}

/** The plot's box: the widest label's own width on the left, a line of labels under the bottom, and a line for each caption. */
function resolvePlot(model: ChartModel, width: number, height: number, widest: number): Plot {
    const left = widest + LabelGap * 2 + (leftAxis(model).caption === null ? 0 : CaptionHeight);
    const bottom = TickHeight + (bottomAxis(model).caption === null ? 0 : CaptionHeight);

    return {
        left,
        top: PlotInset,
        width: Math.max(1, width - left - PlotInset),
        height: Math.max(1, height - bottom - PlotInset)
    };
}

/** The axis written down the left of the plot: the values, or the bands where the chart lies on its side. */
function leftAxis(model: ChartModel): ChartAxis {
    return isHorizontal(model) ? model.x : model.y;
}

/** The axis written under the plot: the bands, or the values where the chart lies on its side. */
function bottomAxis(model: ChartModel): ChartAxis {
    return isHorizontal(model) ? model.y : model.x;
}

/** Where a place on the band axis lands, across the plot or down it when bars lie on their side. */
function bandCoord(model: ChartModel, plot: Plot, band: Scale, value: number): number {
    return isHorizontal(model) ? plotDown(plot, band, value) : plotX(plot, band, value);
}

/** Where a value lands: up the plot, or across it where the chart lies on its side. */
function valueCoord(model: ChartModel, plot: Plot, value: Scale, reading: number): number {
    return isHorizontal(model) ? plotX(plot, value, reading) : plotY(plot, value, reading);
}

function drawGrid(
    canvas: SVGSVGElement,
    model: ChartModel,
    plot: Plot,
    x: Scale,
    y: Scale,
    xLabels: readonly ChartTickLabel[],
    yLabels: readonly ChartTickLabel[]
): void {
    if (!model.x.grid && !model.y.grid)
        return;

    const group = append(canvas, "g", ChartClasses.grid);

    if (model.y.grid) {
        for (const label of yLabels)
            gridLine(group, plot, valueCoord(model, plot, y, label.value), isHorizontal(model));
    }

    if (!model.x.grid)
        return;

    for (const label of xLabels)
        gridLine(group, plot, bandCoord(model, plot, x, label.value), !isHorizontal(model));
}

/** One line across the plot at a mark: down the box for a mark on the axis under it, across for one beside it. */
function gridLine(group: SVGElement, plot: Plot, at: number, down: boolean): void {
    if (down)
        line(group, ChartClasses.gridLine, at, plot.top, at, plotBottom(plot));
    else
        line(group, ChartClasses.gridLine, plot.left, at, plotRight(plot), at);
}

function drawAxes(
    canvas: SVGSVGElement,
    model: ChartModel,
    plot: Plot,
    x: Scale,
    y: Scale,
    xLabels: readonly ChartTickLabel[],
    yLabels: readonly ChartTickLabel[],
    width: number,
    height: number
): void {
    const group = append(canvas, "g", ChartClasses.axes);

    line(group, ChartClasses.axisLine, plot.left, plotBottom(plot), plotRight(plot), plotBottom(plot));
    line(group, ChartClasses.axisLine, plot.left, plot.top, plot.left, plotBottom(plot));

    const under = isHorizontal(model) ? yLabels : xLabels;
    const beside = isHorizontal(model) ? xLabels : yLabels;
    // A label that would run into the one before it is dropped: the marks stay where they are, and only some of them are named.
    let occupied = Number.NEGATIVE_INFINITY;

    for (const label of under) {
        const half = label.width / 2;
        const along = isHorizontal(model) ? valueCoord(model, plot, y, label.value) : bandCoord(model, plot, x, label.value);
        // A label at either end is kept inside the frame rather than hanging off it; its mark stays where it is.
        const at = Math.min(Math.max(along, half), width - half);

        if (at - half < occupied)
            continue;

        occupied = at + half + LabelGap;
        text(group, ChartClasses.label, label.text, at, plotBottom(plot) + 16, "middle");
    }

    // The labels beside the plot run upward, so one is dropped when it would sit on the one drawn before it, whichever way that is.
    let last = Number.NaN;

    for (const label of beside) {
        const at = isHorizontal(model) ? bandCoord(model, plot, x, label.value) : valueCoord(model, plot, y, label.value);

        if (Number.isFinite(last) && Math.abs(at - last) < LabelHeight)
            continue;

        last = at;
        text(group, ChartClasses.label, label.text, plot.left - LabelGap, at + 4, "end");
    }

    const bottomCaption = bottomAxis(model).caption;
    const leftCaption = leftAxis(model).caption;

    if (bottomCaption !== null)
        text(group, ChartClasses.caption, bottomCaption, plot.left + plot.width / 2, height - 2, "middle");

    if (leftCaption !== null) {
        // Reading up the axis, which is how the caption beside a plot is read; the rotation is about the point it is placed at.
        const middle = plot.top + plot.height / 2;
        const caption = text(group, ChartClasses.caption, leftCaption, 10, middle, "middle");

        caption.setAttribute("transform", `rotate(-90 10 ${coord(middle)})`);
    }
}

/**
 * The frame the plot is cut at, so a line out of a narrowed window isn't drawn over the axes. The id is this chart's alone: its
 * component id is shared by every copy down a list, and `url(#id)` takes the first element of that id in the document.
 */
export function clipPlot(canvas: SVGSVGElement, group: SVGElement, state: ChartState, plot: Plot, formatting: ChartFormatting): void {
    const clip = append(canvas, "clipPath", "");

    if (state.clip === null)
        state.clip = formatting.ensureId(clip, DrawnClipPrefix);
    else
        clip.setAttribute("id", state.clip);

    const shape = append(clip, "rect", "");

    shape.setAttribute("x", coord(plot.left));
    shape.setAttribute("y", coord(plot.top));
    shape.setAttribute("width", coord(plot.width));
    shape.setAttribute("height", coord(plot.height));

    group.setAttribute("clip-path", `url(#${state.clip})`);
}

/**
 * The series the viewer kept, bands in one layer under them all; stacks and bars count only these, so a hidden series leaves
 * no step and no gap.
 */
function drawSeries(
    canvas: SVGSVGElement,
    state: ChartState,
    series: readonly ChartSeriesData[],
    plot: Plot,
    x: Scale,
    y: Scale,
    categories: readonly string[],
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    colors: number,
    sizes: { readonly min: number; readonly max: number } = { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY }
): void {
    const group = append(canvas, "g", ChartClasses.plot);
    const model = state.model;

    const clipped = state.view !== null;

    if (clipped)
        clipPlot(canvas, group, state, plot, formatting);

    // Every band under every series' line and marks: a later series' band laid over an earlier one would take its points from the
    // pointer.
    const bands = model.kind === ChartKinds.area ? append(group, "g", ChartClasses.bands) : null;

    // Bars share the band one x owns; a line and an area own the whole width and need none of this.
    const band = model.kind === ChartKinds.bar
        ? bandWidth(isHorizontal(model) ? plot.height : plot.width, barSlots(series.map(entry => entry.drawn), x))
        : 0;

    for (let index = 0; index < series.length; index++) {
        const entry = series[index];
        const stepped = entry.series.stepped ?? model.stepped;
        const smooth = entry.series.smooth ?? model.smooth;
        const markers = entry.series.markers ?? model.markers;
        const shape = append(group, "g", ChartClasses.series);
        const color = colorOf(entry, colors, formatting.colors);

        shape.setAttribute(ChartAttributes.series, entry.series.key);
        shape.style.setProperty(ChartVariables.seriesColor, color);

        if (model.kind === ChartKinds.bar) {
            drawBars(shape, entry, index, series.length, plot, x, y, band, categories, formats, numbers, dates, formatting, model, clipped);
            continue;
        }

        // A cloud of points: no line at all, and a third value may size each of them.
        if (model.kind === ChartKinds.scatter) {
            for (let i = 0; i < entry.drawn.length; i++)
                drawMarker(shape, entry, i, plot, x, y, bubbleRadius(entry.drawn[i].size, sizes.min, sizes.max), true, categories, formats, numbers, dates, formatting, model, clipped);

            continue;
        }

        if (bands !== null)
            drawBand(bands, entry.series.key, color, areaPath(entry.drawn, x, y, plot, stepped, smooth, clipped));

        segmentGroup(shape, ChartClasses.line, lineSegments(entry.drawn, x, y, plot, stepped, smooth));

        // The same line unpainted and wide, for a pointer a thin stroke cannot hold; never painted, it stays one path.
        const reach = append(shape, "path", ChartClasses.lineHit);

        reach.setAttribute("d", linePath(entry.drawn, x, y, plot, stepped, smooth, clipped));

        // A chart drawing no marks keeps one unpainted for a tooltip or a point click to anchor on; the stylesheet shows it under the pointer.
        if (!markers && !model.tooltip && !model.pressable)
            continue;

        for (let i = 0; i < entry.drawn.length; i++)
            drawMarker(shape, entry, i, plot, x, y, markers ? PlainRadius - 1 : PlainRadius + 1, markers, categories, formats, numbers, dates, formatting, model, clipped);
    }
}

/**
 * One point: the mark the chart draws — unpainted where the chart draws none — and, over it, the circle the pointer actually
 * answers.
 */
function drawMarker(
    shape: SVGElement,
    entry: ChartSeriesData,
    index: number,
    plot: Plot,
    x: Scale,
    y: Scale,
    radius: number,
    painted: boolean,
    categories: readonly string[],
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    model: ChartModel,
    clipped = false
): void {
    const point = entry.drawn[index];

    if (point.y === null)
        return;

    const px = plotX(plot, x, point.x);
    const py = plotY(plot, y, point.y);

    if (clipped) {
        const reach = pointReach(radius);

        if (px + reach < plot.left || px - reach > plot.left + plot.width || py + reach < plot.top || py - reach > plot.top + plot.height)
            return;
    }

    const tooltip = !model.tooltip || model.sharedTooltip
        ? null
        : tooltipText(model, entry, point.x, rawValue(entry, index), categories, formats, numbers, dates, formatting);

    drawPointMark(shape, point.key, px, py, radius, painted, tooltip, formatting.names);
}

/** A point's two circles where it stands: the mark, and the fixed-size one the pointer answers, carrying the tooltip. */
function drawPointMark(shape: SVGElement, key: string, x: number, y: number, radius: number, painted: boolean, tooltip: string | null, names: DomNames): void {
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

/** A bar per point, from what it stands on — its place in a stack, or zero — to the value, in its own place across the band. */
function drawBars(
    shape: SVGElement,
    entry: ChartSeriesData,
    index: number,
    count: number,
    plot: Plot,
    x: Scale,
    y: Scale,
    band: number,
    categories: readonly string[],
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    model: ChartModel,
    clipped = false
): void {
    const sideways = isHorizontal(model);

    for (let i = 0; i < entry.drawn.length; i++) {
        const point = entry.drawn[i];

        if (point.y === null)
            continue;

        const raw = rawValue(entry, i);

        // In a stack, a zero reading sits inside neighbours' edges and has no height of its own to point at; side by side it still draws a hair.
        if (model.stacked && raw === 0)
            continue;

        const bar = barOf(bandCoord(model, plot, x, point.x), band, index, count, model.stacked);

        if (clipped && (sideways ? bar.start + bar.thickness < plot.top || bar.start > plot.top + plot.height : bar.start + bar.thickness < plot.left || bar.start > plot.left + plot.width))
            continue;
        const reading = valueCoord(model, plot, y, point.y);
        const stands = valueCoord(model, plot, y, within(y, point.base ?? 0));
        const near = Math.min(reading, stands);
        // A value of zero still draws a hair, so the bar is there to point at.
        const length = Math.max(1, Math.abs(reading - stands));
        const rectangle = append(shape, "rect", ChartClasses.bar);

        rectangle.setAttribute("x", coord(sideways ? near : bar.start));
        rectangle.setAttribute("y", coord(sideways ? bar.start : near));
        rectangle.setAttribute("width", coord(sideways ? length : bar.thickness));
        rectangle.setAttribute("height", coord(sideways ? bar.thickness : length));
        rectangle.setAttribute(ChartAttributes.point, point.key);

        if (!model.tooltip || model.sharedTooltip)
            continue;

        rectangle.setAttribute(
            formatting.names.tooltip,
            tooltipText(model, entry, point.x, raw, categories, formats, numbers, dates, formatting)
        );
    }
}

/** The value the series itself holds there, which is what a tooltip says even where the drawing stacks. */
function rawValue(entry: ChartSeriesData, index: number): number {
    return (index < entry.points.length ? entry.points[index].y : null) ?? 0;
}

/** What a point says on hover: its series, its x and its value, each written as its own axis writes it. */
function tooltipText(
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
function drawEmpty(canvas: SVGSVGElement, plot: Plot, formatting: ChartFormatting): void {
    const word = formatting.strings.text(ChartWords.empty);

    if (word.length === 0)
        return;

    text(canvas, ChartClasses.empty, word, plot.left + plot.width / 2, plot.top + plot.height / 2, "middle");
}

/** Every x the drawn series hold inside the window; a column's words are written when the pointer first reaches it, not on every draw. */
function buildColumns(
    model: ChartModel,
    series: readonly ChartSeriesData[],
    plot: Plot,
    x: Scale,
    categories: readonly string[],
    formats: ChartFormats,
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting
): ChartColumn[] {
    // What each series holds at every x in view, the first value a series has there as the tooltip has always read it.
    const omitZero = model.kind === ChartKinds.bar && model.stacked;
    const byPlace = new Map<number, (number | null)[]>();

    for (let index = 0; index < series.length; index++) {
        for (const point of series[index].points) {
            if (point.y === null || point.x < x.min || point.x > x.max)
                continue;

            let values = byPlace.get(point.x);

            if (values === undefined) {
                values = new Array<number | null>(series.length).fill(null);
                byPlace.set(point.x, values);
            }

            values[index] ??= point.y;
        }
    }

    const places = [...byPlace.keys()]
        .filter(place => !omitZero || (byPlace.get(place)?.some(value => value !== null && value !== 0) ?? false))
        .sort((left, right) => left - right);

    return places.map(place => {
        const values = byPlace.get(place) ?? [];
        let text: string | null = null;

        return {
            at: bandCoord(model, plot, x, place),
            get text(): string {
                if (text !== null)
                    return text;

                const lines = [formatting.escape(formatValue(model.x, formats.x, place, categories, numbers, dates, formatting))];

                for (let index = 0; index < series.length; index++) {
                    const value = values[index];

                    if (value === null || value === undefined || (omitZero && value === 0))
                        continue;

                    const reading = formatValue(model.y, formats.y, value, [], numbers, dates, formatting);

                    lines.push(readingWords(series[index].series.caption, reading, formatting));
                }

                text = lines.join("\n");

                return text;
            }
        };
    });
}

/** One series' line of a shared tooltip, its caption and its value as written. */
export function readingWords(caption: string, value: string, formatting: Pick<ChartFormatting, "strings">): string {
    return formatting.strings.format(ChartWords.reading, { series: caption, value }, true);
}

/** The line a shared tooltip is read against, which the engine moves and shows. */
function drawRule(canvas: SVGSVGElement, plot: Plot, horizontal: boolean): SVGElement {
    const rule = append(canvas, "rect", ClientNames.rule);

    rule.setAttribute("x", horizontal ? coord(plot.left) : "0");
    rule.setAttribute("y", horizontal ? "0" : coord(plot.top));
    rule.setAttribute("width", horizontal ? coord(plot.width) : "1");
    rule.setAttribute("height", horizontal ? "1" : coord(plot.height));

    return rule;
}

/** The colour of a series: the one the author gave, or its place in the theme's categorical run, cycled by the run's length. */
function colorOf(series: ChartSeriesData, colors: number, palette: SeriesColors): string {
    if (series.series.color !== null && series.series.color.length > 0)
        return series.series.color;

    return palette.color(series.index, colors);
}

function append(parent: Element, tag: string, className: string): SVGElement {
    const element = document.createElementNS(SvgNamespace, tag);

    element.setAttribute("class", className);
    parent.appendChild(element);

    return element;
}

/** A line as `<line>` pieces under one group, since Chrome antialiases a path as a staircase (`lineSegments`). */
function segmentGroup(parent: Element, className: string, segments: readonly Segment[]): void {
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

function line(parent: Element, className: string, x1: number, y1: number, x2: number, y2: number): void {
    const element = append(parent, "line", className);

    element.setAttribute("x1", coord(x1));
    element.setAttribute("y1", coord(y1));
    element.setAttribute("x2", coord(x2));
    element.setAttribute("y2", coord(y2));
}

function text(parent: Element, className: string, value: string, x: number, y: number, anchor: string): SVGElement {
    const element = append(parent, "text", className);

    element.setAttribute("x", coord(x));
    element.setAttribute("y", coord(y));
    element.setAttribute("text-anchor", anchor);
    element.textContent = value;

    return element;
}
