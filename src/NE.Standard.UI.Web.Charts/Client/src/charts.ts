import "./styles/ui-charts.less";
import { ChartEngine, readChartWindow } from "./chart-engine.ts";
import { frameworkApi } from "./framework-api.ts";
import { ChartEvents, ChartOperations } from "./chart-names.ts";

const ChartComponentTypes: readonly string[] = [
    "charts.line",
    "charts.area",
    "charts.bar",
    "charts.pie",
    "charts.share-bar",
    "charts.spark",
    "charts.scatter",
    "charts.radar",
    "charts.gauge"
];

const api = frameworkApi();

// The window the viewer moved to is the chart's one writable value, written on a hidden element; a window the server pushes
// arrives through the runtime's DOM operation below.
api.registerValueReader({ kind: ChartOperations.window, read: readChartWindow });

// The viewer settled on a window: the value has reached the server by the time a command wired to this runs.
api.registerEvent(ChartEvents.windowChange, { settlesValue: true, ownTarget: true });

// A press on a point: the command's keys are the point's and its series', appended after any enclosing row keys.
api.registerEvent<CustomEvent<{ point: string; series: string }>>(ChartEvents.pointClick, {
    ownTarget: true,
    dynamicParameters: context => [...context.dynamicParameters, context.domEvent.detail?.point ?? "", context.domEvent.detail?.series ?? ""]
});

api.registerEngine(context => {
    const engine = new ChartEngine(context);

    // A chart takes its bound collection as values through the sink, including the initial reset and insert; no items host draws anything.
    context.collectionSinks.register({
        kind: ChartOperations.sink,
        handler: change => engine.applyChange(change)
    });

    context.domOperations.register({
        kind: ChartOperations.window,
        handler: op => engine.applyWindow(op.target, op.value, op.local)
    });

    context.domOperations.register({
        kind: ChartOperations.canvasName,
        handler: op => engine.applyCanvasName(op.target, op.value)
    });

    // A share bar's total is read at every draw off its root; a bound one's push writes it there and draws the bar again.
    context.domOperations.register({
        kind: ChartOperations.total,
        handler: op => engine.applyTotal(op.target, op.value)
    });

    // A gauge's arc is the stylesheet's own work; its reading is written here, in the page's culture and the page's words.
    context.domOperations.register({
        kind: ChartOperations.gaugeValue,
        handler: op => engine.applyGaugeValue(op.target, op.value)
    });

    return engine;
}, { componentTypes: ChartComponentTypes });
