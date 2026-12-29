import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { EventRegistration } from "ne-standard-ui";
import { ChartEvents } from "../src/chart-names.ts";

registerHooks({
    load: (url, context, next) => url.endsWith(".less") ? { format: "module", source: "", shortCircuit: true } : next(url, context)
});

const registered = new Map<string, EventRegistration>();

Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
        NEStandardUI: {
            contractVersion: 5,
            registerEvent: (name: string, registration: EventRegistration = {}) => registered.set(name, registration),
            registerConverter: () => undefined,
            registerDomOperation: () => undefined,
            registerEffect: () => undefined,
            registerValueReader: () => undefined,
            registerCollectionSink: () => undefined,
            registerEngine: () => undefined
        }
    }
});

await import("../src/charts.ts");

test("chart windowChange and pointClick events declare ownTarget and preserve enclosing row dynamicParameters", () => {
    assert.equal(registered.get(ChartEvents.windowChange)?.ownTarget, true);
    assert.equal(registered.get(ChartEvents.pointClick)?.ownTarget, true);

    const keys = registered.get(ChartEvents.pointClick)?.dynamicParameters?.({
        domEvent: new CustomEvent(ChartEvents.pointClick, { detail: { point: "q1", series: "revenue" } }),
        component: null as unknown as Element,
        componentId: 22,
        dynamicParameters: ["dept-eng"]
    });

    assert.deepEqual(keys, ["dept-eng", "q1", "revenue"]);
});
