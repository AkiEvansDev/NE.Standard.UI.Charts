// Runs every chart on the page: re-draws it at its real size, takes its collection through the sink, and reads the viewer's
// zoom, pan and legend clicks.

import type { CollectionChange, ComponentStates, ObserveSize, PluginEngineContext, Tooltips, WheelReading } from "ne-standard-ui";
import { drawChart } from "./chart-draw.ts";
import type { ChartColumn, ChartFormatting, ChartFrame } from "./chart-draw.ts";
import { applyGaugeValue, rewriteGauges } from "./chart-gauge.ts";
import { isHorizontal, readModel, translateModel } from "./chart-model.ts";
import type { ChartModel } from "./chart-model.ts";
import { ChartAttributes, ChartClasses, ChartEvents, ClientNames } from "./chart-names.ts";
import { DoublePressWait, PointPress, seriesOf } from "./chart-press.ts";
import { applyChange, readSlots, reprojectSlots, rowsOf } from "./chart-rows.ts";
import type { ChartRow, ChartSlot, RawChartSlot } from "./chart-rows.ts";
import { valueOf } from "./chart-ticks.ts";
import { narrowed, sameWindow, wheelWindow, zoomNotches } from "./chart-wheel.ts";
import { clampWindow, panWindow } from "./chart-window.ts";
import type { Span } from "./chart-window.ts";
import { sectorWords, spokenBy } from "./chart-words.ts";

const RootSelector = `.${ChartClasses.root}`;
const CanvasSelector = `.${ChartClasses.canvas}`;
const PlotSelector = `.${ChartClasses.plot}`;
const SeriesSelector = `.${ChartClasses.series}`;
const FillSelector = `.${ChartClasses.fill}`;
const PointSelector = `[${ChartAttributes.point}]`;
const AreaSelector = `.${ChartClasses.area}`;
const RuleSelector = `.${ClientNames.rule}`;
const WindowSelector = `.${ChartClasses.window}`;
/** How long after the last notch of the wheel the window is sent; a drag sends its own on the release. */
const SettleDelay = 250;
/** How much of the window one notch of the wheel takes away, or gives back. */
const WheelStep = 1.2;
/** The pixels a page of a wheel's delta stands for, where the browser counts it in pages: this package's own factor. */
const PagePixels = 800;
/** No single event zooms by more than this many notches, however large a delta the device reports. */
const MostNotches = 3;
/** A press that moved this far was a drag, and the point under it is not what the viewer meant to press. */
const DragSlack = 3;
/** Minimum two-finger distance in pixels so two fingers nearly touching never divide by zero. */
const MinPinchSpan = 12;
const LegendEntrySelector = `.${ChartClasses.legendEntry}`;
const BarSelector = `.${ChartClasses.bar}`;

/** One bar as the pointer reads it: its series and its point, which name it again after a redraw replaced the element. */
type BarKey = {
    readonly series: string;
    readonly point: string;
};

/** One chart as this engine holds it, with the attributes it was built from so a re-render is noticed. */
type ChartEntry = {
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
};

/** The drag in hand: the chart, which pointer holds it, where the press started along its band axis, and the window it started from. */
type Drag = {
    readonly root: HTMLElement;
    readonly pointerId: number;
    readonly start: number;
    readonly window: Span;
    moved: number;
};

type TouchPoint = {
    readonly root: HTMLElement;
    x: number;
    y: number;
};

type Pinch = {
    readonly root: HTMLElement;
    readonly fingers: readonly [number, number];
    readonly window: Span;
    readonly anchorAt: number;
    readonly startShare: number;
    readonly distance: number;
    moved: boolean;
};

type Scrub = {
    readonly root: HTMLElement;
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    active: boolean;
};

export class ChartEngine {
    private readonly charts = new WeakMap<HTMLElement, ChartEntry>();
    /** The charts watching their size, so one the page let go of releases its watch even while it measured nothing. */
    private readonly watched = new Set<HTMLElement>();
    private readonly formatting: ChartFormatting;
    private readonly tooltips: Tooltips;
    private readonly states: ComponentStates;
    private readonly wheel: WheelReading;
    private readonly observeSize: ObserveSize;
    private readonly readPath: (item: unknown, path: string) => unknown;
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
    /** The charts waiting to be drawn at the next frame: a burst of changes, a drag's moves and a wheel's notches draw once. */
    private readonly dirty = new Set<HTMLElement>();
    private frameRequested = false;
    private animationFrame: number | null = null;
    private disposed = false;
    private drag: Drag | null = null;
    private stopDrag: (() => void) | null = null;
    private readonly touches = new Map<number, TouchPoint>();
    private pinch: Pinch | null = null;
    private scrub: Scrub | null = null;
    private scrubbed = false;
    private stopTouch: (() => void) | null = null;
    /** Whether the press that just ended moved the window, which is what keeps a drag from reading as a click on a point. */
    private dragged = false;
    /** The wheel's own settling, per chart: the timer its window waits on before it is sent. */
    private readonly settling = new Map<HTMLElement, number>();
    /**
     * A press on a point of a zoomable chart, held until no second press follows — a double press there resets the window — and
     * its point marked as taken meanwhile.
     */
    private readonly pointPress = new PointPress(DoublePressWait);
    private readonly observer: MutationObserver | null;
    private readonly cleanups: (() => void)[] = [];

    public constructor(context: PluginEngineContext) {
        const root = context.root;

        this.formatting = {
            numbers: context.numbers,
            temporal: context.temporal,
            strings: context.strings,
            names: context.names,
            focusReturn: context.popups.focusReturn,
            ensureId: context.dom.ensureId.bind(context.dom),
            colors: context.colors,
            escape: context.tooltips.escape
        };
        this.tooltips = context.tooltips;
        this.states = context.states;
        this.wheel = context.wheel;
        this.observeSize = context.observeSize;
        this.readPath = context.rows.readPath;
        this.tooltipAttribute = context.names.tooltip;

        for (const chart of root.querySelectorAll<HTMLElement>(RootSelector))
            this.adopt(chart);

        // The charts a navigation brings, and a chart the server rendered again: its model and its rows are attributes of the root;
        // a chart that left the page lets go of its size watch even while it measured 0×0.
        this.observer = context.observeComponents(root, RootSelector, { childList: true, attributeFilter: [ChartAttributes.model, ChartAttributes.rows], removed: () => this.prune() }, charts => {
            for (const chart of charts)
                this.onMutated(chart);
        }) ?? null;

        // A caption is the author's words, translated off the model: a language switch translates it again and draws every chart and
        // gauge anew.
        const stopStrings = context.strings.onChange(() => this.wordsChanged(root));

        if (typeof stopStrings === "function")
            this.cleanups.push(stopStrings);

        const listen = (type: string, listener: EventListener, options: boolean | AddEventListenerOptions = true): void => {
            root.addEventListener(type, listener, options);
            this.cleanups.push(() => root.removeEventListener?.(type, listener, options));
        };

        listen("click", domEvent => this.onPress(domEvent));
        listen("pointerover", domEvent => this.onReadingHover(domEvent));
        listen("pointerout", domEvent => this.onReadingHover(domEvent));
        listen("pointerover", domEvent => this.onSectorHover(domEvent));
        listen("pointerout", domEvent => this.onSectorHover(domEvent));

        // Only a chart the author made zoomable answers the wheel and the drag, so a page still scrolls under the rest.
        listen("wheel", domEvent => this.onWheel(domEvent), { capture: true, passive: false });
        listen("pointerdown", domEvent => this.onDragStart(domEvent));
        listen("pointerdown", domEvent => this.onTouchDown(domEvent));
        listen("dblclick", domEvent => this.onReset(domEvent));

        // One tooltip for every series at an x: the browser shows the words, the framework places them by the pointer. A chart
        // with no columns is left alone.
        listen("pointermove", domEvent => this.onSharedTooltip(domEvent));
        listen("pointerout", domEvent => this.onSharedTooltip(domEvent));

        // A finger has no hover, and its pointerout comes with the release: a tap reads what it lands on as a hover does — the rest go
        // back, its words show — until the next tap elsewhere. The words wait for the click, after the framework's tooltip has
        // answered the press and the release.
        listen("pointerup", domEvent => this.onTap(domEvent));
        listen("pointercancel", domEvent => this.onTapCancel(domEvent));
        listen("click", domEvent => this.onTapWords(domEvent));
    }

    private wordsChanged(root: ParentNode): void {
        for (const chart of root.querySelectorAll<HTMLElement>(RootSelector)) {
            const entry = this.charts.get(chart);
            const written = entry === undefined ? null : readModel(chart);

            if (entry === undefined || written === null)
                continue;

            entry.model = translateModel(written, caption => this.formatting.strings.resolve(caption));
            this.schedule(chart);
        }

        rewriteGauges(root, this.formatting);
    }

    /** Takes a chart in hand: reads what the server said, draws it at its real size, and follows that size from then on. */
    private adopt(root: HTMLElement): void {
        const entry = this.resolve(root);

        if (entry === null)
            return;

        this.watch(root, entry);
        this.schedule(root);
    }

    private watch(root: HTMLElement, entry: ChartEntry): void {
        entry.release ??= this.observeSize(root, () => this.onResize(root));
        this.watched.add(root);
    }

    /** The chart's entry, rebuilt when the server sends a new model; patched rows stay, since the attribute reflects the first frame. */
    private resolve(root: HTMLElement): ChartEntry | null {
        const modelText = root.getAttribute(ChartAttributes.model) ?? "";
        const rowsText = root.getAttribute(ChartAttributes.rows) ?? "";
        const existing = this.charts.get(root);

        if (existing !== undefined && existing.modelText === modelText) {
            if (existing.rowsText !== rowsText) {
                const nextSlots = readSlots(root, this.formatting.numbers.parseInvariant);

                existing.slots.length = 0;
                existing.slots.push(...nextSlots);
                existing.rawSlots.length = 0;
                existing.rawSlots.length = nextSlots.length;
                existing.rows = rowsOf(existing.slots);
                existing.rowsText = rowsText;
            }

            return existing;
        }

        const written = readModel(root);

        if (written === null)
            return null;

        const model = translateModel(written, caption => this.formatting.strings.resolve(caption));
        const keepPatchedSlots = existing !== undefined && existing.rowsText === rowsText;
        const slots = keepPatchedSlots
            ? reprojectSlots(existing.slots, existing.rawSlots, model, this.readPath, this.formatting.numbers.parseInvariant, this.formatting.temporal.parse)
            : readSlots(root, this.formatting.numbers.parseInvariant);
        const rawSlots = keepPatchedSlots ? existing.rawSlots : Array.from<RawChartSlot>({ length: slots.length });

        const entry: ChartEntry = {
            root,
            model,
            slots,
            rawSlots,
            rows: rowsOf(slots),
            hidden: existing?.hidden ?? new Set<string>(),
            modelText,
            rowsText,
            // A chart first taken in hand starts on the window the server drew it at, bound or written by the author.
            view: existing === undefined ? readWindowValue(readChartWindow(root.querySelector(WindowSelector) ?? root)) : existing.view,
            anchored: existing?.anchored ?? true,
            follow: false,
            moved: existing?.moved ?? false,
            frame: null,
            width: 0,
            height: 0,
            needsDraw: true,
            clip: existing?.clip ?? null,
            release: existing?.release ?? null,
            front: existing?.front ?? null,
            bar: existing?.bar ?? null
        };

        this.charts.set(root, entry);

        return entry;
    }

    /** Draws a chart at the next frame, once however many times it was asked for before then. */
    private schedule(root: HTMLElement): void {
        if (this.disposed)
            return;

        const entry = this.charts.get(root);

        if (entry !== undefined)
            entry.needsDraw = true;

        this.dirty.add(root);

        if (this.frameRequested)
            return;

        this.frameRequested = true;
        this.animationFrame = requestAnimationFrame(() => this.flush());
    }

    private flush(): void {
        this.frameRequested = false;
        this.animationFrame = null;

        if (this.disposed)
            return;

        const roots = [...this.dirty];

        this.dirty.clear();

        // One chart that fails to draw leaves its last frame and is reported; the rest of the frame's charts still draw.
        for (const root of roots) {
            try {
                this.redraw(root);
            }
            catch (error) {
                console.error("NE.Standard.UI.Web.Charts: a chart could not be drawn; its last frame stands.", root, error);
            }
        }
    }

    private redraw(root: HTMLElement): void {
        const entry = this.charts.get(root);

        if (entry === undefined || !root.isConnected)
            return;

        const view = entry.view;
        const first = entry.frame === null;

        // The draw records the box it measured once the legend was in step, so the observer answering the legend's own change finds
        // nothing new to draw.
        entry.frame = drawChart(entry, this.formatting);

        if (entry.width >= 2 && entry.height >= 2)
            entry.needsDraw = false;
        // The canvas is new, and the pointer that stood on a series or a bar of the old one has not moved to say so again.
        markFront(entry);

        this.pointPress.redrawn(root);

        // A window the chart was first drawn at on an older stretch stays there; only one at the far end follows the data.
        if (first)
            anchor(entry);

        // The window slid along with the data, diverging from what the controller holds; settling coalesces a burst of readings
        // into one message.
        if (!sameWindow(entry.view, view))
            this.settle(root);
    }

    /**
     * A chart redraws only when its box actually changed — a draw sets the canvas's own viewBox, and an observer answering that
     * would loop. A chart the page let go of releases its observer too.
     */
    private onResize(root: HTMLElement): void {
        const entry = this.charts.get(root);

        if (entry === undefined)
            return;

        if (!root.isConnected) {
            this.release(root, entry);
            return;
        }

        const box = measure(root);

        if (box.width < 2 || box.height < 2) {
            entry.width = box.width;
            entry.height = box.height;
            return;
        }

        if (!entry.needsDraw && box.width === entry.width && box.height === entry.height)
            return;

        this.schedule(root);
    }

    /** Releases every watched chart's size watch, observers, timers and listeners when the engine is disposed. */
    public dispose(): void {
        this.disposed = true;
        this.observer?.disconnect();

        for (const cleanup of this.cleanups.splice(0))
            cleanup();

        this.pointPress.cancel();
        this.stopDrag?.();
        this.stopTouch?.();
        this.touches.clear();
        this.pinch = null;
        this.scrub = null;

        if (this.drag !== null) {
            this.drag.root.classList.remove(ClientNames.dragging);
            this.drag = null;
        }

        if (this.animationFrame !== null && typeof cancelAnimationFrame === "function")
            cancelAnimationFrame(this.animationFrame);

        this.animationFrame = null;
        this.frameRequested = false;

        for (const root of [...this.watched])
            this.release(root, this.charts.get(root));
    }

    /** Every watched chart no longer on the page lets go of its watch and its entry. */
    private prune(): void {
        for (const root of this.watched) {
            if (!root.isConnected)
                this.release(root, this.charts.get(root));
        }
    }

    private release(root: HTMLElement, entry: ChartEntry | undefined): void {
        if (entry !== undefined) {
            entry.release?.();
            entry.release = null;
        }

        this.cancelSettling(root);
        this.dirty.delete(root);
        this.charts.delete(root);
        this.watched.delete(root);

        if (this.shared === root)
            this.closeShared();

        if (this.tapped === root)
            this.tapped = null;

        if (this.sector !== null && root.contains(this.sector)) {
            this.sector = null;
            this.tooltips.hide();
        }
    }

    /**
     * A chart under the observer: freshly brought by the page, or resent by the server. One already in hand whose model and rows
     * read the same is left alone, since a draw's own mutations loop back through this observer.
     */
    private onMutated(root: HTMLElement): void {
        const known = this.charts.get(root);

        if (known !== undefined && known.release !== null && known.modelText === (root.getAttribute(ChartAttributes.model) ?? "") && known.rowsText === (root.getAttribute(ChartAttributes.rows) ?? ""))
            return;

        this.adopt(root);
    }

    /** A collection change for a chart: the rows are patched and the chart redrawn, with no render of the page. */
    public applyChange(change: CollectionChange): void {
        if (!(change.component instanceof HTMLElement))
            return;

        const entry = this.resolve(change.component);

        if (entry === null)
            return;

        // The attribute stays as first-frame data; re-reading it would undo the patch. Only a fresh render from the server
        // writes a new one.
        applyChange(entry.slots, change.action, change.items, change.moves, entry.model, this.readPath, this.formatting.numbers.parseInvariant, this.formatting.temporal.parse, entry.rawSlots);
        entry.rows = rowsOf(entry.slots);

        // A point may have arrived: a window at the far end follows one past it, as the draw works out; a reset brings none, the inserts
        // after it do.
        if (entry.model.followLatest && entry.view !== null && entry.anchored && change.action !== "Reset")
            entry.follow = true;

        if (change.component.isConnected)
            this.watch(change.component, entry);

        this.schedule(change.component);
    }

    /** A window the server pushed, written to the attribute so a reload agrees, and drawn; one this page produced already is. */
    public applyWindow(target: Element, value: unknown, local: boolean): void {
        const root = target.closest<HTMLElement>(RootSelector);
        const entry = root === null ? undefined : this.charts.get(root);
        const wire = readWindowValue(value);

        if (wire === null)
            target.removeAttribute(ChartAttributes.window);
        else
            target.setAttribute(ChartAttributes.window, JSON.stringify(wire));

        if (root === null || entry === undefined || local)
            return;

        // The server's window replaces what the viewer's settling one would have sent: sent after it, that would echo it back as the
        // viewer's own.
        this.cancelSettling(root);
        entry.view = wire === null ? null : { from: wire.from, to: wire.to };
        entry.follow = false;
        entry.moved = false;

        if (root.isConnected)
            this.watch(root, entry);

        this.schedule(root);
        anchor(entry);
    }

    private cancelSettling(root: HTMLElement): void {
        const pending = this.settling.get(root);

        if (pending === undefined)
            return;

        window.clearTimeout(pending);
        this.settling.delete(root);
    }

    /** A share bar's total the server pushed: written on the root, where every draw reads it, and the bar drawn again. */
    public applyTotal(target: Element, value: unknown): void {
        const root = target.closest<HTMLElement>(RootSelector);
        const total = typeof value === "number" ? value : typeof value === "string" ? this.formatting.numbers.parseInvariant(value) ?? Number.NaN : Number.NaN;

        if (Number.isFinite(total))
            target.setAttribute(ChartAttributes.total, String(total));
        else
            target.removeAttribute(ChartAttributes.total);

        if (root !== null) {
            const entry = this.charts.get(root);

            if (entry !== undefined) {
                if (root.isConnected)
                    this.watch(root, entry);

                this.schedule(root);
            }
        }
    }

    /** A gauge's arc is the stylesheet's own work; its reading is written here, in the page's culture and the page's words. */
    public applyGaugeValue(target: Element, value: unknown): void {
        applyGaugeValue(target, value, this.formatting);
    }

    /** The element an event landed on, where the chart it belongs to answers the reader: not disabled, loading or inert. */
    private answering(target: EventTarget | null): Element | null {
        return target instanceof Element && !this.states.isInert(target) ? target : null;
    }

    /**
     * The x the pointer names, marked by a rule and one tooltip until it leaves the plot; the words wait as a hover's do, so a
     * pointer crossing on its way elsewhere shows none.
     */
    private onSharedTooltip(domEvent: Event): void {
        if (!(domEvent instanceof PointerEvent) || !(domEvent.target instanceof Element) || isFinger(domEvent))
            return;

        const target = domEvent.target;
        const root = target.closest<HTMLElement>(RootSelector);
        const entry = root === null ? undefined : this.charts.get(root);

        // The pointer passing from one part of the plot to another — the area, a line's hit, a bar, a point — has not left it.
        if (domEvent.type === "pointerout" && root !== null && domEvent.relatedTarget instanceof Element && domEvent.relatedTarget.closest(AreaSelector) !== null && root.contains(domEvent.relatedTarget))
            return;

        if (domEvent.type !== "pointermove" || root === null || entry === undefined || target.closest(AreaSelector) === null || this.states.isInert(target) || !this.showColumn(root, entry, domEvent, true))
            this.closeShared();
    }

    /** Marks the x nearest the pointer and names every series there; false where the chart shares no tooltip or the pointer is off its plot. */
    private showColumn(root: HTMLElement, entry: ChartEntry, pointer: MouseEvent, delay: boolean): boolean {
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

    private closeShared(): void {
        if (this.shared === null)
            return;

        this.shared.querySelector<SVGElement>(RuleSelector)?.classList.remove(ClientNames.ruleOn);
        this.shared = null;
        this.sharedColumn = null;
        this.tooltips.hide();
    }

    /** The chart under the pointer, where the viewer may move it and the pointer is on its plot, not the axes' gutters. */
    private zoomable(domEvent: Event): { root: HTMLElement; entry: ChartEntry; frame: ChartFrame } | null {
        const element = this.answering(domEvent.target);
        const root = element?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.charts.get(root);

        if (!(domEvent instanceof MouseEvent) || element === null || root === null || entry === undefined || !entry.model.zoomable || entry.frame === null)
            return null;

        const box = entry.frame.canvas.getBoundingClientRect();

        if (element.closest(AreaSelector) === null || !withinPlot(entry.frame, domEvent.clientX - box.left, domEvent.clientY - box.top))
            return null;

        return { root, entry, frame: entry.frame };
    }

    /**
     * The wheel zooms about the value under the pointer, by how far it turned, since a trackpad sends dozens of small events for
     * one notch; a turn with nothing to change is the page's to scroll.
     */
    private onWheel(domEvent: Event): void {
        const found = this.zoomable(domEvent);

        if (found === null || !(domEvent instanceof WheelEvent))
            return;

        const notches = zoomNotches(this.wheel.pixels(domEvent, PagePixels), this.wheel.notch, MostNotches);

        if (notches === 0)
            return;

        const { entry, frame } = found;
        // Read against the window as it now stands, which a notch since the last frame may already have moved.
        const shown = shownWindow(entry.view, frame.whole);
        const current = shown ?? frame.whole;
        const at = valueOf({ ...frame.x, min: current.from, max: current.to }, share(domEvent, frame, isHorizontal(entry.model)));
        const view = wheelWindow(shown, frame.whole, at, WheelStep ** notches);

        if (sameWindow(view, shown))
            return;

        domEvent.preventDefault();
        entry.view = view;
        entry.follow = false;
        entry.moved = true;
        this.schedule(found.root);
        anchor(entry);
        this.settle(found.root);
    }

    /**
     * The window settled on, sent as the chart's own value. A wheel waits a moment after each notch before sending; a drag sends on
     * release; a slide following the data waits as a wheel does.
     */
    private settle(root: HTMLElement): void {
        this.cancelSettling(root);
        this.settling.set(root, window.setTimeout(() => this.send(root), SettleDelay));
    }

    private send(root: HTMLElement): void {
        const entry = this.charts.get(root);
        const target = root.querySelector<HTMLElement>(WindowSelector);

        this.settling.delete(root);

        if (entry === undefined)
            return;

        const moved = entry.moved;

        // Spent whether or not it is sent, or the chart's next slide along the data would say the viewer moved it.
        entry.moved = false;

        // A chart that turned disabled or loading while its window settled sends nothing; the window stays drawn as the viewer left it.
        if (target === null || this.states.isInert(root))
            return;

        const text = entry.view === null ? "" : JSON.stringify({ from: entry.view.from, to: entry.view.to });

        if (text.length === 0)
            target.removeAttribute(ChartAttributes.window);
        else
            target.setAttribute(ChartAttributes.window, text);

        target.dispatchEvent(new Event("change", { bubbles: true }));

        // The author's command answers the viewer; a window the chart slid along itself is no news to it.
        if (moved)
            root.dispatchEvent(new CustomEvent(ChartEvents.windowChange, { bubbles: true }));
    }

    /** A press on the plot takes the window in hand; what follows the pointer is the drag itself. */
    private onDragStart(domEvent: Event): void {
        // A new press: whatever the last one was, the click that follows this one is its own.
        this.dragged = false;
        this.scrubbed = false;

        if (this.pinch !== null)
            return;

        const found = this.zoomable(domEvent);
        const shown = found === null ? null : shownWindow(found.entry.view, found.frame.whole);

        // A chart showing the whole has nowhere to be dragged to: a drag would only turn the whole into a window.
        if (found === null || shown === null || !(domEvent instanceof PointerEvent) || domEvent.button !== 0)
            return;

        const pointerId = pointerIdOf(domEvent);

        this.stopDrag?.();
        this.drag = { root: found.root, pointerId, start: along(domEvent, isHorizontal(found.entry.model)), window: shown, moved: 0 };

        const move = (event: Event): void => this.onDragMove(event);
        const stop = (): void => {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", end, true);
            window.removeEventListener("pointercancel", end, true);

            if (this.stopDrag === stop)
                this.stopDrag = null;
        };
        const end = (event: Event): void => {
            if (event instanceof PointerEvent && pointerIdOf(event) !== pointerId)
                return;

            stop();
            this.onDragEnd();
        };

        this.stopDrag = stop;
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", end, true);
    }

    /** The drag moves the window only once it is past the slack: a press that stayed within it is a click, and moves nothing. */
    private onDragMove(domEvent: Event): void {
        const drag = this.drag;
        const entry = drag === null ? undefined : this.charts.get(drag.root);

        if (drag === null || entry === undefined || entry.frame === null || !(domEvent instanceof PointerEvent) || pointerIdOf(domEvent) !== drag.pointerId)
            return;

        // The chart turned disabled or loading in the middle of the drag: the window stays where the drag had it.
        if (this.states.isInert(drag.root))
            return;

        // Along the band axis: across the plot, or down it where the chart lies on its side.
        const horizontal = isHorizontal(entry.model);
        const at = along(domEvent, horizontal);

        drag.moved = Math.max(drag.moved, Math.abs(at - drag.start));

        if (drag.moved <= DragSlack)
            return;

        const length = horizontal ? entry.frame.plot.height : entry.frame.plot.width;
        const span = drag.window.to - drag.window.from;
        const by = length > 0 ? ((drag.start - at) / length) * span : 0;

        drag.root.classList.add(ClientNames.dragging);
        entry.view = panWindow(drag.window, by, entry.frame.whole.from, entry.frame.whole.to);
        entry.follow = false;
        entry.moved = true;
        this.schedule(drag.root);
        anchor(entry);
    }

    private onDragEnd(): void {
        // A press that moved is a drag, and the click that follows it is not a press on the point underneath.
        this.dragged = this.drag !== null && this.drag.moved > DragSlack;

        if (this.drag !== null) {
            this.drag.root.classList.remove(ClientNames.dragging);

            if (this.dragged)
                this.send(this.drag.root);
        }

        this.drag = null;
    }

    /** Tracks touch fingers for two-finger pinch-zoom on zoomable plots and one-finger column scrubbing on unpanned plots. */
    private onTouchDown(domEvent: Event): void {
        if (!isFinger(domEvent) || !(domEvent instanceof PointerEvent))
            return;

        const element = this.answering(domEvent.target);
        const root = element?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.charts.get(root);

        if (element === null || root === null || entry === undefined || entry.frame === null || element.closest(AreaSelector) === null)
            return;

        const box = entry.frame.canvas.getBoundingClientRect();

        if (!withinPlot(entry.frame, domEvent.clientX - box.left, domEvent.clientY - box.top))
            return;

        const id = pointerIdOf(domEvent);

        if (entry.model.zoomable) {
            this.touches.set(id, { root, x: domEvent.clientX, y: domEvent.clientY });
            this.ensureTouchListeners();

            const pair = [...this.touches.entries()].filter(([, point]) => point.root === root);

            if (this.pinch === null && pair.length === 2) {
                this.cancelDragForPinch(entry);
                this.scrub = null;
                this.pointPress.cancel();
                this.closeShared();

                const [[firstId, first], [secondId, second]] = pair;
                const midX = (first.x + second.x) / 2;
                const midY = (first.y + second.y) / 2;
                const distance = Math.max(MinPinchSpan, Math.hypot(second.x - first.x, second.y - first.y));
                const current = shownWindow(entry.view, entry.frame.whole) ?? entry.frame.whole;
                const startShare = shareAt(midX, midY, entry.frame, isHorizontal(entry.model));
                const anchorAt = valueOf({ ...entry.frame.x, min: current.from, max: current.to }, startShare);

                this.pinch = { root, fingers: [firstId, secondId], window: current, anchorAt, startShare, distance, moved: false };
                return;
            }
        }

        if (this.pinch === null && this.drag === null && entry.frame.columns.length > 0 && entry.frame.rule !== null) {
            this.scrub = { root, pointerId: id, startX: domEvent.clientX, startY: domEvent.clientY, active: false };
            this.ensureTouchListeners();
        }
    }

    private cancelDragForPinch(entry: ChartEntry): void {
        if (this.drag === null)
            return;

        const previous = this.drag;

        this.stopDrag?.();
        this.drag = null;
        previous.root.classList.remove(ClientNames.dragging);

        if (previous.moved > DragSlack && entry.frame !== null) {
            entry.view = narrowed(previous.window, entry.frame.whole);
            anchor(entry);
        }
    }

    private ensureTouchListeners(): void {
        if (this.stopTouch !== null)
            return;

        const move = (event: Event): void => this.onTouchMove(event);
        const up = (event: Event): void => this.onTouchUp(event, false);
        const cancel = (event: Event): void => this.onTouchUp(event, true);
        const stop = (): void => {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", up, true);
            window.removeEventListener("pointercancel", cancel, true);

            if (this.stopTouch === stop)
                this.stopTouch = null;
        };

        this.stopTouch = stop;
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", up, true);
        window.addEventListener("pointercancel", cancel, true);
    }

    private onTouchMove(domEvent: Event): void {
        if (!isFinger(domEvent) || !(domEvent instanceof PointerEvent))
            return;

        const id = pointerIdOf(domEvent);
        const tracked = this.touches.get(id);

        if (tracked !== undefined) {
            tracked.x = domEvent.clientX;
            tracked.y = domEvent.clientY;
        }

        const pinch = this.pinch;

        if (pinch !== null && pinch.fingers.includes(id)) {
            const entry = this.charts.get(pinch.root);
            const a = this.touches.get(pinch.fingers[0]);
            const b = this.touches.get(pinch.fingers[1]);

            if (entry === undefined || entry.frame === null || a === undefined || b === undefined || this.states.isInert(pinch.root))
                return;

            const currentDistance = Math.max(MinPinchSpan, Math.hypot(b.x - a.x, b.y - a.y));
            const horizontal = isHorizontal(entry.model);
            const currentShare = shareAt((a.x + b.x) / 2, (a.y + b.y) / 2, entry.frame, horizontal);
            const factor = pinch.distance / currentDistance;
            const scaled = wheelWindow(pinch.window, entry.frame.whole, pinch.anchorAt, factor);
            const next = scaled === null
                ? null
                : narrowed(panWindow(scaled, (pinch.startShare - currentShare) * (scaled.to - scaled.from), entry.frame.whole.from, entry.frame.whole.to), entry.frame.whole);

            pinch.moved = true;
            this.dragged = true;
            entry.view = next;
            entry.follow = false;
            entry.moved = true;
            this.schedule(pinch.root);
            anchor(entry);
            return;
        }

        const scrub = this.scrub;

        if (scrub === null || scrub.pointerId !== id || this.drag !== null)
            return;

        const entry = this.charts.get(scrub.root);

        if (entry === undefined || entry.frame === null || this.states.isInert(scrub.root))
            return;

        const dx = Math.abs(domEvent.clientX - scrub.startX);
        const dy = Math.abs(domEvent.clientY - scrub.startY);
        const horizontal = isHorizontal(entry.model);
        const alongDelta = horizontal ? dy : dx;
        const crossDelta = horizontal ? dx : dy;

        if (!scrub.active) {
            if (crossDelta > DragSlack && crossDelta > alongDelta) {
                this.scrub = null;
                return;
            }

            if (alongDelta <= DragSlack)
                return;

            scrub.active = true;
        }

        this.scrubbed = true;
        this.dragged = true;
        this.showColumn(scrub.root, entry, domEvent, false);
    }

    private onTouchUp(domEvent: Event, cancelled: boolean): void {
        if (!isFinger(domEvent) || !(domEvent instanceof PointerEvent))
            return;

        const id = pointerIdOf(domEvent);

        this.touches.delete(id);

        if (this.pinch !== null && this.pinch.fingers.includes(id)) {
            const finished = this.pinch;

            this.pinch = null;
            this.dragged = true;

            if (!cancelled && finished.moved)
                this.send(finished.root);
        }

        if (this.scrub !== null && this.scrub.pointerId === id) {
            if (cancelled && this.scrub.active)
                this.closeShared();

            this.scrub = null;
        }

        if (this.touches.size === 0 && this.scrub === null)
            this.stopTouch?.();
    }

    /**
     * Two presses give the whole of the data back, and are never a point's command; on a chart already showing the whole, they
     * change nothing and say nothing.
     */
    private onReset(domEvent: Event): void {
        const found = this.zoomable(domEvent);

        if (found === null)
            return;

        this.pointPress.cancel();

        if (shownWindow(found.entry.view, found.frame.whole) === null)
            return;

        found.entry.view = null;
        found.entry.anchored = true;
        found.entry.follow = false;
        found.entry.moved = true;
        this.schedule(found.root);
        this.send(found.root);
    }

    /**
     * The series and the bar being read stay forward and the rest go back, on every plot: a series' group, a band in its own layer
     * outside the group, or a legend entry names a series by key; a bar comes forward over every other, ones stacked in its column
     * among them. Marked here rather than by a `:hover` the stylesheet reads through a `:has()`, which re-checked the page on every
     * move, and only when either changed, so a move inside one line or one bar walks nothing.
     */
    private onReadingHover(domEvent: Event): void {
        if (!(domEvent.target instanceof Element) || isFinger(domEvent))
            return;

        const root = domEvent.target.closest<HTMLElement>(RootSelector);
        const entry = root === null ? undefined : this.charts.get(root);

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
    private onSectorHover(domEvent: Event): void {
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
    private onTap(domEvent: Event): void {
        this.fingerTap = isFinger(domEvent);

        if (!this.fingerTap)
            return;

        const target = this.dragged ? null : this.answering(domEvent.target);
        const root = target?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.charts.get(root);

        if (!this.scrubbed)
            this.closeShared();

        this.scrubbed = false;

        if (this.tapped !== null && this.tapped !== root)
            this.letGo(this.tapped);

        this.tapped = entry === undefined ? null : root;

        if (entry !== undefined)
            readAt(entry, target);
    }

    private letGo(root: HTMLElement): void {
        const entry = this.charts.get(root);

        if (entry !== undefined)
            readAt(entry, null);
    }

    /** A finger that turned into the page's scroll was no tap: what the last tap read lets go, as its words did at the press. */
    private onTapCancel(domEvent: Event): void {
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
    private onTapWords(domEvent: Event): void {
        const finger = this.fingerTap;

        this.fingerTap = false;

        // A click no pointer made (count none) is a key's, which reads nothing.
        if (!finger || !(domEvent instanceof MouseEvent) || domEvent.detail === 0)
            return;

        const target = this.answering(domEvent.target);
        const root = target?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.charts.get(root);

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
    private onPress(domEvent: Event): void {
        if (domEvent.defaultPrevented || this.answering(domEvent.target) === null || !(domEvent.target instanceof Element))
            return;

        if (this.onLegendPress(domEvent))
            return;

        // The press that ends a drag is the drag's, not the point's underneath it.
        if (this.dragged) {
            this.dragged = false;
            return;
        }

        const point = domEvent.target.closest<Element>(PointSelector);
        const root = point?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.charts.get(root);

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

        const entry = this.charts.get(root);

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

        this.schedule(root);

        return true;
    }
}

/** The window as the chart's value reads it: the two ends the engine wrote, or none at all. */
export function readChartWindow(element: Element): unknown {
    const text = element.getAttribute(ChartAttributes.window);

    if (text === null || text.length === 0)
        return null;

    return safeParse(text);
}

/** The two ends of a window as the server sent them, whether as an object or as its text. */
function readWindowValue(value: unknown): Span | null {
    const source = typeof value === "string" && value.length > 0 ? safeParse(value) : value;

    if (source === null || typeof source !== "object")
        return null;

    const from = (source as { from?: unknown }).from;
    const to = (source as { to?: unknown }).to;

    return typeof from === "number" && typeof to === "number" && Number.isFinite(from) && Number.isFinite(to) && to > from ? { from, to } : null;
}

function safeParse(text: string): unknown {
    try {
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}

/** Whether a place on the canvas lies on the plot itself, not in the gutters its axes' labels stand in. */
function withinPlot(frame: ChartFrame, x: number, y: number): boolean {
    const plot = frame.plot;

    return x >= plot.left && x <= plot.left + plot.width && y >= plot.top && y <= plot.top + plot.height;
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

/**
 * Whether the window now stands at the far end of the data, as of the last draw: it reaches the newest point, not the axis's rounded
 * end past it, so a window ending at the newest point — the last ten minutes — follows. A window left there follows a point arriving
 * past it; one moved back stays put, so the viewer can read an older stretch while data keeps growing.
 */
function anchor(entry: ChartEntry): void {
    const frame = entry.frame;
    const shown = frame === null ? null : shownWindow(entry.view, frame.whole);

    entry.anchored = frame === null || shown === null || frame.newest === null || shown.to >= frame.newest - (frame.whole.to - frame.whole.from) * 1e-6;
}

/**
 * The window as a draw shows it, which is what a gesture moves and what stands at the far end or not: one kept wider than the data,
 * for the data to grow into, shows the whole, and a window covering the whole is none.
 */
function shownWindow(view: Span | null, whole: Span): Span | null {
    return view === null ? null : narrowed(clampWindow(view, whole.from, whole.to), whole);
}

/** Where a pointer stands along the band axis of the plot, from none of it to all of it. */
function share(domEvent: MouseEvent, frame: ChartFrame, horizontal: boolean): number {
    return shareAt(domEvent.clientX, domEvent.clientY, frame, horizontal);
}

function shareAt(clientX: number, clientY: number, frame: ChartFrame, horizontal: boolean): number {
    const length = horizontal ? frame.plot.height : frame.plot.width;

    if (length <= 0)
        return 0.5;

    const box = frame.canvas.getBoundingClientRect();
    const start = horizontal ? box.top + frame.plot.top : box.left + frame.plot.left;
    const at = horizontal ? clientY : clientX;

    return Math.min(Math.max((at - start) / length, 0), 1);
}

function pointerIdOf(domEvent: PointerEvent): number {
    return typeof domEvent.pointerId === "number" ? domEvent.pointerId : 0;
}

/** The pointer's place along the band axis: across the page, or down it where the chart lies on its side. */
function along(domEvent: MouseEvent, horizontal: boolean): number {
    return horizontal ? domEvent.clientY : domEvent.clientX;
}

function measure(root: HTMLElement): { width: number; height: number } {
    const canvas = root.querySelector<SVGSVGElement>(CanvasSelector);

    if (canvas === null)
        return { width: 0, height: 0 };

    const box = canvas.getBoundingClientRect();

    return { width: Math.round(box.width), height: Math.round(box.height) };
}

/** Whether a pointer event is a finger's, which has no hover to read by. */
function isFinger(domEvent: Event): boolean {
    return domEvent instanceof PointerEvent && domEvent.pointerType === "touch";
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
