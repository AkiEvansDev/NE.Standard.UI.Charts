// The legend kept in step with the data by key, so what the pointer and the keyboard hold on an entry outlives a redraw.

import type { DomNames, Popups } from "ne-standard-ui";
import type { ChartModel } from "./chart-model.ts";
import { ChartAttributes, ChartClasses, ChartVariables, ClientNames } from "./chart-names.ts";

/** The least a plot keeps beside a start or end legend: with less, the legend stands under it as a bottom one does (a phone's width). */
const SidePlotFloor = 256;

/**
 * One entry of the legend: the key it hides and shows by, what it says, the colour its mark takes, and where the legend is a table
 * its value and its share of the whole, each written.
 */
export type LegendEntry = {
    readonly key: string;
    readonly caption: string;
    readonly color: string;
    readonly value?: string;
    readonly share?: string;
};

/** A share bar's rest of its total: what it is called, and where the legend is a table its value and its share. */
export type LegendRest = {
    readonly caption: string;
    readonly value?: string;
    readonly share?: string;
};

/**
 * The chart's legend in step with `entries`, by key, and a share bar's `rest` after them. An entry that stays keeps its button,
 * written again in place, so a press, a hover or the keyboard on it is never lost to a redraw; one the viewer put aside stays aside.
 * The keyboard on an entry that went moves to the entry now standing in its place, and where the whole legend went to the chart by
 * the framework's return — never to the page's body.
 */
export function syncLegend(
    root: HTMLElement,
    entries: readonly LegendEntry[],
    rest: LegendRest | null,
    hidden: ReadonlySet<string>,
    names: DomNames,
    focusReturn: Popups["focusReturn"],
    values = false,
    columns: number | null = null
): void {
    let legend = legendOf(root);
    const buttons = legend === null ? [] : [...legend.children].filter(child => !child.classList.contains(ChartClasses.legendRest));
    const held = buttons.find(button => button === document.activeElement) ?? null;

    if (entries.length === 0 && rest === null) {
        legend?.remove();

        if (held !== null)
            focusReturn(root)?.focus({ preventScroll: true });

        return;
    }

    if (legend === null) {
        legend = document.createElement("div");
        legend.className = ChartClasses.legend;
        legend.setAttribute(names.eventBoundary, "");
        root.append(legend);
    }

    const hasColumns = columns !== null && columns > 0;

    if (legend.classList.contains(ChartClasses.legendValues) !== values)
        legend.classList.toggle(ChartClasses.legendValues, values);

    if (legend.classList.contains(ChartClasses.legendColumns) !== hasColumns)
        legend.classList.toggle(ChartClasses.legendColumns, hasColumns);

    if (legend instanceof HTMLElement) {
        const count = hasColumns ? String(columns) : "";

        if (legend.style.getPropertyValue(ChartVariables.legendColumns) !== count)
            legend.style.setProperty(ChartVariables.legendColumns, count);
    }

    const kept = keepButtons(buttons, entries);
    let next = legend.firstElementChild;

    for (const entry of entries) {
        const button = kept.get(entry.key);
        const off = hidden.has(entry.key);

        // A key the entries name twice gets a button of its own the second time.
        kept.delete(entry.key);

        if (button === undefined) {
            legend.insertBefore(legendButton(entry, off, names), next);
            continue;
        }

        writeLegendButton(button, entry, off);

        if (button === next)
            next = button.nextElementSibling;
        else
            legend.insertBefore(button, next);
    }

    syncRest(legend, rest);

    if (held === null || held === document.activeElement)
        return;

    // The entry held went — or a reorder moved it, which drops the focus as a removal does.
    const target = held.isConnected ? held : legend.children[Math.min(buttons.indexOf(held), legend.children.length - 1)];

    if (target instanceof HTMLElement)
        target.focus({ preventScroll: true });
}

/** The chart's own legend, never one of a chart drawn inside it. */
function legendOf(root: HTMLElement): Element | null {
    for (const child of root.children) {
        if (child.classList.contains(ChartClasses.legend))
            return child;
    }

    return null;
}

/** The buttons that stay, by key — the first of each key the entries still name; every other one leaves the legend. */
function keepButtons(buttons: readonly Element[], entries: readonly LegendEntry[]): Map<string, Element> {
    const wanted = new Set(entries.map(entry => entry.key));
    const kept = new Map<string, Element>();

    for (const button of buttons) {
        const key = button.getAttribute(ChartAttributes.series);

        if (key !== null && wanted.has(key) && !kept.has(key))
            kept.set(key, button);
        else
            button.remove();
    }

    return kept;
}

/** A share bar's rest as the last row of the legend, written again in place; none where its parts reach the total. */
function syncRest(legend: Element, rest: LegendRest | null): void {
    let row = [...legend.children].find(child => child.classList.contains(ChartClasses.legendRest)) ?? null;

    if (rest === null) {
        row?.remove();
        return;
    }

    if (row === null) {
        row = document.createElement("div");
        row.className = ChartClasses.legendRest;
        row.append(legendMark());
    }

    writeLegendParts(row, rest);

    if (row.parentElement !== legend || row.nextElementSibling !== null)
        legend.append(row);
}

/** One entry as the server writes it: a small ghost button, pressed until the viewer puts its series aside. */
function legendButton(entry: LegendEntry, hidden: boolean, names: DomNames): HTMLButtonElement {
    const button = document.createElement("button");

    button.className = `${ChartClasses.legendEntry} ${names.buttonClass} ${names.ghostButtonClass} ${names.smallButtonClass}`;
    button.type = "button";
    button.setAttribute(ChartAttributes.series, entry.key);
    button.setAttribute("aria-pressed", hidden ? "false" : "true");
    button.classList.toggle(ClientNames.legendOff, hidden);
    button.style.setProperty(ChartVariables.seriesColor, entry.color);
    button.append(legendMark());
    writeLegendParts(button, entry);

    return button;
}

function legendMark(): HTMLSpanElement {
    const mark = document.createElement("span");

    mark.className = ChartClasses.legendMark;

    return mark;
}

/** An entry's or the rest's words — its name, and where the legend is a table its value and its share — each where it differs. */
function writeLegendParts(entry: Element, parts: LegendRest): void {
    writeLegendText(entry, ChartClasses.legendCaption, parts.caption);
    writeLegendText(entry, ChartClasses.legendValue, parts.value);
    writeLegendText(entry, ChartClasses.legendShare, parts.share);
}

/** One of an entry's words in its own span, after the ones written before it; a word the entry no longer has leaves with its span. */
function writeLegendText(entry: Element, className: string, text: string | undefined): void {
    const span = [...entry.children].find(child => child.classList.contains(className)) ?? null;

    if (text === undefined) {
        span?.remove();
        return;
    }

    if (span !== null) {
        if (span.textContent !== text)
            span.textContent = text;

        return;
    }

    const written = document.createElement("span");

    written.className = className;
    written.textContent = text;
    entry.append(written);
}

/** Writes an entry into the button that already names its key: its words, its colour and whether it is put aside, each where it differs. */
function writeLegendButton(button: Element, entry: LegendEntry, hidden: boolean): void {
    const pressed = hidden ? "false" : "true";

    writeLegendParts(button, entry);

    if (button instanceof HTMLElement && button.style.getPropertyValue(ChartVariables.seriesColor) !== entry.color)
        button.style.setProperty(ChartVariables.seriesColor, entry.color);

    if (button.getAttribute("aria-pressed") !== pressed)
        button.setAttribute("aria-pressed", pressed);

    if (button.classList.contains(ClientNames.legendOff) !== hidden)
        button.classList.toggle(ClientNames.legendOff, hidden);
}

/** Reads whether a start or end legend must drop under the plot, avoiding layout reads altogether for other placements. */
export function readSideLegendUnder(root: HTMLElement, placement: ChartModel["legend"]): boolean | null {
    if (placement !== "Start" && placement !== "End")
        return false;

    const legend = legendOf(root);
    const width = root.clientWidth;

    // A chart with no box yet (hidden) decides once it has one.
    if (width === 0)
        return null;

    if (legend === null)
        return false;

    const style = getComputedStyle(legend);
    const widest = Math.max(0, ...[...legend.children].map(entry => entry instanceof HTMLElement ? entry.offsetWidth : 0));
    const legendWidth = widest + (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);

    return legendFallsUnder(width, legendWidth, Number.parseFloat(getComputedStyle(root).columnGap) || 0);
}

/** Applies the side-legend placement class computed by `readSideLegendUnder` when it changed. */
export function writeSideLegendUnder(root: HTMLElement, under: boolean | null): void {
    if (under !== null && root.classList.contains(ClientNames.legendUnder) !== under)
        root.classList.toggle(ClientNames.legendUnder, under);
}

/** Whether a side legend falls under the plot: the chart's width less the legend's and the gap between them leaves the plot too narrow. */
export function legendFallsUnder(chartWidth: number, legendWidth: number, gap: number): boolean {
    return chartWidth - legendWidth - gap < SidePlotFloor;
}

export type TurnAreaFit = {
    readonly beside: boolean;
    readonly width: string;
};

/** Reads the square-plus-gutter area width for a pie or radar chart beside a start or end legend without mutating styles. */
export function readTurnAreaFit(root: HTMLElement, area: HTMLElement, placement: ChartModel["legend"], gutter: number | null): TurnAreaFit | null {
    const beside = gutter !== null && (placement === "Start" || placement === "End") && !root.classList.contains(ClientNames.legendUnder);

    if (!beside)
        return { beside: false, width: "" };

    // A chart with no box yet (hidden) decides once it has one, rather than stamping `.ui-chart--turn-beside` and `width: 0px`.
    if ((typeof root.clientWidth === "number" && root.clientWidth <= 0) || !(area.clientHeight > 0))
        return null;

    return { beside: true, width: `${Math.max(0, Math.round(area.clientHeight + gutter))}px` };
}

/** Applies the turn area class and width computed by `readTurnAreaFit` when either changed. */
export function writeTurnAreaFit(root: HTMLElement, area: HTMLElement, fit: TurnAreaFit | null): void {
    if (fit === null)
        return;

    if (root.classList.contains(ClientNames.turnBeside) !== fit.beside)
        root.classList.toggle(ClientNames.turnBeside, fit.beside);

    if (area.style.width !== fit.width)
        area.style.width = fit.width;
}

/**
 * A turn — a pie's or a radar's — beside its start or end legend stands on an area as wide as the area is high, and `gutter` more
 * for the names beside a radar's rim, the pair centred: at the full width the turn stood in the middle and the legend at the far
 * edge. Anywhere else (`gutter` null, a legend elsewhere or fallen under) the area takes the width it is given. The area's width
 * moves nothing the chart's own size is read from, so the draw that sets it does not draw again.
 */
export function fitTurn(root: HTMLElement, area: HTMLElement, placement: ChartModel["legend"], gutter: number | null): void {
    writeTurnAreaFit(root, area, readTurnAreaFit(root, area, placement, gutter));
}
