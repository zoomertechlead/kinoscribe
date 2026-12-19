/**
 * Pure geometry helpers for the zoomable timeline.
 * Times are in seconds, positions in CSS pixels relative to the viewport's left edge.
 */

/** A time range on the timeline. */
export interface Span {
    start: number;
    end: number;
}

/** Zoom/scroll state as stored by the component. `pps` null means "use the default zoom". */
export interface ViewState {
    /** Pixels per second */
    pps: number | null;
    /** Time at the left edge of the viewport */
    start: number;
}

/** View state resolved against the current viewport width and media duration. */
export interface ResolvedView {
    pps: number;
    start: number;
    end: number;
    /** Visible seconds */
    span: number;
    /** Zoom at which the whole duration fits the viewport (the minimum zoom) */
    fitPps: number;
    maxPps: number;
}

/** Zoom used until the user zooms: enough for subtitle text to be readable. */
export const DEFAULT_PPS = 50;
/** Deepest zoom, enough to tell individual words apart. */
export const MAX_PPS = 400;

export const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value));

/**
 * Clamp a view state to what the viewport and duration allow.
 */
export function resolveView(view: ViewState, width: number, duration: number): ResolvedView {
    const safeWidth = Math.max(1, width);
    const safeDuration = Math.max(0.001, duration);
    const fitPps = safeWidth / safeDuration;
    const maxPps = Math.max(MAX_PPS, fitPps * 4);
    const pps = clamp(view.pps ?? DEFAULT_PPS, fitPps, maxPps);
    const span = safeWidth / pps;
    const start = clamp(view.start, 0, Math.max(0, safeDuration - span));
    return { pps, start, end: start + span, span, fitPps, maxPps };
}

/**
 * Zoom to `nextPps` keeping the time under `anchorX` (px from the viewport's left edge) in place.
 */
export function zoomView(view: ViewState, width: number, duration: number, nextPps: number, anchorX: number): ViewState {
    const current = resolveView(view, width, duration);
    const pps = clamp(nextPps, current.fitPps, current.maxPps);
    const anchorTime = current.start + anchorX / current.pps;
    return { pps, start: anchorTime - anchorX / pps };
}

/**
 * Index of the first span that is still visible at or after `time`.
 * Spans must be sorted by start; a few overlapping spans are tolerated.
 */
export function firstIndexAt(spans: Span[], time: number): number {
    let lo = 0;
    let hi = spans.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spans[mid].start < time) lo = mid + 1;
        else hi = mid;
    }
    // Step back over spans that started earlier but have not ended yet
    let steps = 0;
    while (lo > 0 && spans[lo - 1].end > time && steps < 64) {
        lo--;
        steps++;
    }
    return lo;
}

/**
 * Index of the span containing `time`, or -1.
 */
export function indexAtTime(spans: Span[], time: number): number {
    const index = firstIndexAt(spans, time);
    for (let i = index; i < spans.length && spans[i].start <= time; i++) {
        if (time < spans[i].end) return i;
    }
    return -1;
}

/** One drawn block in a lane: a single span, or several spans too narrow to draw apart. */
export interface LaneItem {
    /** Index of the first span in the block */
    from: number;
    /** Index of the last span in the block (same as `from` for a single span) */
    to: number;
    x: number;
    width: number;
}

/**
 * Lay out the spans visible in [viewStart, viewEnd].
 * Spans narrower than `minPx` are merged with neighbours closer than `joinGapPx`,
 * so a zoomed-out lane shows where the speech is rather than thousands of slivers.
 */
export function layoutLane(
    spans: Span[],
    viewStart: number,
    viewEnd: number,
    pps: number,
    minPx: number,
    joinGapPx: number,
): LaneItem[] {
    const items: LaneItem[] = [];
    let run: LaneItem | null = null;

    for (let i = firstIndexAt(spans, viewStart); i < spans.length; i++) {
        const span = spans[i];
        if (span.start >= viewEnd) break;

        const x = (span.start - viewStart) * pps;
        const width = Math.max(0, (span.end - span.start) * pps);

        if (width >= minPx) {
            run = null;
            items.push({ from: i, to: i, x, width });
            continue;
        }

        if (run && x - (run.x + run.width) <= joinGapPx) {
            run.to = i;
            run.width = Math.max(run.width, x + width - run.x);
        } else {
            run = { from: i, to: i, x, width };
            items.push(run);
        }
    }

    return items;
}

/** A ruler tick. */
export interface Tick {
    time: number;
    x: number;
    major: boolean;
}

/** [major step, minor step] in seconds, from deepest zoom to widest. */
const TICK_STEPS: Array<[number, number]> = [
    [0.1, 0.05], [0.2, 0.1], [0.5, 0.1], [1, 0.2], [2, 0.5], [5, 1], [10, 2], [15, 5], [30, 5],
    [60, 10], [120, 30], [300, 60], [600, 120], [900, 300], [1800, 300], [3600, 600], [7200, 1800],
];

/** Smallest distance between labelled ticks. */
const MIN_MAJOR_TICK_PX = 76;

/**
 * Ruler ticks for the visible range, with a step that keeps labels readable at any zoom.
 */
export function getTicks(viewStart: number, viewEnd: number, pps: number): { ticks: Tick[]; majorStep: number } {
    const [majorStep, minorStep] =
        TICK_STEPS.find(([major]) => major * pps >= MIN_MAJOR_TICK_PX) ?? TICK_STEPS[TICK_STEPS.length - 1];
    const perMajor = Math.round(majorStep / minorStep);
    const ticks: Tick[] = [];

    const first = Math.ceil(viewStart / minorStep - 1e-6);
    const last = Math.floor(viewEnd / minorStep + 1e-6);
    for (let i = first; i <= last; i++) {
        const time = i * minorStep;
        ticks.push({ time, x: (time - viewStart) * pps, major: i % perMajor === 0 });
    }

    return { ticks, majorStep };
}

/**
 * Format a time as m:ss or h:mm:ss, with `decimals` fractional digits.
 */
export function formatTimecode(seconds: number, decimals = 0, withHours = false): string {
    const scale = Math.pow(10, decimals);
    const total = Math.max(0, Math.round((seconds || 0) * scale)) / scale;
    const hours = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total - hours * 3600 - mins * 60;
    const secText = secs.toFixed(decimals).padStart(decimals ? decimals + 3 : 2, '0');
    if (withHours || hours > 0) {
        return `${hours}:${mins.toString().padStart(2, '0')}:${secText}`;
    }
    return `${mins}:${secText}`;
}

/**
 * SVG path covering every span, for the overview strip. Touching spans are merged.
 */
export function coveragePath(spans: Span[], duration: number, width: number, height: number): string {
    if (!spans.length || duration <= 0 || width <= 0) return '';
    const scale = width / duration;
    let path = '';
    let runStart = -1;
    let runEnd = -1;

    const flush = (): void => {
        if (runStart < 0) return;
        const w = Math.max(1, runEnd - runStart);
        path += `M${runStart.toFixed(1)} 0h${w.toFixed(1)}v${height}h${(-w).toFixed(1)}z`;
    };

    for (const span of spans) {
        const x1 = span.start * scale;
        const x2 = span.end * scale;
        if (runStart >= 0 && x1 - runEnd <= 0.75) {
            runEnd = Math.max(runEnd, x2);
        } else {
            flush();
            runStart = x1;
            runEnd = x2;
        }
    }
    flush();

    return path;
}
