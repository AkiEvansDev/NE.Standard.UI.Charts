// Drawing a chart at the size it really got: text doesn't scale with a viewBox, so once the browser knows the box, the canvas
// is rebuilt here — grid, axes, and each series' path and marks.

import { bandWidth, barOf, barSlots } from "./chart-bars.ts";
import { PlainRadius, bubbleRadius, pointReach } from "./chart-bubbles.ts";
import {
    LabelGap,
    LabelHeight,
    PlotInset,
    SvgNamespace,
    append,
    colorOf,
    drawBand,
    drawEmpty,
    drawPie,
    drawPointMark,
    drawRadar,
    drawShare,
    ensureLabelWidths,
    formatValue,
    line,
    partEntries,
    pointWords,
    readLabelFont,
    readRadarFrame,
    readTotal,
    restEntry,
    segmentGroup,
    text,
    tooltipText
} from "./chart-draw-radial.ts";
import type { ChartFormats, ChartFormatting, ChartLabelFont, ChartState } from "./chart-draw-radial.ts";
import { readSideLegendUnder, readTurnAreaFit, syncLegend, writeSideLegendUnder, writeTurnAreaFit } from "./chart-legend.ts";
import type { LegendEntry, LegendRest, TurnAreaFit } from "./chart-legend.ts";
import { categoryNames, isHorizontal } from "./chart-model.ts";
import type { ChartAxis, ChartModel } from "./chart-model.ts";
import { ChartAttributes, ChartClasses, ChartKinds, ChartVariables, ChartWords, ClientNames, DrawnClipPrefix } from "./chart-names.ts";
import { areaPath, coord, linePath, lineSegments } from "./chart-path.ts";
import { buildData } from "./chart-rows.ts";
import type { ChartData, ChartSeriesData } from "./chart-rows.ts";
import { stackSeries } from "./chart-stack.ts";
import { defaultFormat, plotBottom, plotDown, plotRight, plotX, plotY, resolveRange, step, ticks, within } from "./chart-ticks.ts";
import type { Plot, Scale } from "./chart-ticks.ts";
import { clampWindow, followWindow, windowExtent } from "./chart-window.ts";
import type { Span } from "./chart-window.ts";
import type { ClientStrings, NumberCulturePack, TemporalCulturePack } from "ne-standard-ui";

export { pointWords };
export type { ChartFormatting, ChartState };

const TickHeight = 22;
const CaptionHeight = 16;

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

/** Raw tick value and formatted text before width measurement. */
type FormattedTick = {
    readonly value: number;
    readonly text: string;
};

type PreparedChartDraw<TState extends ChartState> = {
    readonly state: TState;
    readonly canvas: SVGSVGElement;
    readonly area: HTMLElement | null;
    readonly model: ChartModel;
    readonly data: ChartData;
    readonly visible: ChartSeriesData[];
    readonly whole: Scale;
    readonly newest: number | null;
    readonly x: Scale;
    readonly y: Scale;
    readonly numbers: NumberCulturePack;
    readonly dates: TemporalCulturePack;
    readonly formats: ChartFormats;
    readonly colors: number;
    readonly total: number | null;
    readonly entries: readonly LegendEntry[];
    xTicks: readonly FormattedTick[];
    yTicks: readonly FormattedTick[];
    sideUnder: boolean | null;
    labelFont: ChartLabelFont | null;
    radar: ReturnType<typeof readRadarFrame> | null;
    turnFit: TurnAreaFit | null;
    width: number;
    height: number;
    widths: ReadonlyMap<string, number> | null;
};

/** Draws the chart over its own canvas; a chart the page has not laid out yet keeps the frame the server drew. */
export function drawChart(state: ChartState, formatting: ChartFormatting): ChartFrame | null {
    let result: ChartFrame | null = null;

    drawChartBatch([state], formatting, (_item, frame) => {
        result = frame;
    });

    return result;
}

/**
 * Draws a batch of dirty charts in two phases — all legend/layout reads across the batch before any SVG DOM replacement — so resizing
 * or updating multiple charts on one page never interleaves forced style/layout passes across siblings.
 */
export function drawChartBatch<TState extends ChartState>(
    states: readonly TState[],
    formatting: ChartFormatting,
    onDrawn: (state: TState, frame: ChartFrame | null) => void,
    onError?: (state: TState, error: unknown) => void
): void {
    const prepared: PreparedChartDraw<TState>[] = [];

    for (const state of states) {
        try {
            const item = prepareChartModel(state, formatting);

            if (item === null)
                onDrawn(state, null);
            else
                prepared.push(item);
        }
        catch (error) {
            if (onError === undefined)
                throw error;

            onError(state, error);
        }
    }

    if (prepared.length === 0)
        return;

    const active: PreparedChartDraw<TState>[] = [];
    const runStep = (items: readonly PreparedChartDraw<TState>[], stepFn: (item: PreparedChartDraw<TState>) => void): PreparedChartDraw<TState>[] => {
        const survived: PreparedChartDraw<TState>[] = [];

        for (const item of items) {
            try {
                stepFn(item);
                survived.push(item);
            }
            catch (error) {
                if (onError === undefined)
                    throw error;

                onError(item.state, error);
            }
        }

        return survived;
    };

    // Phase 1a: read side-legend overflow and computed label fonts across all charts before toggling any classes.
    let surviving = runStep(prepared, item => {
        item.sideUnder = readSideLegendUnder(item.state.root, item.model.legend);
        item.labelFont = measuresAxisOrSpokeLabels(item.model) ? readLabelFont(item.state.root, item.canvas) : null;
    });

    surviving = runStep(surviving, item => {
        writeSideLegendUnder(item.state.root, item.sideUnder);
    });

    // Phase 1b: measure radar spoke widths and read turn-beside area heights before writing any area inline widths.
    surviving = runStep(surviving, item => {
        item.radar = item.model.kind === ChartKinds.radar
            ? readRadarFrame(item.canvas, item.model, item.data, item.formats, item.numbers, item.dates, formatting, item.state, item.labelFont)
            : null;
        item.turnFit = item.area === null || item.sideUnder === null
            ? null
            : readTurnAreaFit(item.state.root, item.area, item.model.legend, item.model.kind === ChartKinds.pie ? 0 : item.radar === null ? null : 2 * (item.radar.across - item.radar.down));
    });

    surviving = runStep(surviving, item => {
        if (item.area !== null && item.turnFit !== null)
            writeTurnAreaFit(item.state.root, item.area, item.turnFit);
    });

    // Phase 1c: read every chart's canvas bounding box and resolve cached/offscreen tick label widths in one clean layout state.
    surviving = runStep(surviving, item => {
        const box = item.canvas.getBoundingClientRect();
        const width = Math.round(box.width);
        const height = Math.round(box.height);

        item.width = width;
        item.height = height;
        item.state.width = width;
        item.state.height = height;

        if (width >= 2 && height >= 2 && measuresCartesianTicks(item.model)) {
            const hasRows = item.state.rows.length > 0;
            const xTicks = formatTicks(item.model.x, item.formats.x, item.x, item.data.categories, item.numbers, item.dates, formatting, hasRows);
            const yTicks = formatTicks(item.model.y, item.formats.y, item.y, item.data.categories, item.numbers, item.dates, formatting, hasRows);
            const allTexts = new Array<string>(xTicks.length + yTicks.length);

            for (let i = 0; i < xTicks.length; i++)
                allTexts[i] = xTicks[i].text;

            for (let i = 0; i < yTicks.length; i++)
                allTexts[xTicks.length + i] = yTicks[i].text;

            item.xTicks = xTicks;
            item.yTicks = yTicks;
            item.widths = ensureLabelWidths(item.canvas, item.state, item.labelFont, allTexts);
        }

        active.push(item);
    });

    // Phase 2: build off-DOM SVG trees and commit all DOM writes without touching layout getters again.
    for (const item of active) {
        try {
            const frame = commitChartDraw(item, formatting);

            onDrawn(item.state, frame);
        }
        catch (error) {
            if (onError === undefined)
                throw error;

            onError(item.state, error);
        }
    }
}

function measuresCartesianTicks(model: ChartModel): boolean {
    return !model.bare && model.kind !== ChartKinds.pie && model.kind !== ChartKinds.share && model.kind !== ChartKinds.radar;
}

function measuresAxisOrSpokeLabels(model: ChartModel): boolean {
    return model.kind === ChartKinds.radar || measuresCartesianTicks(model);
}

function prepareChartModel<TState extends ChartState>(state: TState, formatting: ChartFormatting): PreparedChartDraw<TState> | null {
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
        categories: categoryNames(model.x, built.categories, label => formatting.strings.resolveText(label))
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
    const rest: LegendRest | null = model.kind === ChartKinds.share ? restEntry(model, data, state.hidden, total, formats, numbers, dates, formatting) : null;

    // The legend first: its entries move the plot's box, and a box measured before them would stretch the old frame into the new.
    if (model.legend !== "None")
        syncLegend(state.root, entries, rest, state.hidden, formatting.names, formatting.focusReturn, model.legendValues, model.legendColumns ?? null);

    return {
        state,
        canvas,
        area: canvas.parentElement,
        model,
        data,
        visible,
        whole,
        newest,
        x,
        y,
        numbers,
        dates,
        formats,
        colors,
        total,
        entries,
        xTicks: [],
        yTicks: [],
        sideUnder: null,
        labelFont: null,
        radar: null,
        turnFit: null,
        width: 0,
        height: 0,
        widths: null
    };
}

function commitChartDraw<TState extends ChartState>(item: PreparedChartDraw<TState>, formatting: ChartFormatting): ChartFrame | null {
    const { state, canvas, model, data, visible, whole, newest, x, y, numbers, dates, formats, colors, total, entries, radar, width, height } = item;

    labelCanvas(canvas, entries, formatting);

    if (width < 2 || height < 2)
        return null;

    const viewBox = `0 0 ${coord(width)} ${coord(height)}`;

    if (canvas.getAttribute("viewBox") !== viewBox)
        canvas.setAttribute("viewBox", viewBox);

    // Drawn off the page and put in place in one step, or every appended element would be a mutation for every observer.
    const drawing = document.createElementNS(SvgNamespace, "svg");

    // A turn shared out has no axes to lay out, and no labels to measure: the sectors are the whole drawing.
    if (model.kind === ChartKinds.pie) {
        setScrubbable(state.root, false);
        drawPie(drawing, state, data, width, height, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return null;
    }

    // Nor has a whole shared out along one bar: the parts and what they leave of the total are the whole drawing.
    if (model.kind === ChartKinds.share) {
        setScrubbable(state.root, false);
        drawShare(drawing, state, data, width, height, total, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return null;
    }

    // Spokes round a centre rather than two axes along a box: the rings stand for the y axis, and nothing zooms or shares a tooltip.
    if (radar !== null) {
        setScrubbable(state.root, false);
        drawRadar(drawing, radar, state, data, visible, y, width, height, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return null;
    }

    // A chart with nothing around it has no ticks to write and no gutters to leave: the plot is the box, less a hair of air.
    if (model.bare) {
        const bare = { left: 2, top: 2, width: width - 4, height: height - 4 };

        setScrubbable(state.root, false);
        drawSeries(drawing, state, visible, bare, x, y, data.categories, formats, numbers, dates, formatting, colors);
        canvas.replaceChildren(...drawing.childNodes);

        return { plot: bare, x, whole: { from: whole.min, to: whole.max }, newest, columns: [], canvas, rule: null };
    }

    const widths = item.widths;
    const xLabels = measuredLabels(item.xTicks, widths);
    const yLabels = measuredLabels(item.yTicks, widths);
    // The labels beside the plot are what its left edge has to make room for: the values, or the bands where the chart lies on
    // its side.
    const beside = isHorizontal(model) ? xLabels : yLabels;
    const widest = beside.reduce((longest, label) => Math.max(longest, label.width), 0);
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

    setScrubbable(state.root, rule !== null);
    canvas.replaceChildren(...drawing.childNodes);

    return { plot, x, whole: { from: whole.min, to: whole.max }, newest, columns, canvas, rule };
}

function setScrubbable(root: HTMLElement, scrubbable: boolean): void {
    if (root.classList.contains(ClientNames.scrubbable) !== scrubbable)
        root.classList.toggle(ClientNames.scrubbable, scrubbable);
}

/** What the canvas is announced as, as the server wrote it: the entries the legend names, or the chart's own word where there are none. */
function labelCanvas(canvas: SVGSVGElement, entries: readonly LegendEntry[], formatting: ChartFormatting): void {
    if (canvas.closest(`[${ChartAttributes.named}]`) !== null && (canvas.getAttribute("aria-label") ?? "").trim().length > 0)
        return;

    const label = entries.length > 0 ? wordList(entries.map(entry => entry.caption), formatting.strings) : formatting.strings.text(ChartWords.chart);

    if (canvas.getAttribute("aria-label") !== label)
        canvas.setAttribute("aria-label", label);
}

/** Restores the chart canvas's series or fallback `aria-label` when an authored `AccessibleName` is cleared or initially blank. */
export function syncCanvasFallbackLabel(state: ChartState, canvas: SVGSVGElement, formatting: ChartFormatting): void {
    const model = state.model;
    const built = buildData(state.rows, model, formatting.temporal.parse, formatting.numbers.parseInvariant);
    const data: ChartData = {
        ...built,
        series: model.translateSeriesNames
            ? built.series.map((entry, index) => (index < model.series.length ? entry : { ...entry, series: { ...entry.series, caption: formatting.strings.resolveText(entry.series.key) } }))
            : built.series,
        categories: categoryNames(model.x, built.categories, label => formatting.strings.resolveText(label))
    };
    const visible = data.series.filter(series => !state.hidden.has(series.series.key));

    if (model.stacked)
        stackSeries(visible);

    const whole = resolveRange(model.x, data.xMin, data.xMax, data.categories.length);
    const window = state.view === null ? null : clampWindow(state.view, whole.min, whole.max);
    const extent = windowExtent(visible.map(series => series.drawn), window);
    const x = window === null ? whole : { ...whole, min: window.from, max: window.to };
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
    const entries = parts
        ? partEntries(model, data, state.hidden, total, formats, numbers, dates, formatting, colors)
        : listed.map(entry => ({ key: entry.series.key, caption: entry.series.caption, color: colorOf(entry, colors, formatting.colors) }));

    labelCanvas(canvas, entries, formatting);
}

/** Captions as one list, each joined on by the package's word (`ui.chart.list`), so a language writes its own separator. */
export function wordList(captions: readonly string[], strings: ClientStrings): string {
    let list = captions.length > 0 ? captions[0] : "";

    for (let i = 1; i < captions.length; i++)
        list = strings.format(ChartWords.list, { list, next: captions[i] });

    return list;
}

/** Formats the marks of one axis in the page's culture ahead of batched width measurement. */
function formatTicks(
    axis: ChartAxis,
    format: string | null,
    scale: Scale,
    categories: readonly string[],
    numbers: NumberCulturePack,
    dates: TemporalCulturePack,
    formatting: ChartFormatting,
    hasRows: boolean
): FormattedTick[] {
    // With no rows, an axis the author left open has no range worth marking — a clock would print a moment nobody asked about.
    if (!hasRows && axis.min === null && axis.max === null)
        return [];

    return ticks(axis.kind, scale, axis.ticks).map(value => ({
        value,
        text: formatValue(axis, format, value, categories, numbers, dates, formatting)
    }));
}

function measuredLabels(formatted: readonly FormattedTick[], widths: ReadonlyMap<string, number> | null): ChartTickLabel[] {
    return formatted.map(tick => ({
        value: tick.value,
        text: tick.text,
        width: widths?.get(tick.text) ?? 0
    }));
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

/** Where a place on the band axis lands, across the plot or down it when bars lie on their side. */
function bandCoord(model: ChartModel, plot: Plot, band: Scale, value: number): number {
    return isHorizontal(model) ? plotDown(plot, band, value) : plotX(plot, band, value);
}

/** Where a value lands: up the plot, or across it where the chart lies on its side. */
function valueCoord(model: ChartModel, plot: Plot, value: Scale, reading: number): number {
    return isHorizontal(model) ? plotX(plot, value, reading) : plotY(plot, value, reading);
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

/** The value the series itself holds there, which is what a tooltip says even where the drawing stacks. */
function rawValue(entry: ChartSeriesData, index: number): number {
    return (index < entry.points.length ? entry.points[index].y : null) ?? 0;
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
        let cached: string | null = null;

        return {
            at: bandCoord(model, plot, x, place),
            get text(): string {
                if (cached !== null)
                    return cached;

                const lines = [formatting.escape(formatValue(model.x, formats.x, place, categories, numbers, dates, formatting))];

                for (let index = 0; index < series.length; index++) {
                    const value = values[index];

                    if (value === null || value === undefined || (omitZero && value === 0))
                        continue;

                    const reading = formatValue(model.y, formats.y, value, [], numbers, dates, formatting);

                    lines.push(readingWords(series[index].series.caption, reading, formatting));
                }

                cached = lines.join("\n");

                return cached;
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
