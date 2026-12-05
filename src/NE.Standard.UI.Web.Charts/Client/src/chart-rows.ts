// The rows a chart holds and their points, from the first frame and then the collection sink's patches; the port of `ChartDataReader`.

import { isLongForm } from "./chart-model.ts";
import { momentNumber } from "./chart-moment.ts";
import type { MomentParser } from "./chart-moment.ts";
import type { ChartModel, ChartSeries } from "./chart-model.ts";
import { ChartAttributes } from "./chart-names.ts";
import type { ChartPoint } from "./chart-path.ts";

/**
 * One row: its key, its x as text, and a value per series; with no x path the x is the row's place and nothing reads the text. An
 * item whose x is null holds none, and is no point, as the server's reader skips it.
 */
export type ChartRow = {
    readonly key: string;
    readonly x: string | null;
    readonly values: readonly (number | null)[];
    readonly series: string | null;
    /** A third value per series, where any series names where to read one; empty otherwise. */
    readonly sizes: readonly (number | null)[];
};

/** One series with the points the rows gave it; a series the data named and the author did not comes last, in the order it arrived. */
export type ChartSeriesData = {
    readonly series: ChartSeries;
    readonly index: number;
    readonly points: ChartPoint[];
    /** The points as they are drawn: the series' own, or the stack's running totals. The tooltip keeps reading `points`. */
    drawn: readonly ChartPoint[];
};

export type ChartData = {
    readonly series: ChartSeriesData[];
    readonly categories: readonly string[];
    readonly xMin: number;
    readonly xMax: number;
    readonly yMin: number;
    readonly yMax: number;
    readonly sizeMin: number;
    readonly sizeMax: number;
};

/** One item of a collection change, as the sink hands it over. */
export type ChartChangeItem = {
    readonly key: string | null;
    readonly oldKey: string | null;
    readonly index: number | null;
    readonly item: unknown;
};

/** A text read as a number as the server's invariant culture reads one — the framework's `numbers.parseInvariant`. */
export type NumberReader = (text: string) => number | null;

/** What an item holds in the list: its row, or null for an item that is none — a null, or one whose x the server could not read. */
export type ChartSlot = ChartRow | null;

/** Raw item kept beside a sink-patched slot so a model change can re-read paths without losing streamed points; undefined for first-frame slots. */
export type RawChartSlot = { readonly key: string; readonly item: unknown } | undefined;

/** A slot per item as the server drew them; an empty list where the attribute is missing or does not parse. */
export function readSlots(root: Element, readNumber: NumberReader): ChartSlot[] {
    const text = root.getAttribute(ChartAttributes.rows);

    if (text === null || text.length === 0)
        return [];

    try {
        const raw = JSON.parse(text) as unknown[];
        const slots: ChartSlot[] = [];

        for (const entry of raw) {
            if (!Array.isArray(entry)) {
                slots.push(null);
                continue;
            }

            const values = Array.isArray(entry[2]) ? (entry[2] as unknown[]).map(value => numberOf(value, readNumber)) : [];
            const sizes = Array.isArray(entry[4]) ? (entry[4] as unknown[]).map(value => numberOf(value, readNumber)) : [];
            // The series slot is there but empty on a wide row, which is what makes room for the sizes after it.
            const series = entry.length > 3 && entry[3] !== null && entry[3] !== undefined ? String(entry[3]) : null;

            slots.push({ key: String(entry[0] ?? ""), x: String(entry[1] ?? ""), values, series, sizes });
        }

        return slots;
    }
    catch {
        return [];
    }
}

/** The rows the slots hold, in their order: what is drawn. */
export function rowsOf(slots: readonly ChartSlot[]): ChartRow[] {
    const rows: ChartRow[] = [];

    for (const slot of slots) {
        if (slot !== null)
            rows.push(slot);
    }

    return rows;
}

/** A property read off an item — the framework's own rule, `rows.readPath` on the engine context; a test hands in a plain one. */
export type PathReader = (item: unknown, path: string) => unknown;

/** The row an item amounts to: its x, and its value for every series that reads one off it. */
export function rowFromItem(item: unknown, key: string, model: ChartModel, read: PathReader, readNumber: NumberReader): ChartRow {
    const raw = model.xPath === null ? null : read(item, model.xPath);
    const x = raw === null || raw === undefined ? null : textOf(raw);

    if (isLongForm(model)) {
        const series = textOf(read(item, model.seriesPath as string));
        const named = seriesOfKey(model, series);
        const path = named?.valuePath ?? model.valuePath;
        const sizePath = named?.sizePath ?? null;

        return {
            key,
            x,
            values: [path === null ? null : numberOf(read(item, path), readNumber)],
            series,
            sizes: sizePath === null ? [] : [numberOf(read(item, sizePath), readNumber)]
        };
    }

    const values: (number | null)[] = [];
    const sizes: (number | null)[] = [];
    let sized = false;

    for (const series of model.series) {
        const path = series.valuePath ?? model.valuePath;

        values.push(path === null ? null : numberOf(read(item, path), readNumber));
        sizes.push(series.sizePath === null ? null : numberOf(read(item, series.sizePath), readNumber));
        sized ||= series.sizePath !== null;
    }

    return { key, x, values, series: null, sizes: sized ? sizes : [] };
}

/**
 * The slots after a collection change; the same array, patched, so the caller keeps one list per chart. A slot per item, an empty one
 * included, keeps a change's index the item's place in the collection, which the rows alone lose past an item that is none.
 */
export function applyChange(
    slots: ChartSlot[],
    action: string,
    items: readonly ChartChangeItem[],
    moves: readonly { key: string | null; oldIndex: number | null; newIndex: number | null }[],
    model: ChartModel,
    read: PathReader,
    readNumber: NumberReader,
    parse?: MomentParser,
    rawSlots?: RawChartSlot[]
): void {
    if (action === "Reset") {
        slots.length = 0;

        if (rawSlots !== undefined)
            rawSlots.length = 0;

        return;
    }

    // Each key's index in `slots`, kept in sync so large Replace/Remove/Insert batches stay linear instead of scanning per item.
    const indexByKey = buildIndexByKey(slots);

    if (action === "Move") {
        for (const move of moves)
            moveSlot(slots, rawSlots, indexByKey, move.key, move.oldIndex, move.newIndex);

        return;
    }

    if (action === "Remove") {
        if (items.length > 1 && items.every(change => change.index === null)) {
            const removed = new Set<number>();

            for (const change of items) {
                const key = change.key ?? change.oldKey;
                const at = key !== null ? indexByKey.get(key) ?? -1 : -1;

                if (at >= 0) {
                    removed.add(at);
                    indexByKey.delete(key!);
                }
            }

            if (removed.size > 0)
                compactSlots(slots, rawSlots, removed);

            return;
        }

        for (const change of items) {
            const key = change.key ?? change.oldKey;
            const at = slotOf(slots, indexByKey, key, change.index);

            if (at >= 0) {
                forget(indexByKey, slots.splice(at, 1)[0]);
                rawSlots?.splice(at, 1);
                reindexFrom(slots, indexByKey, at);
            }
        }

        return;
    }

    for (const change of items) {
        const key = change.key ?? change.oldKey;
        const resolvedKey = change.key ?? key ?? "";
        const slot = slotFromItem(change.item, resolvedKey, model, read, readNumber, parse);
        const rawSlot: RawChartSlot = { key: resolvedKey, item: change.item };
        // A key the list already holds is that row, whichever action names it: an Insert of one must not draw the point twice. A
        // Replace of an item that was none takes its empty slot, which no key finds.
        const held = action === "Replace" ? slotOf(slots, indexByKey, change.oldKey ?? key, change.index) : slotOf(slots, indexByKey, key, null);

        if (held >= 0) {
            forget(indexByKey, slots[held]);
            slots[held] = slot;

            if (rawSlots !== undefined)
                rawSlots[held] = rawSlot;

            if (slot !== null)
                indexByKey.set(slot.key, held);
        }
        else if (change.index === null || change.index < 0 || change.index >= slots.length) {
            const at = slots.length;

            slots.push(slot);
            rawSlots?.push(rawSlot);

            if (slot !== null)
                indexByKey.set(slot.key, at);
        }
        else {
            slots.splice(change.index, 0, slot);
            rawSlots?.splice(change.index, 0, rawSlot);
            reindexFrom(slots, indexByKey, change.index);
        }
    }
}

/** Re-reads sink-patched slots against a new model while leaving first-frame attribute slots untouched. */
export function reprojectSlots(
    slots: ChartSlot[],
    rawSlots: readonly RawChartSlot[],
    model: ChartModel,
    read: PathReader,
    readNumber: NumberReader,
    parse?: MomentParser
): ChartSlot[] {
    for (let i = 0; i < slots.length; i++) {
        const raw = rawSlots[i];

        if (raw !== undefined)
            slots[i] = slotFromItem(raw.item, raw.key, model, read, readNumber, parse);
    }

    return slots;
}

/** What an item holds: its row, or none for a null item or one whose x path reads nothing, as the server's reader holds none. */
function slotFromItem(item: unknown, key: string, model: ChartModel, read: PathReader, readNumber: NumberReader, parse?: MomentParser): ChartSlot {
    if (item === null || item === undefined)
        return null;

    const row = rowFromItem(item, key, model, read, readNumber);

    return model.xPath !== null && (row.x === null || !hasX(row.x, model.x.kind, parse, readNumber)) ? null : row;
}

function hasX(text: string, kind: string, parse: MomentParser | undefined, readNumber: NumberReader): boolean {
    if (kind === "Category")
        return true;

    if (readNumber(text) !== null)
        return true;

    return kind === "Time" && (parse === undefined || parse(text) !== null);
}

function buildIndexByKey(slots: readonly ChartSlot[]): Map<string, number> {
    const indexByKey = new Map<string, number>();

    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];

        if (slot !== null)
            indexByKey.set(slot.key, i);
    }

    return indexByKey;
}

function reindexFrom(slots: readonly ChartSlot[], indexByKey: Map<string, number>, start: number): void {
    for (let i = start; i < slots.length; i++) {
        const slot = slots[i];

        if (slot !== null)
            indexByKey.set(slot.key, i);
    }
}

function compactSlots(slots: ChartSlot[], rawSlots: RawChartSlot[] | undefined, removed: ReadonlySet<number>): void {
    let write = 0;

    for (let read = 0; read < slots.length; read++) {
        if (!removed.has(read)) {
            if (rawSlots !== undefined)
                rawSlots[write] = rawSlots[read];

            slots[write++] = slots[read];
        }
    }

    slots.length = write;

    if (rawSlots !== undefined)
        rawSlots.length = write;
}

/** The slot of the row of that key, else the empty slot at that index — an item that was none has no key to find it by; -1 for neither. */
function slotOf(slots: readonly ChartSlot[], indexByKey: ReadonlyMap<string, number>, key: string | null, index: number | null): number {
    if (key !== null) {
        const found = indexByKey.get(key);

        if (found !== undefined)
            return found;
    }

    return index !== null && index >= 0 && index < slots.length && slots[index] === null ? index : -1;
}

function forget(indexByKey: Map<string, number>, slot: ChartSlot | undefined): void {
    if (slot !== null && slot !== undefined)
        indexByKey.delete(slot.key);
}

/** A slot taken by its row's key, or an empty one by its index, to where the source moved its item. */
function moveSlot(slots: ChartSlot[], rawSlots: RawChartSlot[] | undefined, indexByKey: Map<string, number>, key: string | null, oldIndex: number | null, newIndex: number | null): void {
    const from = slotOf(slots, indexByKey, key, oldIndex);

    if (from < 0)
        return;

    const [slot] = slots.splice(from, 1);
    const to = newIndex === null || newIndex < 0 || newIndex > slots.length ? slots.length : newIndex;

    slots.splice(to, 0, slot);

    if (rawSlots !== undefined) {
        const [raw] = rawSlots.splice(from, 1);

        rawSlots.splice(to, 0, raw);
    }

    reindexFrom(slots, indexByKey, Math.min(from, to));
}

/** The rows as points: a series per key, the names a category axis met, and how far the data reaches on either axis. */
export function buildData(rows: readonly ChartRow[], model: ChartModel, parse: MomentParser, readNumber: NumberReader): ChartData {
    const categories = new Map<string, number>();
    const series: ChartSeriesData[] = model.series.map((entry, index) => ({ series: entry, index, points: [], drawn: [] }));
    const long = isLongForm(model);
    // A logarithmic axis has no place for zero or below: such an x is no point and such a value a gap, so neither reaches a range.
    const logarithmicX = model.x.kind === "Logarithmic";
    const logarithmicY = model.y.kind === "Logarithmic";
    const x = emptyExtent();
    const y = emptyExtent();
    const size = emptyExtent();

    for (let place = 0; place < rows.length; place++) {
        const row = rows[place];
        // With no x path the server numbered the rows by their place, and a patch keeps that: a row inserted or removed moves the
        // ones after it, as a render would.
        const at = model.xPath === null ? placeNumber(place, model.x.kind, categories) : row.x === null ? null : xNumber(row.x, model.x.kind, categories, parse, readNumber);

        // A row whose x cannot be read is no point at all, rather than a point at zero.
        if (at === null || (logarithmicX && at <= 0))
            continue;

        extend(x, at);

        if (long) {
            const target = resolveSeries(series, row.series ?? "");

            addPoint(target, row, at, placed(row.values.length > 0 ? row.values[0] : null, logarithmicY), row.sizes.length > 0 ? row.sizes[0] : null, y, size);
            continue;
        }

        for (let i = 0; i < series.length; i++)
            addPoint(series[i], row, at, placed(i < row.values.length ? row.values[i] : null, logarithmicY), i < row.sizes.length ? row.sizes[i] : null, y, size);
    }

    // Until a stack says otherwise, a series is drawn from its own points.
    for (const entry of series)
        entry.drawn = entry.points;

    return { series, categories: [...categories.keys()], xMin: x.min, xMax: x.max, yMin: y.min, yMax: y.max, sizeMin: size.min, sizeMax: size.max };
}

/** The value as the y axis places it: none at zero or below on a logarithmic one. */
function placed(value: number | null, logarithmic: boolean): number | null {
    return logarithmic && value !== null && value <= 0 ? null : value;
}

/** One point onto its series, and the value and the size, where the row has them, into how far the data reaches. */
function addPoint(target: ChartSeriesData, row: ChartRow, x: number, value: number | null, size: number | null, y: Extent, sizes: Extent): void {
    target.points.push({ key: row.key, x, y: value, size });

    if (value !== null)
        extend(y, value);

    if (size !== null)
        extend(sizes, size);
}

type Extent = { min: number; max: number };

/** Empty until the first value: the infinities, which any number narrows. */
function emptyExtent(): Extent {
    return { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY };
}

function extend(extent: Extent, value: number): void {
    extent.min = Math.min(extent.min, value);
    extent.max = Math.max(extent.max, value);
}

/** A row's place as its axis's number: itself, or on a category axis the place's own name, as the server writes it. */
function placeNumber(place: number, kind: string, categories: Map<string, number>): number {
    return kind === "Category" ? xNumber(String(place), kind, categories, () => null, () => null) ?? place : place;
}

/**
 * The x as its axis's number, read as the server reads it (`ChartValues.TryToNumber`). A name is its place among `categories`, the
 * names met so far in the order they arrived, found by its key rather than by a search of every name for every row; a name met for
 * the first time takes the next.
 */
export function xNumber(text: string, kind: string, categories: Map<string, number>, parse: MomentParser, readNumber: NumberReader): number | null {
    if (kind === "Category") {
        const place = categories.get(text);

        if (place !== undefined)
            return place;

        categories.set(text, categories.size);

        return categories.size - 1;
    }

    const value = readNumber(text);

    if (value !== null || kind !== "Time")
        return value;

    const moment = parse(text);

    return moment === null ? null : momentNumber(moment);
}

function numberOf(value: unknown, readNumber: NumberReader): number | null {
    if (typeof value === "number")
        return Number.isFinite(value) ? value : null;

    if (typeof value === "boolean")
        return value ? 1 : 0;

    return typeof value === "string" ? readNumber(value) : null;
}

function textOf(value: unknown): string {
    if (value === null || value === undefined)
        return "";

    if (typeof value === "string")
        return value;

    if (typeof value === "boolean")
        return value ? "true" : "false";

    return String(value);
}

function seriesOfKey(model: ChartModel, key: string): ChartSeries | null {
    for (const series of model.series) {
        if (series.key === key)
            return series;
    }

    return null;
}

/** The series of that key, added where the data names one the author did not. */
function resolveSeries(series: ChartSeriesData[], key: string): ChartSeriesData {
    for (const entry of series) {
        if (entry.series.key === key)
            return entry;
    }

    const added: ChartSeriesData = {
        series: { key, caption: key, valuePath: null, sizePath: null, color: null, stepped: null, smooth: null, markers: null },
        index: series.length,
        points: [],
        drawn: []
    };

    series.push(added);

    return added;
}
