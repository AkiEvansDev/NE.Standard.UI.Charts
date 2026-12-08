// Regression test for GitHub Issue #315: a chart inside an inactive tab inside a dialog stays live even when the initial
// collection sink updates arrive before `MutationObserver` adopts the freshly mounted dialog node.

import assert from "node:assert/strict";
import test from "node:test";

import type { PluginEngineContext } from "ne-standard-ui";
import type { ChartModel } from "../src/chart-model.ts";
import { ChartAttributes, ChartClasses } from "../src/chart-names.ts";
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
