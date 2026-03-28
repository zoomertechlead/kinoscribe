import { useCallback, useEffect, useRef, RefObject, MouseEvent } from 'react';

/**
 * Options for useScrubber hook.
 */
interface UseScrubberOptions {
    /** Total duration of the media */
    duration: number;
    /** Callback function when seeking */
    onSeek: (time: number) => void;
}

/**
 * Return type for useScrubber hook.
 */
interface UseScrubberReturn {
    elementRef: RefObject<HTMLDivElement | null>;
    handleMouseDown: (e: MouseEvent<HTMLDivElement>) => void;
}

/**
 * Hook for handling scrubbing/dragging on a timeline or progress bar.
 * @param options - Scrubber options
 * @returns { elementRef, handleMouseDown }
 */
export function useScrubber({ duration, onSeek }: UseScrubberOptions): UseScrubberReturn {
    const elementRef = useRef<HTMLDivElement>(null);
    const isDragging = useRef(false);

    // Keep latest values in refs to avoid re-binding event listeners
    const durationRef = useRef(duration);
    const onSeekRef = useRef(onSeek);

    useEffect(() => {
        durationRef.current = duration;
        onSeekRef.current = onSeek;
    }, [duration, onSeek]);

    const calculateTime = useCallback((clientX: number): number => {
        const element = elementRef.current;
        const currentDuration = durationRef.current;

        if (!element || !currentDuration) return 0;

        const rect = element.getBoundingClientRect();
        const clickX = clientX - rect.left;
        const percentage = Math.max(0, Math.min(1, clickX / rect.width));

        return percentage * currentDuration;
    }, []);

    const handleMouseMove = useCallback((e: globalThis.MouseEvent) => {
        if (isDragging.current) {
            e.preventDefault();
            const time = calculateTime(e.clientX);
            onSeekRef.current?.(time);
        }
    }, [calculateTime]);

    const handleMouseUp = useCallback(() => {
        if (isDragging.current) {
            isDragging.current = false;
            // Remove global listeners
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        }
    }, [handleMouseMove]);

    const handleMouseDown = useCallback((e: MouseEvent<HTMLDivElement>) => {
        // Only left click
        if (e.button !== 0) return;

        isDragging.current = true;

        // Initial seek on click
        const time = calculateTime(e.clientX);
        onSeekRef.current?.(time);

        // Add global listeners
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
    }, [calculateTime, handleMouseMove, handleMouseUp]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };
    }, [handleMouseMove, handleMouseUp]);

    return {
        elementRef,
        handleMouseDown
    };
}
