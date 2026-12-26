// Regression test for GitHub Issue #315: a chart inside an inactive tab inside a dialog stays live even when the initial
// collection sink updates arrive before `MutationObserver` adopts the freshly mounted dialog node.

import assert from "node:assert/strict";
import test from "node:test";

import type { PluginEngineContext } from "ne-standard-ui";
import type { ChartModel } from "../src/chart-model.ts";
import { ChartAttributes, ChartClasses, ClientNames } from "../src/chart-names.ts";
import { readLabelFont } from "../src/chart-draw-radial.ts";
import { readNumber } from "./framework-numbers.ts";
import { element, installStubDom, real, resetStubDom, StubElement, stubDocument } from "./stub-dom.ts";

const frames: (() => void)[] = [];
let resizeHandler: (() => void) | null = null;
let observeSizeCalls = 0;

let mutatedHandler: ((charts: Iterable<StubElement>) => void) | null = null;

function invokeResize(): void {
    resizeHandler?.();
}

function invokeMutated(chart: StubElement): void {
    mutatedHandler?.([chart]);
}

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

const { ChartEngine } = await import("../src/chart-engine.ts");

const axis = { kind: "Linear", min: null, max: null, format: null, grid: true, ticks: 5, translate: false, caption: null } as const;
const model: ChartModel = {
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

test("a chart mounted in an inactive 0x0 tab populated via collection sink before MutationObserver redraws when revealed", () => {
    resetStubDom();
    frames.length = 0;
    resizeHandler = null;
    observeSizeCalls = 0;

    const page = element("div", "");
    const chart = element("div", ChartClasses.root, { [ChartAttributes.model]: JSON.stringify(model), [ChartAttributes.rows]: "[]" }, page);
    const canvas = element("svg", ChartClasses.canvas, {}, element("div", ChartClasses.area, {}, chart));

    let width = 0;
    let height = 0;
    const setMutated = (handler: ((charts: Iterable<StubElement>) => void) | null): void => {
        mutatedHandler = handler;
    };

    Object.assign(canvas, { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) });
    stubDocument.body.append(page);

    const context = {
        root: page,
        numbers: { parseInvariant: readNumber, readCulture: () => ({}), format: (value: number) => String(value) },
        temporal: { parse: () => null, readCulture: () => ({}) },
        strings: {
            text: (key: string) => key,
            format: (key: string) => key,
            resolveText: (text: string) => text,
            resolve: (words: string) => words,
            onChange: () => () => {}
        },
        names: { tooltip: "data-tooltip" },
        popups: { focusReturn: () => null },
        dom: { ensureId: (_target: StubElement, prefix: string) => `${prefix}-1` },
        colors: { count: () => 8, color: () => "red" },
        tooltips: { escape: (text: string) => text, show: () => {}, hide: () => {} },
        states: { isInert: () => false },
        wheel: { pixels: () => ({ x: 0, y: 0 }), notch: 100 },
        observeSize: (_target: StubElement, handler: () => void) => {
            observeSizeCalls++;
            resizeHandler = handler;

            return () => {};
        },
        rows: { readPath: (item: unknown, path: string) => (item as Record<string, unknown>)[path] },
        observeComponents: (_root: unknown, _selector: string, init: { readonly childList?: boolean }, handler?: (charts: Iterable<StubElement>) => void) => {
            if (init.childList === true)
                setMutated(handler ?? null);

            return { disconnect: () => {} };
        }
    } as unknown as PluginEngineContext;

    const engine = new ChartEngine(context);

    // Clear charts constructed during initial page scan? Here `chart` was in `page` when engine booted; simulate late dialog mount
    // by creating a fresh hidden chart right before sink updates arrive prior to MutationObserver.
    const lateChart = element("div", ChartClasses.root, { [ChartAttributes.model]: JSON.stringify(model), [ChartAttributes.rows]: "[]" }, page);
    const lateCanvas = element("svg", ChartClasses.canvas, {}, element("div", ChartClasses.area, {}, lateChart));

    element("text", ChartClasses.empty, {}, lateCanvas);
    Object.assign(lateCanvas, { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) });

    // Collection sink updates arrive synchronously BEFORE MutationObserver invokes mutated([lateChart]).
    engine.applyChange({ componentId: 1, dynamicParameters: [], component: real(lateChart), action: "Reset", items: [], moves: [] });
    engine.applyChange({
        componentId: 1,
        dynamicParameters: [],
        component: real(lateChart),
        action: "Insert",
        items: [
            { key: "p1", oldKey: null, index: 0, item: { X: 10, Value: 5 } },
            { key: "p2", oldKey: null, index: 1, item: { X: 20, Value: 8 } }
        ],
        moves: []
    });

    assert.equal(observeSizeCalls, 2, "applyChange attached the resize observer immediately for connected chart");

    // Microtask MutationObserver callback arrives afterwards.
    invokeMutated(lateChart);

    while (frames.length > 0)
        frames.shift()!();

    // Still 0x0 on inactive tab -> shows Nothing to draw.
    assert.notEqual(lateCanvas.querySelector(`.${ChartClasses.empty}`), null);

    // Tab activates: box grows from 0x0 to 480x240 and ResizeObserver notifies the engine.
    width = 480;
    height = 240;
    invokeResize();

    while (frames.length > 0)
        frames.shift()!();

    assert.equal(lateCanvas.querySelector(`.${ChartClasses.empty}`), null, "chart drew series once inactive tab gained size");
    assert.ok(lateCanvas.querySelectorAll(`[${ChartAttributes.series}]`).length > 0);

    // Same-size ResizeObserver notification on an empty chart (`needsDraw === false`) must not schedule a redraw loop.
    engine.applyChange({
        componentId: 1,
        dynamicParameters: [],
        component: real(lateChart),
        action: "Reset",
        items: [],
        moves: []
    });

    while (frames.length > 0)
        frames.shift()!();

    assert.notEqual(lateCanvas.querySelector(`.${ChartClasses.empty}`), null);
    invokeResize();
    assert.equal(frames.length, 0, "settled empty-slice chart ignores redundant same-size ResizeObserver ticks");
    engine.dispose();
});

test("hidden 0x0 side-legend pie chart avoids turnBeside/0px width until revealed, and redraws on fonts loadingdone", () => {
    resetStubDom();
    frames.length = 0;
    resizeHandler = null;

    let fontsLoadedListener: (() => void) | null = null;
    const pieModel: ChartModel = {
        ...model,
        kind: "pie",
        legend: "End",
        valuePath: "Value",
        xPath: "Name"
    };

    const page = Object.assign(element("div", ""), {
        fonts: {
            addEventListener: (type: string, handler: () => void) => {
                if (type === "loadingdone")
                    fontsLoadedListener = handler;
            },
            removeEventListener: () => {}
        }
    });
    const chart = Object.assign(
        element("div", ChartClasses.root, { [ChartAttributes.model]: JSON.stringify(pieModel), [ChartAttributes.rows]: JSON.stringify([{ Name: "North", Value: 12 }]) }, page),
        { clientWidth: 0 }
    );
    const areaEl = Object.assign(element("div", ChartClasses.area, {}, chart), { clientHeight: 0 });
    const canvas = element("svg", ChartClasses.canvas, {}, areaEl);
    let width = 0;
    let height = 0;

    Object.assign(canvas, { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) });
    stubDocument.body.append(page);

    const prevGetComputedStyle = (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
    Object.assign(globalThis, {
        getComputedStyle: () => ({ paddingLeft: "0px", paddingRight: "0px", columnGap: "8px", fontSize: "16px", fontVariant: "tabular-nums", fontVariantCaps: "normal" })
    });

    try {
        const context = {
            root: page,
            numbers: { parseInvariant: readNumber, readCulture: () => ({}), format: (value: number) => String(value) },
            temporal: { parse: () => null, readCulture: () => ({}) },
            strings: {
                text: (key: string) => key,
                format: (key: string) => key,
                resolveText: (text: string) => text,
                resolve: (words: string) => words,
                onChange: () => () => {}
            },
            names: { tooltip: "data-tooltip" },
            popups: { focusReturn: () => null },
            dom: { ensureId: (_target: StubElement, prefix: string) => `${prefix}-1` },
            colors: { count: () => 8, color: () => "red" },
            tooltips: { escape: (text: string) => text, show: () => {}, hide: () => {} },
            states: { isInert: () => false },
            wheel: { pixels: () => ({ x: 0, y: 0 }), notch: 100 },
            observeSize: (_target: StubElement, handler: () => void) => {
                resizeHandler = handler;
                return () => {};
            },
            rows: { readPath: (item: unknown, path: string) => (item as Record<string, unknown>)[path] },
            observeComponents: () => ({ disconnect: () => {} })
        } as unknown as PluginEngineContext;

        const engine = new ChartEngine(context);

        while (frames.length > 0)
            frames.shift()!();

        // While hidden at 0x0, turnBeside and 0px inline width must NOT be stamped.
        assert.equal(chart.classList.contains(ClientNames.turnBeside), false);
        assert.equal((areaEl.style as unknown as { width?: string }).width ?? "", "");

        // Reveal at 500x260: turnBeside fits 260px square beside legend.
        chart.clientWidth = 500;
        areaEl.clientHeight = 260;
        width = 260;
        height = 260;
        invokeResize();

        while (frames.length > 0)
            frames.shift()!();

        assert.equal(chart.classList.contains(ClientNames.turnBeside), true);
        assert.equal((areaEl.style as unknown as { width?: string }).width, "260px");

        // `document.fonts` `loadingdone` schedules a redraw even for a pie chart with empty `labelWidths`, re-evaluating side-legend fit.
        assert.equal(frames.length, 0);
        assert.notEqual(fontsLoadedListener, null);
        fontsLoadedListener!();
        assert.equal(frames.length, 1);

        engine.dispose();
    }
    finally {
        if (prevGetComputedStyle === undefined)
            delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
        else
            Object.assign(globalThis, { getComputedStyle: prevGetComputedStyle });
    }
});

test("readLabelFont emits CSS 2.1 fontVariantCaps in canvasFont instead of CSS Fonts 4 fontVariant keywords", () => {
    resetStubDom();

    const root = element("div", ChartClasses.root);
    const canvas = element("svg", ChartClasses.canvas, {}, root);
    const sample = element("text", ChartClasses.label, {}, canvas);
    const prevGetComputedStyle = (globalThis as { getComputedStyle?: unknown }).getComputedStyle;

    try {
        Object.assign(globalThis, {
            getComputedStyle: () => ({
                fontStyle: "normal",
                fontVariant: "tabular-nums",
                fontVariantCaps: "normal",
                fontVariantNumeric: "tabular-nums",
                fontFeatureSettings: "\"tnum\"",
                fontWeight: "500",
                fontSize: "11px",
                fontFamily: "Inter, sans-serif",
                letterSpacing: "normal"
            })
        });

        const tabular = readLabelFont(real<HTMLElement>(root), real<SVGSVGElement>(canvas));
        assert.notEqual(tabular, null);
        assert.equal(tabular!.canvasFont, "normal normal 500 11px Inter, sans-serif");
        assert.ok(tabular!.key.includes("tabular-nums"));

        Object.assign(globalThis, {
            getComputedStyle: () => ({
                fontStyle: "italic",
                fontVariant: "small-caps tabular-nums",
                fontVariantCaps: "small-caps",
                fontVariantNumeric: "tabular-nums",
                fontFeatureSettings: "",
                fontWeight: "600",
                fontSize: "12px",
                fontFamily: "Inter, sans-serif",
                letterSpacing: "0.5px"
            })
        });

        const smallCaps = readLabelFont(real<HTMLElement>(root), real<SVGSVGElement>(canvas));
        assert.notEqual(smallCaps, null);
        assert.equal(smallCaps!.canvasFont, "italic small-caps 600 12px Inter, sans-serif");
        assert.equal(smallCaps!.letterSpacing, "0.5px");
    }
    finally {
        sample.remove();
        if (prevGetComputedStyle === undefined)
            delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
        else
            Object.assign(globalThis, { getComputedStyle: prevGetComputedStyle });
    }
});
