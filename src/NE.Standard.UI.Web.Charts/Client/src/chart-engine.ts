// Runs every chart on the page: re-draws it at its real size, takes its collection through the sink, and coordinates viewer
// zoom, pan, hover, tooltip and legend interactions.

import type { CollectionChange, ComponentStates, ObserveSize, PluginEngineContext } from "ne-standard-ui";
import { drawChartBatch, syncCanvasFallbackLabel } from "./chart-draw.ts";
import type { ChartFormatting } from "./chart-draw.ts";
import { applyGaugeValue, rewriteGauges } from "./chart-gauge.ts";
import { ChartGestures, anchor } from "./chart-gestures.ts";
import type { ChartGestureHost } from "./chart-gestures.ts";
import { readModel, translateModel } from "./chart-model.ts";
import { ChartAttributes, ChartClasses, ChartEvents } from "./chart-names.ts";
import { ChartReading } from "./chart-reading.ts";
import type { ChartEntry, ChartReadingHost } from "./chart-reading.ts";
import { applyChange, readSlots, reprojectSlots, rowsOf } from "./chart-rows.ts";
import type { RawChartSlot } from "./chart-rows.ts";
import { sameWindow } from "./chart-wheel.ts";
import type { Span } from "./chart-window.ts";

const RootSelector = `.${ChartClasses.root}`;
const CanvasSelector = `.${ChartClasses.canvas}`;
const WindowSelector = `.${ChartClasses.window}`;
/** How long after the last notch of the wheel the window is sent; a drag sends its own on the release. */
const SettleDelay = 250;

export class ChartEngine {
    private readonly charts = new WeakMap<HTMLElement, ChartEntry>();
    /** The charts watching their size, so one the page let go of releases its watch even while it measured nothing. */
    private readonly watched = new Set<HTMLElement>();
    private readonly formatting: ChartFormatting;
    private readonly states: ComponentStates;
    private readonly observeSize: ObserveSize;
    private readonly readPath: (item: unknown, path: string) => unknown;
    private readonly reading: ChartReading;
    private readonly gestures: ChartGestures;
    /** The charts waiting to be drawn at the next frame: a burst of changes, a drag's moves and a wheel's notches draw once. */
    private readonly dirty = new Set<HTMLElement>();
    private frameRequested = false;
    private animationFrame: number | null = null;
    private disposed = false;
    /** The wheel's own settling, per chart: the timer its window waits on before it is sent. */
    private readonly settling = new Map<HTMLElement, number>();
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
        this.states = context.states;
        this.observeSize = context.observeSize;
        this.readPath = context.rows.readPath;

        let gestures: ChartGestures;
        const readingHost: ChartReadingHost = {
            entryOf: chartRoot => this.charts.get(chartRoot),
            schedule: chartRoot => this.schedule(chartRoot),
            isDragged: () => gestures.isDragged(),
            consumeDragged: () => gestures.consumeDragged(),
            consumeScrubbed: () => gestures.consumeScrubbed()
        };
        const reading = new ChartReading(readingHost, context.tooltips, context.states, context.names.tooltip);
        const gestureHost: ChartGestureHost = {
            entryOf: chartRoot => this.charts.get(chartRoot),
            schedule: chartRoot => this.schedule(chartRoot),
            settle: chartRoot => this.settle(chartRoot),
            send: chartRoot => this.send(chartRoot),
            showColumn: (chartRoot, entry, pointer, delay) => reading.showColumn(chartRoot, entry, pointer, delay),
            closeShared: () => reading.closeShared(),
            cancelPointPress: () => reading.cancelPointPress()
        };

        gestures = new ChartGestures(gestureHost, context.states, context.wheel);
        this.reading = reading;
        this.gestures = gestures;

        for (const chart of root.querySelectorAll<HTMLElement>(RootSelector))
            this.adopt(chart);

        // The charts a navigation brings, and a chart the server rendered again: its model and its rows are attributes of the root;
        // internal SVG and legend childList edits inside a chart root are ignored so redraws never self-trigger.
        this.observer = context.observeComponents(root, RootSelector, {
            childList: true,
            addedOnly: true,
            attributeFilter: [ChartAttributes.model, ChartAttributes.rows],
            ownAttributes: true,
            ignoreInside: true,
            removed: () => this.prune()
        }, charts => {
            for (const chart of charts)
                this.onMutated(chart);
        }) ?? null;

        // A caption is the author's words, translated off the model: a language switch translates it again and draws every chart and
        // gauge anew.
        const stopStrings = context.strings.onChange(() => this.wordsChanged(root));

        if (typeof stopStrings === "function")
            this.cleanups.push(stopStrings);

        const stopInert = context.states.observeInert?.(root, RootSelector, () => this.inertChanged());

        if (typeof stopInert === "function")
            this.cleanups.push(stopInert);

        // A downloadable webfont finishing after the first frame keeps the same CSS `font-family` string while changing glyph widths.
        const ownerDoc = "fonts" in root ? root : root.ownerDocument ?? (typeof document !== "undefined" ? document : null);
        const fonts = (ownerDoc as { fonts?: EventTarget } | null)?.fonts;

        if (fonts !== null && fonts !== undefined && typeof fonts.addEventListener === "function") {
            const onFontsLoaded = (): void => this.fontsChanged();

            fonts.addEventListener("loadingdone", onFontsLoaded);
            this.cleanups.push(() => fonts.removeEventListener?.("loadingdone", onFontsLoaded));
        }

        const listen = (type: string, listener: EventListener, options: boolean | AddEventListenerOptions = true): void => {
            root.addEventListener(type, listener, options);
            this.cleanups.push(() => root.removeEventListener?.(type, listener, options));
        };

        listen("click", domEvent => this.reading.onPress(domEvent));
        listen("pointerover", domEvent => this.reading.onReadingHover(domEvent));
        listen("pointerout", domEvent => this.reading.onReadingHover(domEvent));
        listen("pointerover", domEvent => this.reading.onSectorHover(domEvent));
        listen("pointerout", domEvent => this.reading.onSectorHover(domEvent));

        // Only a chart the author made zoomable answers the wheel and the drag, so a page still scrolls under the rest.
        listen("wheel", domEvent => this.gestures.onWheel(domEvent), { capture: true, passive: false });
        listen("pointerdown", domEvent => this.gestures.onDragStart(domEvent));
        listen("pointerdown", domEvent => this.gestures.onTouchDown(domEvent));
        listen("dblclick", domEvent => this.gestures.onReset(domEvent));

        // One tooltip for every series at an x: the browser shows the words, the framework places them by the pointer. A chart
        // with no columns is left alone.
        listen("pointermove", domEvent => this.reading.onSharedTooltip(domEvent));
        listen("pointerout", domEvent => this.reading.onSharedTooltip(domEvent));

        // A finger has no hover, and its pointerout comes with the release: a tap reads what it lands on as a hover does — the rest go
        // back, its words show — until the next tap elsewhere. The words wait for the click, after the framework's tooltip has
        // answered the press and the release.
        listen("pointerup", domEvent => this.reading.onTap(domEvent));
        listen("pointercancel", domEvent => this.reading.onTapCancel(domEvent));
        listen("click", domEvent => this.reading.onTapWords(domEvent));
    }

    private inertChanged(): void {
        for (const chart of this.watched) {
            if (!chart.isConnected || !this.states.isInert(chart))
                continue;

            const entry = this.charts.get(chart);

            this.cancelSettling(chart);
            this.gestures.releaseChart(chart);

            if (entry !== undefined) {
                entry.moved = false;
                this.reading.releaseChart(chart, entry);
            }
        }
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

    private fontsChanged(): void {
        for (const chart of this.watched) {
            if (!chart.isConnected)
                continue;

            const entry = this.charts.get(chart);

            if (entry === undefined)
                continue;

            const hasSideLegend = entry.model.legend === "Start" || entry.model.legend === "End";

            if (entry.labelWidths.size > 0 || hasSideLegend) {
                entry.labelWidths.clear();
                this.schedule(chart);
            }
        }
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
            bar: existing?.bar ?? null,
            labelWidths: existing?.labelWidths ?? new Map<string, number>(),
            labelFont: existing?.labelFont ?? ""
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

        const entries: ChartEntry[] = [];
        const snapshots = new Map<ChartEntry, { readonly view: Span | null; readonly first: boolean }>();

        for (const root of roots) {
            const entry = this.charts.get(root);

            if (entry === undefined || !root.isConnected)
                continue;

            entries.push(entry);
            snapshots.set(entry, { view: entry.view, first: entry.frame === null });
        }

        if (entries.length === 0)
            return;

        // Two-phase batch draw: all geometry and font reads finish across every dirty chart before any SVG canvas is replaced.
        // One chart that fails leaves its last frame and is reported; the rest of the frame's charts still draw.
        drawChartBatch(
            entries,
            this.formatting,
            (entry, frame) => {
                const snapshot = snapshots.get(entry);

                entry.frame = frame;

                if (entry.width >= 2 && entry.height >= 2)
                    entry.needsDraw = false;

                // The canvas is new, and the pointer that stood on a series or a bar of the old one has not moved to say so again.
                this.reading.redrawn(entry.root, entry);

                // A window the chart was first drawn at on an older stretch stays there; only one at the far end follows the data.
                if (snapshot?.first === true)
                    anchor(entry);

                // The window slid along with the data, diverging from what the controller holds; settling coalesces a burst of readings
                // into one message.
                if (snapshot !== undefined && !sameWindow(entry.view, snapshot.view))
                    this.settle(entry.root);
            },
            (entry, error) => {
                console.error("NE.Standard.UI.Web.Charts: a chart could not be drawn; its last frame stands.", entry.root, error);
            }
        );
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

        this.reading.dispose();
        this.gestures.dispose();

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
        this.reading.releaseChart(root);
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

    /**
     * The window settled on, sent as the chart's own value. A wheel waits a moment after each notch before sending; a drag sends on
     * release; a slide following the data waits as a wheel does.
     */
    private settle(root: HTMLElement): void {
        this.cancelSettling(root);
        this.settling.set(root, window.setTimeout(() => this.send(root), SettleDelay));
    }

    private cancelSettling(root: HTMLElement): void {
        const pending = this.settling.get(root);

        if (pending === undefined)
            return;

        window.clearTimeout(pending);
        this.settling.delete(root);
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

    /** Updates the chart canvas's authored `aria-label`, restoring the series or default chart label when pushed blank. */
    public applyCanvasName(target: Element, value: unknown): void {
        const root = target.closest<HTMLElement>(RootSelector);
        const text = typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);

        if (text.trim().length > 0) {
            root?.setAttribute(ChartAttributes.named, "");

            if (target.getAttribute("aria-label") !== text)
                target.setAttribute("aria-label", text);

            return;
        }

        const hadNamed = root?.hasAttribute(ChartAttributes.named) === true;

        root?.removeAttribute(ChartAttributes.named);

        if (!hadNamed && (target.getAttribute("aria-label") ?? "").trim().length > 0)
            return;

        target.removeAttribute("aria-label");

        const entry = root === null ? null : this.resolve(root);

        if (entry !== null)
            syncCanvasFallbackLabel(entry, target as SVGSVGElement, this.formatting);
    }

    /** A gauge's arc is the stylesheet's own work; its reading is written here, in the page's culture and the page's words. */
    public applyGaugeValue(target: Element, value: unknown): void {
        applyGaugeValue(target, value, this.formatting);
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

function measure(root: HTMLElement): { width: number; height: number } {
    const canvas = root.querySelector<SVGSVGElement>(CanvasSelector);

    if (canvas === null)
        return { width: 0, height: 0 };

    const box = canvas.getBoundingClientRect();

    return { width: Math.round(box.width), height: Math.round(box.height) };
}
