import React, { useMemo } from 'react';
import { useScrubber } from '../hooks/useScrubber';
import type { Word, VADSegment } from '../types/transcription';
import './Timeline.css';

/**
 * Marker for visual representation.
 */
interface Marker {
    position: number;
    width: number;
    confidence: number;
}

/**
 * Timeline component props.
 */
interface TimelineProps {
    duration?: number;
    currentTime?: number;
    words?: Word[];
    vadSegments?: VADSegment[];
    onSeek?: (time: number) => void;
}

/**
 * Timeline component showing video scrubber with word markers.
 */
export function Timeline({
    duration = 0,
    currentTime = 0,
    words = [],
    vadSegments = [],
    onSeek,
}: TimelineProps): React.ReactElement {
    // Enable scrubbing
    const { elementRef, handleMouseDown } = useScrubber({
        duration,
        onSeek: onSeek || (() => { })
    });

    // Group words into segments for visual markers
    const wordMarkers = useMemo((): Marker[] => {
        if (!words.length || !duration) return [];

        return words.map(word => ({
            position: (word.start_time / duration) * 100,
            width: Math.max(0.5, ((word.end_time - word.start_time) / duration) * 100),
            confidence: word.confidence || 1,
        }));
    }, [words, duration]);

    // Group VAD segments for visual markers
    const vadMarkers = useMemo((): Marker[] => {
        if (!vadSegments.length || !duration) return [];

        return vadSegments.map(segment => ({
            position: (segment.start / duration) * 100,
            width: Math.max(0.2, ((segment.end - segment.start) / duration) * 100),
            confidence: 1
        }));
    }, [vadSegments, duration]);

    const playheadPosition = duration > 0 ? (currentTime / duration) * 100 : 0;

    return (
        <div
            className="timeline"
            ref={elementRef}
            onMouseDown={handleMouseDown}
        >
            {/* Word markers background */}
            <div className="timeline__markers">
                {/* VAD Layer */}
                {vadMarkers.map((marker, index) => (
                    <div
                        key={`vad-${index}`}
                        className="timeline__marker timeline__marker--vad"
                        style={{
                            left: `${marker.position}%`,
                            width: `${marker.width}%`,
                        }}
                    />
                ))}

                {/* Word Layer */}
                {wordMarkers.map((marker, index) => (
                    <div
                        key={index}
                        className="timeline__marker"
                        style={{
                            left: `${marker.position}%`,
                            width: `${marker.width}%`,
                            opacity: marker.confidence,
                        }}
                    />
                ))}
            </div>

            {/* Progress track */}
            <div className="timeline__track">
                <div
                    className="timeline__progress"
                    style={{ width: `${playheadPosition}%` }}
                />
            </div>

            {/* Playhead */}
            <div
                className="timeline__playhead"
                style={{ left: `${playheadPosition}%` }}
            />
        </div>
    );
}

export default Timeline;
