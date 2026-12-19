import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, PointerEvent, RefObject } from 'react';
import type { Line, Word, VADSegment } from '../types/transcription';
import {
    clamp,
    coveragePath,
    formatTimecode,
    getTicks,
    indexAtTime,
    layoutLane,
    resolveView,
    zoomView,
} from '../utils/timelineUtils';
import type { ResolvedView, Span, ViewState } from '../utils/timelineUtils';
import './Timeline.css';

/** Subtitle clips narrower than this are merged into a plain "speech here" block. */
const CLIP_MIN_PX = 6;
/** Subtitle clips at least this wide show their text even if it has to be cut short. */
const CLIP_TEXT_MIN_PX = 72;
/** Words narrower than this are merged the same way. */
const WORD_MIN_PX = 4;
/** Approximate glyph widths of the clip and word labels, for deciding whether a label fits. */
const CLIP_CHAR_PX = 5.7;
const WORD_CHAR_PX = 5.4;
/** Narrow blocks closer than this are drawn as one. */
const JOIN_GAP_PX = 1.5;
/** How far a block may extend past the viewport before it is cut off. */
const EDGE_PX = 4;
const OVERVIEW_HEIGHT = 20;
/** Zoom change per button press or key press. */
const ZOOM_STEP = 1.5;
/** Resolution of the zoom slider. */
const SLIDER_MAX = 1000;

interface LineSpan extends Span {
    id: string;
    text: string;
}

interface WordSpan extends Span {
    text: string;
    confidence: number;
}

/**
 * Timeline component props.
 */
interface TimelineProps {
    duration?: number;
    currentTime?: number;
    isPlaying?: boolean;
    lines?: Line[];
    words?: Word[];
    vadSegments?: VADSegment[];
    onSeek?: (time: number) => void;
}

/**
 * Track an element's content width.
 */
function useElementWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
    const ref = useRef<T>(null);
    const [width, setWidth] = useState(0);

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        setWidth(element.clientWidth);
        const observer = new ResizeObserver(entries => {
            setWidth(entries[0].contentRect.width);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    return [ref, width];
}

/**
 * Whether a subtitle clip is wide enough for its text. A clip shows its text when all of it
 * fits on the clip's two lines, or when the clip is wide enough for a useful beginning.
 * Anything narrower stays blank instead of showing a few cut-off letters.
 */
function clipShowsText(text: string, width: number): boolean {
    if (width >= CLIP_TEXT_MIN_PX) return true;
    const lineWidth = width - 10;
    return lineWidth >= 14 && text.length * CLIP_CHAR_PX <= lineWidth * 2 * 0.85;
}

/**
 * Whether a whole word fits its bar. Words are never cut short.
 */
function wordShowsText(text: string, width: number): boolean {
    return text.length * WORD_CHAR_PX + 7 <= width;
}

interface LaneProps<T extends Span> {
    spans: T[];
    viewStart: number;
    viewEnd: number;
    pps: number;
    width: number;
    activeIndex: number;
}

/**
 * Subtitle lane: one clip per line. Text is shown only where it fits, and clips
 * too narrow to tell apart collapse into a single block.
 */
const SubtitleLane = memo(function SubtitleLane({
    spans, viewStart, viewEnd, pps, width, activeIndex,
}: LaneProps<LineSpan>): React.ReactElement {
    const items = layoutLane(spans, viewStart, viewEnd, pps, CLIP_MIN_PX, JOIN_GAP_PX);

    return (
        <>
            {items.map(item => {
                const left = Math.max(item.x, -EDGE_PX);
                const right = Math.min(item.x + item.width, width + EDGE_PX);
                // 1px less than the real width so neighbouring clips stay visibly separate
                const blockWidth = Math.max(2, right - left - 1);
                const active = activeIndex >= item.from && activeIndex <= item.to;

                if (item.to > item.from) {
                    return (
                        <div
                            key={`run-${item.from}`}
                            className={`timeline__run ${active ? 'timeline__run--active' : ''}`}
                            style={{ left, width: blockWidth }}
                        />
                    );
                }

                const line = spans[item.from];
                const showText = clipShowsText(line.text, blockWidth);
                return (
                    <div
                        key={line.id}
                        className={
                            'timeline__clip'
                            + (showText ? '' : ' timeline__clip--compact')
                            + (active ? ' timeline__clip--active' : '')
                        }
                        style={{ left, width: blockWidth }}
                    >
                        {showText && <span className="timeline__clip-text">{line.text}</span>}
                    </div>
                );
            })}
        </>
    );
});

/**
 * Word lane: word timing as bars, labelled once the zoom leaves room for the text.
 */
const WordLane = memo(function WordLane({
    spans, viewStart, viewEnd, pps, width, activeIndex,
}: LaneProps<WordSpan>): React.ReactElement {
    const items = layoutLane(spans, viewStart, viewEnd, pps, WORD_MIN_PX, JOIN_GAP_PX);

    return (
        <>
            {items.map(item => {
                const left = Math.max(item.x, -EDGE_PX);
                const right = Math.min(item.x + item.width, width + EDGE_PX);
                const blockWidth = Math.max(1, right - left - 1);
                const active = activeIndex >= item.from && activeIndex <= item.to;
                const single = item.to === item.from;
                const word = spans[item.from];
                const unsure = single && word.confidence < 0.5;

                return (
                    <div
                        key={`word-${item.from}`}
                        className={
                            'timeline__word'
                            + (active ? ' timeline__word--active' : '')
                            + (unsure ? ' timeline__word--unsure' : '')
                        }
                        style={{ left, width: blockWidth }}
                    >
                        {single && wordShowsText(word.text, blockWidth) && word.text}
                    </div>
                );
            })}
        </>
    );
});

/**
 * Voice activity strip under the words.
 */
const VadStrip = memo(function VadStrip({
    spans, viewStart, viewEnd, pps, width,
}: Omit<LaneProps<Span>, 'activeIndex'>): React.ReactElement {
    const items = layoutLane(spans, viewStart, viewEnd, pps, 3, JOIN_GAP_PX);

    return (
        <>
            {items.map(item => {
                const left = Math.max(item.x, -EDGE_PX);
                const right = Math.min(item.x + item.width, width + EDGE_PX);
                return (
                    <div
                        key={`vad-${item.from}`}
                        className="timeline__vad"
                        style={{ left, width: Math.max(1, right - left) }}
                    />
                );
            })}
        </>
    );
});

/**
 * Time ruler with a tick step that adapts to the zoom.
 */
const Ruler = memo(function Ruler({
    viewStart, viewEnd, pps, withHours,
}: { viewStart: number; viewEnd: number; pps: number; withHours: boolean }): React.ReactElement {
    const { ticks, majorStep } = getTicks(viewStart, viewEnd, pps);
    const decimals = majorStep < 1 ? 1 : 0;

    return (
        <div className="timeline__ruler">
            {ticks.map(tick => (
                <div
                    key={tick.time.toFixed(2)}
                    className={`timeline__tick ${tick.major ? 'timeline__tick--major' : ''}`}
                    style={{ left: tick.x }}
                >
                    {tick.major && (
                        <span className="timeline__tick-label">
                            {formatTimecode(tick.time, decimals, withHours)}
                        </span>
                    )}
                </div>
            ))}
        </div>
    );
});

type OverviewDrag =
    | { mode: 'move'; grabOffset: number }
    | { mode: 'start'; fixedTime: number }
    | { mode: 'end'; fixedTime: number };

/**
 * Zoomable timeline with a time ruler, a subtitle lane, a word lane and an
 * overview strip for getting around long recordings.
 */
export function Timeline({
    duration = 0,
    currentTime = 0,
    isPlaying = false,
    lines = [],
    words = [],
    vadSegments = [],
    onSeek,
}: TimelineProps): React.ReactElement {
    const rootRef = useRef<HTMLDivElement>(null);
    const overviewRef = useRef<HTMLDivElement>(null);
    const [viewportRef, width] = useElementWidth<HTMLDivElement>();

    const [view, setView] = useState<ViewState>({ pps: null, start: 0 });
    const [hoverX, setHoverX] = useState<number | null>(null);

    const resolved = resolveView(view, width, duration);
    const { pps, start: viewStart, end: viewEnd, span, fitPps, maxPps } = resolved;
    const withHours = duration >= 3600;

    // Latest values for event handlers that outlive a render
    const stateRef = useRef({ width, duration, currentTime, onSeek, view });
    stateRef.current = { width, duration, currentTime, onSeek, view };
    const scrubbingRef = useRef(false);
    const overviewDragRef = useRef<OverviewDrag | null>(null);

    const resolveCurrent = (state: ViewState): ResolvedView =>
        resolveView(state, stateRef.current.width, stateRef.current.duration);

    // New media: back to the default view
    useEffect(() => {
        setView({ pps: null, start: 0 });
    }, [duration]);

    const lineSpans = useMemo((): LineSpan[] => lines
        .map(line => ({ start: line.startTime, end: line.endTime, id: line.id, text: line.text }))
        .sort((a, b) => a.start - b.start), [lines]);

    const wordSpans = useMemo((): WordSpan[] => words
        .map(word => ({ start: word.start_time, end: word.end_time, text: word.text, confidence: word.confidence || 1 }))
        .sort((a, b) => a.start - b.start), [words]);

    const vadSpans = useMemo((): Span[] => vadSegments
        .map(segment => ({ start: segment.start, end: segment.end }))
        .sort((a, b) => a.start - b.start), [vadSegments]);

    /**
     * Zoom around a point. Without an anchor, zoom around the playhead when it
     * is visible, otherwise around the middle of the view.
     */
    const zoom = useCallback((nextPps: (current: ResolvedView) => number, anchorX?: number) => {
        setView(prev => {
            const state = stateRef.current;
            const current = resolveView(prev, state.width, state.duration);
            let x = anchorX;
            if (x === undefined) {
                const playheadX = (state.currentTime - current.start) * current.pps;
                x = playheadX >= 0 && playheadX <= state.width ? playheadX : state.width / 2;
            }
            return zoomView(prev, state.width, state.duration, nextPps(current), x);
        });
    }, []);

    const zoomIn = useCallback(() => zoom(current => current.pps * ZOOM_STEP), [zoom]);
    const zoomOut = useCallback(() => zoom(current => current.pps / ZOOM_STEP), [zoom]);
    const zoomToFit = useCallback(() => setView({ pps: 0, start: 0 }), []);

    const showPlayhead = useCallback(() => {
        setView(prev => {
            const state = stateRef.current;
            const current = resolveView(prev, state.width, state.duration);
            return { pps: current.pps, start: state.currentTime - current.span / 2 };
        });
    }, []);

    const handleSliderChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
        const ratio = Number(e.target.value) / SLIDER_MAX;
        zoom(current => current.fitPps * Math.pow(current.maxPps / current.fitPps, ratio));
    }, [zoom]);

    const sliderValue = Math.round(SLIDER_MAX * Math.log(pps / fitPps) / Math.log(maxPps / fitPps));

    // Wheel: Ctrl/Cmd/Alt + wheel (or trackpad pinch) zooms at the pointer, otherwise the wheel pans.
    // Bound natively because React's wheel listeners are passive and cannot stop the page from zooming.
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;

        const handleWheel = (e: WheelEvent): void => {
            const viewport = viewportRef.current;
            const state = stateRef.current;
            if (!viewport || state.width <= 0 || state.duration <= 0) return;

            const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? state.width : 1;

            if (e.ctrlKey || e.metaKey || e.altKey) {
                e.preventDefault();
                const x = clamp(e.clientX - viewport.getBoundingClientRect().left, 0, state.width);
                const factor = Math.exp(-e.deltaY * unit * 0.0025);
                zoom(current => current.pps * factor, x);
                return;
            }

            const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
            const delta = (horizontal ? e.deltaX : e.deltaY) * unit;
            if (delta === 0) return;

            const current = resolveCurrent(state.view);
            const maxStart = Math.max(0, state.duration - current.span);
            const canPan = delta < 0 ? current.start > 0.0005 : current.start < maxStart - 0.0005;

            // At either end let a vertical wheel scroll the page as usual
            if (!canPan && !horizontal) return;
            e.preventDefault();
            if (!canPan) return;

            setView(prev => {
                const latest = resolveCurrent(prev);
                return { pps: latest.pps, start: latest.start + delta / latest.pps };
            });
        };

        root.addEventListener('wheel', handleWheel, { passive: false });
        return () => root.removeEventListener('wheel', handleWheel);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoom]);

    // Keep the playhead in view: turn the page during playback, and jump to it after a seek
    // made elsewhere. A view the user has panned away from the playhead is left alone.
    const previousTimeRef = useRef(currentTime);
    useEffect(() => {
        const previous = previousTimeRef.current;
        previousTimeRef.current = currentTime;

        if (currentTime === previous || width <= 0) return;
        if (scrubbingRef.current || overviewDragRef.current) return;
        if (currentTime >= viewStart && currentTime <= viewEnd) return;

        const moved = Math.abs(currentTime - previous);
        const wasSeek = isPlaying ? moved > 1 : moved > 0.1;
        const wasVisible = previous >= viewStart - 0.001 && previous <= viewEnd + 0.001;

        if (wasSeek) {
            setView({ pps, start: currentTime - span / 2 });
        } else if (isPlaying && wasVisible) {
            setView({ pps, start: currentTime - span * 0.05 });
        }
    }, [currentTime, isPlaying, width, viewStart, viewEnd, pps, span]);

    // --- Scrubbing on the ruler and lanes ---

    const pointerX = (e: PointerEvent<HTMLDivElement>, element: HTMLElement | null): number =>
        element ? e.clientX - element.getBoundingClientRect().left : 0;

    const seekToX = (x: number): void => {
        const state = stateRef.current;
        const current = resolveCurrent(state.view);
        const time = current.start + clamp(x, 0, state.width) / current.pps;
        state.onSeek?.(clamp(time, 0, state.duration));
    };

    const handleViewportPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        scrubbingRef.current = true;
        seekToX(pointerX(e, viewportRef.current));
    };

    const handleViewportPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
        const x = pointerX(e, viewportRef.current);
        if (scrubbingRef.current) {
            seekToX(x);
            setHoverX(clamp(x, 0, width));
        } else {
            setHoverX(x >= 0 && x <= width ? x : null);
        }
    };

    const handleViewportPointerUp = (e: PointerEvent<HTMLDivElement>): void => {
        scrubbingRef.current = false;
        const x = pointerX(e, viewportRef.current);
        if (e.pointerType !== 'mouse' || x < 0 || x > width) setHoverX(null);
    };

    const handleViewportPointerLeave = (): void => {
        if (!scrubbingRef.current) setHoverX(null);
    };

    // --- Overview strip: drag the window to pan, drag its edges to zoom ---

    const handleOverviewPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
        if (e.button !== 0 || width <= 0 || duration <= 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);

        const x = pointerX(e, overviewRef.current);
        const handle = (e.target as HTMLElement).dataset.handle;
        const windowX = (viewStart / duration) * width;
        const windowWidth = (span / duration) * width;

        if (handle === 'start') {
            overviewDragRef.current = { mode: 'start', fixedTime: viewEnd };
        } else if (handle === 'end') {
            overviewDragRef.current = { mode: 'end', fixedTime: viewStart };
        } else if (x >= windowX && x <= windowX + windowWidth) {
            overviewDragRef.current = { mode: 'move', grabOffset: x - windowX };
        } else {
            // Clicked outside the window: bring the window there, then keep dragging it
            overviewDragRef.current = { mode: 'move', grabOffset: windowWidth / 2 };
            setView({ pps, start: (x / width) * duration - span / 2 });
        }
    };

    const handleOverviewPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
        const drag = overviewDragRef.current;
        if (!drag || width <= 0) return;

        const x = pointerX(e, overviewRef.current);
        const time = clamp((x / width) * duration, 0, duration);
        const minSpan = width / maxPps;

        if (drag.mode === 'move') {
            setView(prev => ({
                pps: resolveCurrent(prev).pps,
                start: ((x - drag.grabOffset) / width) * duration,
            }));
        } else if (drag.mode === 'start') {
            const start = Math.min(time, drag.fixedTime - minSpan);
            setView({ pps: width / (drag.fixedTime - start), start });
        } else {
            const end = Math.max(time, drag.fixedTime + minSpan);
            setView({ pps: width / (end - drag.fixedTime), start: drag.fixedTime });
        }
    };

    const handleOverviewPointerUp = (): void => {
        overviewDragRef.current = null;
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            zoomIn();
        } else if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            zoomOut();
        } else if (e.key === '0' || e.key === 'Z') {
            e.preventDefault();
            zoomToFit();
        }
    };

    // --- Derived display values ---

    const activeLineIndex = indexAtTime(lineSpans, currentTime);
    const activeWordIndex = indexAtTime(wordSpans, currentTime);

    const playheadX = (currentTime - viewStart) * pps;
    const playheadVisible = playheadX >= -1 && playheadX <= width + 1;

    const hoverTime = hoverX !== null ? viewStart + hoverX / pps : null;
    const hoverLine = hoverTime !== null ? lineSpans[indexAtTime(lineSpans, hoverTime)] : undefined;

    const linesPath = useMemo(
        () => coveragePath(lineSpans, duration, width, OVERVIEW_HEIGHT),
        [lineSpans, duration, width],
    );
    const vadPath = useMemo(
        () => coveragePath(vadSpans, duration, width, OVERVIEW_HEIGHT),
        [vadSpans, duration, width],
    );

    const toOverviewX = (time: number): number => (duration > 0 ? (time / duration) * width : 0);
    const atFit = pps <= fitPps * 1.001;
    const ready = width > 0 && duration > 0;

    return (
        <div className="timeline" ref={rootRef} tabIndex={0} onKeyDown={handleKeyDown}>
            {/* Toolbar */}
            <div className="timeline__toolbar">
                <span className="timeline__timecode">
                    {formatTimecode(currentTime, 2, withHours)}
                    <span className="timeline__timecode-total"> / {formatTimecode(duration, 0, withHours)}</span>
                </span>

                <span className="timeline__hint">Ctrl + scroll to zoom · scroll to pan</span>

                <div className="timeline__zoom">
                    <button
                        type="button"
                        className="timeline__zoom-btn"
                        onClick={zoomOut}
                        disabled={atFit}
                        aria-label="Zoom out"
                        title="Zoom out (-)"
                    >
                        −
                    </button>
                    <input
                        type="range"
                        className="timeline__zoom-slider"
                        min={0}
                        max={SLIDER_MAX}
                        value={sliderValue}
                        onChange={handleSliderChange}
                        aria-label="Timeline zoom"
                    />
                    <button
                        type="button"
                        className="timeline__zoom-btn"
                        onClick={zoomIn}
                        disabled={pps >= maxPps * 0.999}
                        aria-label="Zoom in"
                        title="Zoom in (+)"
                    >
                        +
                    </button>
                    <button
                        type="button"
                        className="timeline__zoom-btn timeline__zoom-btn--fit"
                        onClick={zoomToFit}
                        disabled={atFit}
                        title="Show the whole timeline (0)"
                    >
                        Fit
                    </button>
                </div>
            </div>

            {/* Overview: the whole duration, with the visible range as a draggable window */}
            <div
                className="timeline__overview"
                ref={overviewRef}
                onPointerDown={handleOverviewPointerDown}
                onPointerMove={handleOverviewPointerMove}
                onPointerUp={handleOverviewPointerUp}
                onPointerCancel={handleOverviewPointerUp}
            >
                {ready && (
                    <>
                        <svg className="timeline__overview-map" width={width} height={OVERVIEW_HEIGHT} aria-hidden="true">
                            <path className="timeline__overview-vad" d={vadPath} />
                            <path className="timeline__overview-lines" d={linesPath} />
                        </svg>
                        <div
                            className="timeline__overview-window"
                            style={{ left: toOverviewX(viewStart), width: Math.max(4, toOverviewX(span)) }}
                        >
                            <span className="timeline__overview-handle timeline__overview-handle--start" data-handle="start" />
                            <span className="timeline__overview-handle timeline__overview-handle--end" data-handle="end" />
                        </div>
                        <div className="timeline__overview-playhead" style={{ left: toOverviewX(currentTime) }} />
                    </>
                )}
            </div>

            {/* Zoomed view: ruler and lanes */}
            <div
                className="timeline__viewport"
                ref={viewportRef}
                onPointerDown={handleViewportPointerDown}
                onPointerMove={handleViewportPointerMove}
                onPointerUp={handleViewportPointerUp}
                onPointerCancel={handleViewportPointerUp}
                onPointerLeave={handleViewportPointerLeave}
            >
                <div className="timeline__tracks">
                    {ready && (
                        <>
                            <Ruler viewStart={viewStart} viewEnd={viewEnd} pps={pps} withHours={withHours} />

                            <div className="timeline__lane timeline__lane--subtitles">
                                {lineSpans.length === 0 && (
                                    <span className="timeline__lane-empty">Subtitles appear here after transcription</span>
                                )}
                                <SubtitleLane
                                    spans={lineSpans}
                                    viewStart={viewStart}
                                    viewEnd={viewEnd}
                                    pps={pps}
                                    width={width}
                                    activeIndex={activeLineIndex}
                                />
                            </div>

                            <div className="timeline__lane timeline__lane--words">
                                <VadStrip spans={vadSpans} viewStart={viewStart} viewEnd={viewEnd} pps={pps} width={width} />
                                <WordLane
                                    spans={wordSpans}
                                    viewStart={viewStart}
                                    viewEnd={viewEnd}
                                    pps={pps}
                                    width={width}
                                    activeIndex={activeWordIndex}
                                />
                            </div>

                            {hoverX !== null && <div className="timeline__hover-line" style={{ left: hoverX }} />}
                            {playheadVisible && <div className="timeline__playhead" style={{ left: playheadX }} />}
                            {!playheadVisible && (
                                <button
                                    type="button"
                                    className={`timeline__playhead-jump timeline__playhead-jump--${playheadX < 0 ? 'before' : 'after'}`}
                                    onPointerDown={e => e.stopPropagation()}
                                    onClick={showPlayhead}
                                    title="Go to the playhead"
                                >
                                    {playheadX < 0 ? '◀ Playhead' : 'Playhead ▶'}
                                </button>
                            )}
                        </>
                    )}
                </div>

                {/* Full text of whatever is under the pointer, however small it is drawn */}
                {ready && hoverX !== null && hoverTime !== null && (
                    <div
                        className="timeline__tooltip"
                        style={hoverX > width / 2 ? { right: width - hoverX + 8 } : { left: hoverX + 8 }}
                    >
                        <span className="timeline__tooltip-time">
                            {hoverLine
                                ? `${formatTimecode(hoverLine.start, 2, withHours)} – ${formatTimecode(hoverLine.end, 2, withHours)}`
                                : formatTimecode(hoverTime, 2, withHours)}
                        </span>
                        {hoverLine && <span className="timeline__tooltip-text">{hoverLine.text}</span>}
                    </div>
                )}
            </div>
        </div>
    );
}

export default Timeline;
