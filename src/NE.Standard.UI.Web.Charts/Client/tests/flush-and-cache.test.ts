// Verifies Charts label width caching across resizes + font invalidation, two-phase `ChartEngine.flush()` geometry-read-before-SVG-write
// ordering across sibling charts, and `observeComponents` internal childList filtering.

import assert from "node:assert/strict";
import test from "node:test";

import type { PluginEngineContext, SubtreeObserverInit } from "ne-standard-ui";
import type { ChartModel } from "../src/chart-model.ts";
import { ChartAttributes, ChartClasses } from "../src/chart-names.ts";
import type { ChartRow } from "../src/chart-rows.ts";
import { readNumber } from "./framework-numbers.ts";
import { element, installStubDom, real, resetStubDom, StubElement, stubDocument } from "./stub-dom.ts";

const frames: (() => void)[] = [];
const resizeHandlers = new Map<StubElement, () => void>();
let currentFontSize = "11px";

installStubDom();
Object.assign(globalThis, {
    Element: StubElement,
    MouseEvent: class { public readonly target: unknown = null; },
    PointerEvent: class { public readonly target: unknown = null; },
    WheelEvent: class { public readonly target: unknown = null; },
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
    window: {
        setTimeout: () => 1,
        clearTimeout: () => {},
        addEventListener: () => {},
        removeEventListener: () => {}
    }
});

const { drawChart } = await import("../src/chart-draw.ts");
const { ChartEngine } = await import("../src/chart-engine.ts");

type State = Parameters<typeof drawChart>[0];
type Formatting = Parameters<typeof drawChart>[1];

const axis = { kind: "Linear", min: null, max: null, format: null, grid: true, ticks: 5, translate: false, caption: null } as const;
const baseModel: ChartModel = {
    kind: "line",
    x: axis,
    y: axis,
    series: [{ key: "value", caption: "value", valuePath: "Value", sizePath: null, color: null, stepped: null, smooth: null, markers: null }],
    xPath: "X",
    seriesPath: null,
    translateSeriesNames: false,
    valuePath: null,
    legend: "None",
    hideEmptySeries: false,
    tooltip: false,
    stepped: false,
    smooth: false,
    markers: false,
    stacked: false,
    sharedTooltip: false,
    zoomable: false,
    followLatest: false,
    orientation: "Vertical",
    bare: false,
    donut: 0,
    legendValues: false,
    remainderCaption: null
};

const formatting = {
    numbers: { parseInvariant: readNumber, readCulture: () => ({}), format: (value: number) => String(value) },
    temporal: { parse: () => null, readCulture: () => ({}), format: () => "" },
    colors: { count: () => 8, color: () => "red" },
    strings: { text: (key: string) => key, format: (key: string) => key, resolveText: (t: string) => t, resolve: (t: string) => t },
    names: { tooltip: "data-tooltip", eventBoundary: "data-ui-event-boundary", buttonClass: "ui-button", ghostButtonClass: "ui-button--ghost", smallButtonClass: "ui-button--sm" },
    focusReturn: () => null,
    ensureId: (_target: Element, prefix: string) => `${prefix}-1`,
    escape: (text: string) => text
} as unknown as Formatting;

test("cached label widths avoid re-measuring unchanged tick strings across resizes and invalidate when computed font changes", () => {
    resetStubDom();
    currentFontSize = "11px";

    let measuredSpans = 0;
    const originalMeasure = StubElement.prototype.getComputedTextLength;
    const previousComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;

    StubElement.prototype.getComputedTextLength = function (this: StubElement): number {
        measuredSpans++;
        return originalMeasure.call(this);
    };
    Object.assign(globalThis, {
        getComputedStyle: () => ({
            fontStyle: "normal",
            fontVariant: "normal",
            fontWeight: "400",
            fontSize: currentFontSize,
            fontFamily: "Inter, sans-serif",
            letterSpacing: "normal",
            fontFeatureSettings: "",
            fontVariantNumeric: ""
        })
    });

    try {
        const root = element("div", ChartClasses.root, {}, stubDocument.body);
        const canvas = element("svg", ChartClasses.canvas, {}, element("div", ChartClasses.area, {}, root));
        let boxWidth = 400;

        Object.assign(canvas, { getBoundingClientRect: () => ({ width: boxWidth, height: 220 }) });

        const rows: ChartRow[] = [1, 2, 3, 4].map(x => ({ key: `r${x}`, x: String(x), values: [x * 25], series: null, sizes: [] }));
        const state: State = {
            root: real(root),
            model: baseModel,
            rows,
            hidden: new Set(),
            view: null,
            follow: false,
            width: 0,
            height: 0,
            clip: null,
            labelWidths: new Map(),
            labelFont: ""
        };

        drawChart(state, formatting);
        const firstPassMeasures = measuredSpans;

        assert.ok(firstPassMeasures > 0, "first draw measured uncached axis tick labels");

        // Resize across 5 widths with identical font: 0 additional text measurements.
        for (const nextWidth of [440, 480, 520, 560, 600]) {
            boxWidth = nextWidth;
            drawChart(state, formatting);
        }

        assert.equal(measuredSpans, firstPassMeasures, "resize steps hit cached label widths without re-measuring");

        // Computed font size changes: cache invalidates and measures once under the new font.
        currentFontSize = "13px";
        drawChart(state, formatting);
        assert.equal(measuredSpans, firstPassMeasures * 2, "font change invalidated cached label widths and re-measured once");
    }
    finally {
        StubElement.prototype.getComputedTextLength = originalMeasure;
        if (previousComputedStyle === undefined)
            delete (globalThis as Record<string, unknown>).getComputedStyle;
        else
            Object.assign(globalThis, { getComputedStyle: previousComputedStyle });
    }
});

test("ChartEngine.flush reads all dirty chart boxes before replacing any SVG children, and observeComponents ignores internal childList edits", () => {
    resetStubDom();
    frames.length = 0;
    resizeHandlers.clear();

    const page = element("div", "", {}, stubDocument.body);
    const events: string[] = [];
    let observedInit: SubtreeObserverInit | null = null;

    const makeChart = (name: string, initialWidth: number): { chart: StubElement; canvas: StubElement; setWidth: (next: number) => void } => {
        const rowsJson = JSON.stringify([{ key: "p1", x: 1, values: [10] }, { key: "p2", x: 2, values: [20] }]);
        const chart = element("div", ChartClasses.root, { [ChartAttributes.model]: JSON.stringify(baseModel), [ChartAttributes.rows]: rowsJson }, page);
        const canvas = element("svg", ChartClasses.canvas, {}, element("div", ChartClasses.area, {}, chart));
        let width = initialWidth;

        const baseReplace = canvas.replaceChildren.bind(canvas);
        canvas.replaceChildren = (...children: StubElement[]): void => {
            events.push(`write:${name}`);
            baseReplace(...children);
        };
        Object.assign(canvas, {
            getBoundingClientRect: () => {
                events.push(`read:${name}`);
                return { left: 0, top: 0, width, height: 200 };
            }
        });

        return {
            chart,
            canvas,
            setWidth: next => {
                width = next;
            }
        };
    };

    const c1 = makeChart("c1", 320);
    const c2 = makeChart("c2", 360);
    const c3 = makeChart("c3", 400);

    const context = {
        root: page,
        numbers: { parseInvariant: readNumber, readCulture: () => ({}), format: (value: number) => String(value) },
        temporal: { parse: () => null, readCulture: () => ({}), format: () => "" },
        strings: {
            text: (key: string) => key,
            format: (key: string) => key,
            resolveText: (text: string) => text,
            resolve: (words: string) => words,
            onChange: () => () => {}
        },
        names: { tooltip: "data-tooltip", eventBoundary: "data-ui-event-boundary", buttonClass: "ui-button", ghostButtonClass: "ui-button--ghost", smallButtonClass: "ui-button--sm" },
        popups: { focusReturn: () => null },
        dom: { ensureId: (_target: StubElement, prefix: string) => `${prefix}-1` },
        colors: { count: () => 8, color: () => "red" },
        tooltips: { escape: (text: string) => text, show: () => {}, hide: () => {} },
        states: { isInert: () => false },
        wheel: { pixels: () => ({ x: 0, y: 0 }), notch: 100 },
        observeSize: (target: StubElement, handler: () => void) => {
            resizeHandlers.set(target, handler);
            return () => resizeHandlers.delete(target);
        },
        rows: { readPath: (item: unknown, path: string) => (item as Record<string, unknown>)[path] },
        observeComponents: (_root: unknown, _selector: string, init: SubtreeObserverInit) => {
            observedInit = init;
            return { disconnect: () => {} };
        }
    } as unknown as PluginEngineContext;

    const engine = new ChartEngine(context);

    while (frames.length > 0)
        frames.shift()!();

    // Verify all 3 reads ran before all 3 SVG writes on initial batch flush.
    assert.deepEqual(events, ["read:c1", "read:c2", "read:c3", "write:c1", "write:c2", "write:c3"]);

    // Resize all 3 charts in one frame and confirm flush() separates all reads from all SVG writes on resize too.
    c1.setWidth(420);
    c2.setWidth(460);
    c3.setWidth(500);
    resizeHandlers.get(c1.chart)?.();
    resizeHandlers.get(c2.chart)?.();
    resizeHandlers.get(c3.chart)?.();
    assert.equal(frames.length, 1);

    events.length = 0;
    frames.shift()!();

    assert.deepEqual(events, ["read:c1", "read:c2", "read:c3", "write:c1", "write:c2", "write:c3"]);

    // Verify observeComponents filtering: addedOnly is true and internal childList mutations inside .ui-chart are ignored.
    const init = observedInit as SubtreeObserverInit | null;
    assert.ok(init !== null);
    assert.equal(init.addedOnly, true);
    assert.equal(init.ownAttributes, true);
    assert.equal(init.ignoreInside, true);

    engine.dispose();
});

test("ChartEngine invalidates cached labelWidths and schedules one redraw when document.fonts finishes loading a webfont", () => {
    resetStubDom();
    frames.length = 0;
    resizeHandlers.clear();

    const fontListeners = new Map<string, Set<() => void>>();
    const fakeFonts = {
        addEventListener: (type: string, listener: () => void) => {
            let set = fontListeners.get(type);
            if (set === undefined) {
                set = new Set();
                fontListeners.set(type, set);
            }
            set.add(listener);
        },
        removeEventListener: (type: string, listener: () => void) => {
            fontListeners.get(type)?.delete(listener);
        }
    };

    const previousFonts = (stubDocument as unknown as { fonts?: unknown }).fonts;
    Object.assign(stubDocument, { fonts: fakeFonts });

    let measuredSpans = 0;
    const originalMeasure = StubElement.prototype.getComputedTextLength;
    StubElement.prototype.getComputedTextLength = function (this: StubElement): number {
        measuredSpans++;
        return originalMeasure.call(this);
    };

    try {
        const page = element("div", "", {}, stubDocument.body);
        Object.assign(page, { ownerDocument: stubDocument });
        const boundedModel: ChartModel = { ...baseModel, x: { ...axis, min: 0, max: 10 }, y: { ...axis, min: 0, max: 100 } };
        const chart = element("div", ChartClasses.root, { [ChartAttributes.model]: JSON.stringify(boundedModel), [ChartAttributes.rows]: "[]" }, page);
        const canvas = element("svg", ChartClasses.canvas, {}, element("div", ChartClasses.area, {}, chart));

        Object.assign(canvas, { getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 200 }) });

        const context = {
            root: page,
            numbers: { parseInvariant: readNumber, readCulture: () => ({}), format: (value: number) => String(value) },
            temporal: { parse: () => null, readCulture: () => ({}), format: () => "" },
            strings: {
                text: (key: string) => key,
                format: (key: string) => key,
                resolveText: (text: string) => text,
                resolve: (words: string) => words,
                onChange: () => () => {}
            },
            names: { tooltip: "data-tooltip", eventBoundary: "data-ui-event-boundary", buttonClass: "ui-button", ghostButtonClass: "ui-button--ghost", smallButtonClass: "ui-button--sm" },
            popups: { focusReturn: () => null },
            dom: { ensureId: (_target: StubElement, prefix: string) => `${prefix}-1` },
            colors: { count: () => 8, color: () => "red" },
            tooltips: { escape: (text: string) => text, show: () => {}, hide: () => {} },
            states: { isInert: () => false },
            wheel: { pixels: () => ({ x: 0, y: 0 }), notch: 100 },
            observeSize: (target: StubElement, handler: () => void) => {
                resizeHandlers.set(target, handler);
                return () => resizeHandlers.delete(target);
            },
            rows: { readPath: (item: unknown, path: string) => (item as Record<string, unknown>)[path] },
            observeComponents: () => ({ disconnect: () => {} })
        } as unknown as PluginEngineContext;

        const engine = new ChartEngine(context);

        while (frames.length > 0)
            frames.shift()!();

        const firstMeasures = measuredSpans;
        assert.ok(firstMeasures > 0, "initial flush measured fallback font labels");

        // Fire `loadingdone` without changing CSS font-family string: cached widths must clear and re-measure on next frame.
        for (const listener of fontListeners.get("loadingdone") ?? [])
            listener();

        assert.equal(frames.length, 1, "webfont loadingdone scheduled one coalesced animation frame");
        frames.shift()!();
        assert.equal(measuredSpans, firstMeasures * 2, "webfont loadingdone invalidated labelWidths and re-measured once");

        engine.dispose();
        assert.equal(fontListeners.get("loadingdone")?.size ?? 0, 0, "dispose removed document.fonts loadingdone listener");
    }
    finally {
        StubElement.prototype.getComputedTextLength = originalMeasure;
        if (previousFonts === undefined)
            delete (stubDocument as unknown as { fonts?: unknown }).fonts;
        else
            Object.assign(stubDocument, { fonts: previousFonts });
    }
});
