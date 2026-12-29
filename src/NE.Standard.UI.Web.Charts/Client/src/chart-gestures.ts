// Wheel zoom, pointer drag-pan, two-finger pinch-zoom, one-finger column scrubbing, and double-click window reset for `ChartEngine`.

import type { ComponentStates, WheelReading } from "ne-standard-ui";
import type { ChartFrame } from "./chart-draw.ts";
import { isHorizontal } from "./chart-model.ts";
import { ChartClasses, ClientNames } from "./chart-names.ts";
import { isFinger, withinPlot } from "./chart-reading.ts";
import type { ChartEntry } from "./chart-reading.ts";
import { valueOf } from "./chart-ticks.ts";
import { narrowed, sameWindow, wheelWindow, zoomNotches } from "./chart-wheel.ts";
import { clampWindow, panWindow } from "./chart-window.ts";
import type { Span } from "./chart-window.ts";

const RootSelector = `.${ChartClasses.root}`;
const AreaSelector = `.${ChartClasses.area}`;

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

export type ChartGestureHost = {
    entryOf(root: HTMLElement): ChartEntry | undefined;
    schedule(root: HTMLElement): void;
    settle(root: HTMLElement): void;
    send(root: HTMLElement): void;
    showColumn(root: HTMLElement, entry: ChartEntry, pointer: MouseEvent, delay: boolean): boolean;
    closeShared(): void;
    cancelPointPress(): void;
};

export class ChartGestures {
    private readonly host: ChartGestureHost;
    private readonly states: ComponentStates;
    private readonly wheel: WheelReading;
    private drag: Drag | null = null;
    private stopDrag: (() => void) | null = null;
    private readonly touches = new Map<number, TouchPoint>();
    private pinch: Pinch | null = null;
    private scrub: Scrub | null = null;
    private scrubbed = false;
    private stopTouch: (() => void) | null = null;
    /** Whether the press that just ended moved the window, which is what keeps a drag from reading as a click on a point. */
    private dragged = false;

    public constructor(host: ChartGestureHost, states: ComponentStates, wheel: WheelReading) {
        this.host = host;
        this.states = states;
        this.wheel = wheel;
    }

    public isDragged(): boolean {
        return this.dragged;
    }

    public consumeDragged(): boolean {
        if (!this.dragged)
            return false;

        this.dragged = false;
        return true;
    }

    public consumeScrubbed(): boolean {
        const wasScrubbed = this.scrubbed;

        this.scrubbed = false;
        return wasScrubbed;
    }

    public releaseChart(root: HTMLElement): void {
        if (this.drag?.root === root) {
            this.stopDrag?.();
            root.classList.remove(ClientNames.dragging);
            this.drag = null;
            this.dragged = false;
        }

        for (const [id, touch] of [...this.touches]) {
            if (touch.root === root)
                this.touches.delete(id);
        }

        if (this.pinch?.root === root)
            this.pinch = null;

        if (this.scrub?.root === root) {
            this.scrub = null;
            this.scrubbed = false;
        }

        if (this.touches.size === 0 && this.pinch === null && this.scrub === null) {
            this.stopTouch?.();
            this.stopTouch = null;
        }
    }

    public dispose(): void {
        this.stopDrag?.();
        this.stopTouch?.();
        this.touches.clear();
        this.pinch = null;
        this.scrub = null;

        if (this.drag !== null) {
            this.drag.root.classList.remove(ClientNames.dragging);
            this.drag = null;
        }
    }

    /** The element an event landed on, where the chart it belongs to answers the reader: not disabled, loading or inert. */
    private answering(target: EventTarget | null): Element | null {
        return target instanceof Element && !this.states.isInert(target) ? target : null;
    }

    /** The chart under the pointer, where the viewer may move it and the pointer is on its plot, not the axes' gutters. */
    private zoomable(domEvent: Event): { root: HTMLElement; entry: ChartEntry; frame: ChartFrame } | null {
        const element = this.answering(domEvent.target);
        const root = element?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.host.entryOf(root);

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
    public onWheel(domEvent: Event): void {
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
        this.host.schedule(found.root);
        anchor(entry);
        this.host.settle(found.root);
    }

    /** A press on the plot takes the window in hand; what follows the pointer is the drag itself. */
    public onDragStart(domEvent: Event): void {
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
        const entry = drag === null ? undefined : this.host.entryOf(drag.root);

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
        this.host.schedule(drag.root);
        anchor(entry);
    }

    private onDragEnd(): void {
        // A press that moved is a drag, and the click that follows it is not a press on the point underneath.
        this.dragged = this.drag !== null && this.drag.moved > DragSlack;

        if (this.drag !== null) {
            this.drag.root.classList.remove(ClientNames.dragging);

            if (this.dragged)
                this.host.send(this.drag.root);
        }

        this.drag = null;
    }

    /** Tracks touch fingers for two-finger pinch-zoom on zoomable plots and one-finger column scrubbing on unpanned plots. */
    public onTouchDown(domEvent: Event): void {
        if (!isFinger(domEvent) || !(domEvent instanceof PointerEvent))
            return;

        const element = this.answering(domEvent.target);
        const root = element?.closest<HTMLElement>(RootSelector) ?? null;
        const entry = root === null ? undefined : this.host.entryOf(root);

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
                this.host.cancelPointPress();
                this.host.closeShared();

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
            const entry = this.host.entryOf(pinch.root);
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
            this.host.schedule(pinch.root);
            anchor(entry);
            return;
        }

        const scrub = this.scrub;

        if (scrub === null || scrub.pointerId !== id || this.drag !== null)
            return;

        const entry = this.host.entryOf(scrub.root);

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
        this.host.showColumn(scrub.root, entry, domEvent, false);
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
                this.host.send(finished.root);
        }

        if (this.scrub !== null && this.scrub.pointerId === id) {
            if (cancelled && this.scrub.active)
                this.host.closeShared();

            this.scrub = null;
        }

        if (this.touches.size === 0 && this.scrub === null)
            this.stopTouch?.();
    }

    /**
     * Two presses give the whole of the data back, and are never a point's command; on a chart already showing the whole, they
     * change nothing and say nothing.
     */
    public onReset(domEvent: Event): void {
        const found = this.zoomable(domEvent);

        if (found === null)
            return;

        this.host.cancelPointPress();

        if (shownWindow(found.entry.view, found.frame.whole) === null)
            return;

        found.entry.view = null;
        found.entry.anchored = true;
        found.entry.follow = false;
        found.entry.moved = true;
        this.host.schedule(found.root);
        this.host.send(found.root);
    }
}

/**
 * Whether the window now stands at the far end of the data, as of the last draw: it reaches the newest point, not the axis's rounded
 * end past it, so a window ending at the newest point — the last ten minutes — follows. A window left there follows a point arriving
 * past it; one moved back stays put, so the viewer can read an older stretch while data keeps growing.
 */
export function anchor(entry: ChartEntry): void {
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
