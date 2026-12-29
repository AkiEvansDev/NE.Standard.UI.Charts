// Hover highlighting, shared column and sector tooltips, touch tap-to-read, legend toggles, and point press handling for `ChartEngine`.

import type { ComponentStates, Tooltips } from "ne-standard-ui";
import type { ChartColumn, ChartFrame } from "./chart-draw.ts";
import { isHorizontal } from "./chart-model.ts";
import type { ChartModel } from "./chart-model.ts";
import { ChartAttributes, ChartClasses, ChartEvents, ClientNames } from "./chart-names.ts";
import { DoublePressWait, PointPress, seriesOf } from "./chart-press.ts";
import type { ChartRow, ChartSlot, RawChartSlot } from "./chart-rows.ts";
import type { Span } from "./chart-window.ts";
import { sectorWords, spokenBy } from "./chart-words.ts";

const RootSelector = `.${ChartClasses.root}`;
const PlotSelector = `.${ChartClasses.plot}`;
const SeriesSelector = `.${ChartClasses.series}`;
const FillSelector = `.${ChartClasses.fill}`;
const PointSelector = `[${ChartAttributes.point}]`;
const AreaSelector = `.${ChartClasses.area}`;
const RuleSelector = `.${ClientNames.rule}`;
const LegendEntrySelector = `.${ChartClasses.legendEntry}`;
const BarSelector = `.${ChartClasses.bar}`;

/** One bar as the pointer reads it: its series and its point, which name it again after a redraw replaced the element. */
type BarKey = {
    readonly series: string;
    readonly point: string;
};

/** One chart as the engine holds it, with the attributes it was built from so a re-render is noticed. */
export type ChartEntry = {
    readonly root: HTMLElement;
    /** The model in the page's words, translated again at a language switch. */
    model: ChartModel;
    /** A slot per item of the collection, an empty one for an item that is no row, so a change's index finds its row. */
    readonly slots: ChartSlot[];
    /** Raw items for slots delivered through the collection sink, aligned with `slots`. */
    readonly rawSlots: RawChartSlot[];
    /** What the slots hold, drawn. */
    rows: ChartRow[];
    readonly hidden: Set<string>;
    readonly modelText: string;
    rowsText: string;
    /** The stretch of the x axis the viewer moved to, or null for the whole of what the data reaches. */
    view: Span | null;
    /** What the last draw settled on, so a wheel and a drag are read against the picture they land on. */
    frame: ChartFrame | null;
    /** Whether the window stands at the far end of the data, which is what makes it follow a point arriving past it. */
    anchored: boolean;
    /** Whether the rows changed while the window stood at the far end, for the next draw to slide it along to a point past it. */
    follow: boolean;
    /**
     * Whether the viewer moved the window since it was last sent, which is what raises the window-change: a slide the chart made
     * itself to follow the data writes the bound range alone.
     */
    moved: boolean;
    /** The box the chart was last drawn at, which the draw records, so a size that did not really change draws nothing. */
    width: number;
    height: number;
    /** Whether data, window or model changed since the last draw at a valid `>= 2×2` box. */
    needsDraw: boolean;
    /** The id the chart's clip goes by, kept across the draws and the chart's own re-reads. */
    clip: string | null;
    /** What stops following the chart's size; kept so a chart the page let go of is let go of here too. */
    release: (() => void) | null;
    /**
     * The series being read through its legend entry or its band, and the bar being read: kept here rather than read off
     * `:hover`, since a redraw replaces what the pointer stands on and the new element is not hovered until the pointer moves.
     */
    front: string | null;
    bar: BarKey | null;
    /** Cached measured widths of axis/spoke tick labels under `labelFont`. */
    readonly labelWidths: Map<string, number>;
    labelFont: string;
};

export type ChartReadingHost = {
    entryOf(root: HTMLElement): ChartEntry | undefined;
    schedule(root: HTMLElement): void;
    isDragged(): boolean;
    consumeDragged(): boolean;
    consumeScrubbed(): boolean;
};

export class ChartReading {
    private readonly host: ChartReadingHost;
    private readonly tooltips: Tooltips;
    private readonly states: ComponentStates;
    private readonly tooltipAttribute: string;
    /** The chart a finger's tap is reading, which lets go at the next tap elsewhere. */
    private tapped: HTMLElement | null = null;
    /** Whether the press now ending is a finger's tap, read at its release, since a click does not say what pressed on every browser. */
    private fingerTap = false;
    /** The chart whose shared tooltip is up, so it is taken down when the pointer goes elsewhere. */
    private shared: HTMLElement | null = null;
    /** The column that tooltip names, so a pointer moving within one column does not show the same words again. */
    private sharedColumn: ChartColumn | null = null;
    /** The sector whose tooltip is up, so leaving it takes the tooltip down and leaving anything else does not. */
    private sector: Element | null = null;
    /**
     * A press on a point of a zoomable chart, held until no second press follows — a double press there resets the window — and
     * its point marked as taken meanwhile.
     */
    private readonly pointPress = new PointPress(DoublePressWait);

    public constructor(host: ChartReadingHost, tooltips: Tooltips, states: ComponentStates, tooltipAttribute: string) {
        this.host = host;
        this.tooltips = tooltips;
        this.states = states;
        this.tooltipAttribute = tooltipAttribute;
    }

    public redrawn(root: HTMLElement, entry: ChartEntry): void {
        if (this.shared === root && (entry.frame?.rule ?? null) === null)
            this.closeShared();

        if (this.sector !== null && !this.sector.isConnected) {
            this.sector = null;
            this.tooltips.hide();
        }

        markFront(entry);
        this.pointPress.redrawn(root);
    }

    public cancelPointPress(): void {
        this.pointPress.cancel();
    }

    public releaseChart(root: HTMLElement, entry?: ChartEntry): void {
        if (this.shared === root)
            this.closeShared();

        if (this.tapped === root)
            this.tapped = null;

        if (this.sector !== null && root.contains(this.sector)) {
            this.sector = null;
            this.tooltips.hide();
        }

        this.pointPress.cancel();

        const targetEntry = entry ?? this.host.entryOf(root);

        if (targetEntry !== undefined && (targetEntry.front !== null || targetEntry.bar !== null)) {
            targetEntry.front = null;
            targetEntry.bar = null;
            markFront(targetEntry);
        }
    }

    public dispose(): void {
        this.pointPress.cancel();
    }

    /** The element an event landed on, where the chart it belongs to answers the reader: not disabled, loading or inert. */
    private answering(target: EventTarget | null): Element | null {
        return target instanceof Element && !this.states.isInert(target) ? target : null;
    }

    /**
     * The x the pointer names, marked by a rule and one tooltip until it leaves the plot; the words wait as a hover's do, so a
     * pointer crossing on its way elsewhere shows none.
     */
    public onSharedTooltip(domEvent: Event): void {
        if (!(domEvent instanceof PointerEvent) || !(domEvent.target instanceof Element) || isFinger(domEvent))
            return;

        const target = domEvent.target;
        const root = target.closest<HTMLElement>(RootSelector);
        const entry = root === null ? undefined : this.host.entryOf(root);

        // The pointer passing from one part of the plot to another — the area, a line's hit, a bar, a point — has not left it.
        if (domEvent.type === "pointerout" && root !== null && domEvent.relatedTarget instanceof Element && domEvent.relatedTarget.closest(AreaSelector) !== null && root.contains(domEvent.relatedTarget))
            return;

        if (domEvent.type !== "pointermove" || root === null || entry === undefined || target.closest(AreaSelector) === null || this.states.isInert(target) || !this.showColumn(root, entry, domEvent, true))
            this.closeShared();
    }

    /** Marks the x nearest the pointer and names every series there; false where the chart shares no tooltip or the pointer is off its plot. */
    public showColumn(root: HTMLElement, entry: ChartEntry, pointer: MouseEvent, delay: boolean): boolean {
        const frame = entry.frame;
        const rule = frame?.rule ?? null;

        if (frame === null || frame.columns.length === 0 || rule === null)
            return false;

        const box = frame.canvas.getBoundingClientRect();

        if (!withinPlot(frame, pointer.clientX - box.left, pointer.clientY - box.top))
            return false;

        const horizontal = isHorizontal(entry.model);
        const column = nearestColumn(frame.columns, horizontal ? pointer.clientY - box.top : pointer.clientX - box.left);

        // The same column as the last move: the words and the line are already where they belong.
        if (this.shared === root && this.sharedColumn === column)
            return true;

        rule.setAttribute(horizontal ? "y" : "x", String(Math.round(column.at * 100) / 100));
        rule.classList.add(ClientNames.ruleOn);
        this.shared = root;
        this.sharedColumn = column;
        this.tooltips.show(rule, column.text, { delay });

        return true;
    }

    public closeShared(): void {
        if (this.shared === null)
            return;

        this.shared.querySelector<SVGElement>(RuleSelector)?.classList.remove(ClientNames.ruleOn);
        this.shared = null;
        this.sharedColumn = null;
        this.tooltips.hide();
    }

    /**
     * The series and the bar being read stay forward and the rest go back, on every plot: a series' group, a band in its own layer
     * outside the group, or a legend entry names a series by key; a bar comes forward over every other, ones stacked in its column
     * among them. Marked here rather than by a `:hover` the stylesheet reads through a `:has()`, which re-checked the page on every
     * move, and only when either changed, so a move inside one line or one bar walks nothing.
     */
    public onReadingHover(domEvent: Event): void {
        if (!(domEvent.target instanceof Element) || isFinger(domEvent))
            return;

        const root = domEvent.target.closest<HTMLElement>(RootSelector);
        const entry = root === null ? undefined : this.host.entryOf(root);

        if (root === null || entry === undefined)
            return;

        readAt(entry, this.pointedAt(root, domEvent));
    }

    /**
     * What the pointer stands on in the chart after a move: the target it came over, or the one it went out to — read on the way out
     * too, so a move from one part of a series or bar to another writes no mark off and on again.
     */
    private pointedAt(root: HTMLElement, domEvent: Event): Element | null {
        const over = domEvent.type === "pointerover" ? domEvent.target : domEvent instanceof PointerEvent ? domEvent.relatedTarget : null;

        return over instanceof Element && root.contains(over) ? this.answering(over) : null;
    }

    /** A sector's tooltip, shown mid-arc; a finger's sector is read by its tap. */
    public onSectorHover(domEvent: Event): void {
        if (!(domEvent.target instanceof Element) || isFinger(domEvent))
            return;

        if (domEvent.type === "pointerout") {
            const related = domEvent instanceof PointerEvent ? domEvent.relatedTarget : null;

            if (this.sector !== null && this.sector.contains(domEvent.target) && !(related instanceof Node && this.sector.contains(related))) {
                this.sector = null;
                this.tooltips.hide();
            }

            return;
        }

        const target = this.answering(domEvent.target);
        const spoken = target === null ? null : sectorWords(target);

        if (spoken === null || spoken.sector === this.sector)
            return;

        this.sector = spoken.sector;
        this.tooltips.show(spoken.anchor, spoken.words, { delay: true });
    }

    /**
     * A finger's release: what it lands on is read as a hover reads it, and stays read through the pointerout that follows; the
     * chart read before lets go. A release that ends a drag of the window reads nothing.
     */
    public onTap(domEvent: Event): void {
        this.fingerTap = isFinger(domEvent);

        if (!this.fingerTap)
            return;

        const target = this.host.isDragged() ? null : this.answering(domEvent.target);
        const root = target?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.host.entryOf(root);

        if (!this.host.consumeScrubbed())
            this.closeShared();

        if (this.tapped !== null && this.tapped !== root)
            this.letGo(this.tapped);

        this.tapped = entry === undefined ? null : root;

        if (entry !== undefined)
            readAt(entry, target);
    }

    private letGo(root: HTMLElement): void {
        const entry = this.host.entryOf(root);

        if (entry !== undefined)
            readAt(entry, null);
    }

    /** A finger that turned into the page's scroll was no tap: what the last tap read lets go, as its words did at the press. */
    public onTapCancel(domEvent: Event): void {
        if (!isFinger(domEvent))
            return;

        this.fingerTap = false;

        if (this.tapped !== null)
            this.letGo(this.tapped);

        this.tapped = null;
        this.closeShared();
    }

    /**
     * The words of what the tap read: the x's on a chart sharing its tooltip, else the sector's, the point's or the bar's. Shown at
     * once, as a press's are, and closed by the framework at the next press.
     */
    public onTapWords(domEvent: Event): void {
        const finger = this.fingerTap;

        this.fingerTap = false;

        // A click no pointer made (count none) is a key's, which reads nothing.
        if (!finger || !(domEvent instanceof MouseEvent) || domEvent.detail === 0)
            return;

        const target = this.answering(domEvent.target);
        const root = target?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.host.entryOf(root);

        if (target === null || root === null || entry === undefined || root !== this.tapped)
            return;

        if (target.closest(AreaSelector) !== null && this.showColumn(root, entry, domEvent, false))
            return;

        const spoken = spokenBy(target, root, this.tooltipAttribute);

        if (spoken !== null)
            this.tooltips.show(spoken.anchor, spoken.words);
    }

    /**
     * A press inside a chart: the legend's is handled here; a point's raises the package's event, on a zoomable chart once no
     * second press made it the reset.
     */
    public onPress(domEvent: Event): void {
        if (domEvent.defaultPrevented || this.answering(domEvent.target) === null || !(domEvent.target instanceof Element))
            return;

        if (this.onLegendPress(domEvent))
            return;

        // The press that ends a drag is the drag's, not the point's underneath it.
        if (this.host.consumeDragged())
            return;

        const point = domEvent.target.closest<Element>(PointSelector);
        const root = point?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.host.entryOf(root);

        if (point === null || root === null)
            return;

        const detail = { point: point.getAttribute(ChartAttributes.point) ?? "", series: seriesOf(point) };
        // A press held for the double-press wait answers nothing where the chart left the page or turned disabled in the meantime.
        const answer = (): void => {
            if (root.isConnected && !this.states.isInert(root))
                root.dispatchEvent(new CustomEvent(ChartEvents.pointClick, { bubbles: true, detail }));
        };
        const count = domEvent instanceof MouseEvent ? domEvent.detail : 0;

        // A click no pointer made (count none) has no second press coming.
        if (entry?.model.zoomable !== true || count === 0) {
            answer();
            return;
        }

        // The point keeps its pressed look from the release until its command runs or a second press calls it off.
        this.pointPress.press(count, { root, ...detail }, answer);
    }

    /** A press on a legend entry hides its series, or brings it back; the range then follows what is left. */
    private onLegendPress(domEvent: Event): boolean {
        if (!(domEvent.target instanceof Element))
            return false;

        const button = domEvent.target.closest<HTMLElement>(LegendEntrySelector);
        const root = button?.closest<HTMLElement>(RootSelector) ?? null;
        const key = button?.getAttribute(ChartAttributes.series) ?? null;

        if (button === null || root === null || key === null)
            return false;

        const entry = this.host.entryOf(root);

        if (entry === undefined)
            return false;

        domEvent.preventDefault();

        if (entry.hidden.has(key))
            entry.hidden.delete(key);
        else
            entry.hidden.add(key);

        const hidden = entry.hidden.has(key);

        button.setAttribute("aria-pressed", hidden ? "false" : "true");
        button.classList.toggle(ClientNames.legendOff, hidden);

        // A finger's tap on a legend entry toggled its series rather than holding it forward: release the tap so a series just
        // brought back does not dim every other series until the next tap elsewhere.
        if (this.tapped === root && entry.front === key) {
            this.tapped = null;
            entry.front = null;
        }

        this.host.schedule(root);

        return true;
    }
}

/** Whether a place on the canvas lies on the plot itself, not in the gutters its axes' labels stand in. */
export function withinPlot(frame: ChartFrame, x: number, y: number): boolean {
    const plot = frame.plot;

    return x >= plot.left && x <= plot.left + plot.width && y >= plot.top && y <= plot.top + plot.height;
}

/** Whether a pointer event is a finger's, which has no hover to read by. */
export function isFinger(domEvent: Event): boolean {
    return domEvent instanceof PointerEvent && domEvent.pointerType === "touch";
}

/** The column nearest the pointer, which is the x the viewer means; the columns stand in order, so the search halves them. */
function nearestColumn(columns: readonly ChartColumn[], at: number): ChartColumn {
    let low = 0;
    let high = columns.length - 1;

    while (low < high) {
        const middle = (low + high) >> 1;

        if (columns[middle].at < at)
            low = middle + 1;
        else
            high = middle;
    }

    return low > 0 && Math.abs(columns[low - 1].at - at) <= Math.abs(columns[low].at - at) ? columns[low - 1] : columns[low];
}

/** Reads what the pointer or the finger stands on — none for nothing — marking only when the series or the bar read changed. */
function readAt(entry: ChartEntry, target: Element | null): void {
    const key = target === null ? null : readingKey(target);
    const pointed = target?.closest(BarSelector) ?? null;
    const bar = pointed === null ? null : { series: pointed.parentElement?.getAttribute(ChartAttributes.series) ?? "", point: pointed.getAttribute(ChartAttributes.point) ?? "" };

    if (key === entry.front && bar?.series === entry.bar?.series && bar?.point === entry.bar?.point)
        return;

    const seriesChanged = key !== entry.front;

    entry.front = key;
    entry.bar = bar;

    // The series' marks carry the bars' with them.
    if (seriesChanged)
        markFront(entry);
    else
        markBars(entry);
}

/** The series an element under the pointer stands for: a legend entry's, a band's or a series group's. None for a bar, read on its own. */
function readingKey(target: Element): string | null {
    const button = target.closest(LegendEntrySelector);

    if (button !== null)
        return button.getAttribute(ChartAttributes.series);

    if (target.closest(PlotSelector) === null || target.closest(BarSelector) !== null)
        return null;

    return target.closest(FillSelector)?.getAttribute(ChartAttributes.series) ?? target.closest(SeriesSelector)?.getAttribute(ChartAttributes.series) ?? null;
}

/**
 * Sends back every series and band but the one being read; none when nothing is. A series of bars goes back bar by bar (markBars),
 * never whole, or a bar read in it would go too.
 */
function markFront(entry: ChartEntry): void {
    const key = frontKey(entry);

    for (const each of entry.root.querySelectorAll<SVGElement>(`${SeriesSelector}, ${FillSelector}`))
        each.classList.toggle(ClientNames.backSeries, key !== null && each.getAttribute(ChartAttributes.series) !== key && each.querySelector(BarSelector) === null);

    markBars(entry);
}

/** The series being read, where it is drawn: an entry the viewer put aside names nothing drawn, so hovering it dims nothing. */
function frontKey(entry: ChartEntry): string | null {
    return entry.front !== null && !entry.hidden.has(entry.front) ? entry.front : null;
}

/** Marks the bar being read; every other bar goes back while one is, and every bar of a series that is not being read. */
function markBars(entry: ChartEntry): void {
    const key = frontKey(entry);
    const bar = entry.bar;

    for (const each of entry.root.querySelectorAll<SVGElement>(BarSelector)) {
        const series = each.parentElement?.getAttribute(ChartAttributes.series);
        const front = bar !== null && each.getAttribute(ChartAttributes.point) === bar.point && series === bar.series;

        each.classList.toggle(ClientNames.frontBar, front);
        each.classList.toggle(ClientNames.backBar, !front && (bar !== null || (key !== null && series !== key)));
    }
}
