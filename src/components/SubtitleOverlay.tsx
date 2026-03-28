import React, { useMemo, useRef, useState, useEffect } from 'react';
import { useStore } from '../store/useStore';
import { karaokeTemplate } from '../templates/karaoke';
import { getActiveLine, flattenLinesToWords } from '../utils/lineUtils';
import type { Word, Line } from '../types/transcription';
import './SubtitleOverlay.css';

interface SubtitleOverlayProps {
    currentTime?: number;
    visible?: boolean;
    videoDimensions?: { width: number; height: number } | null;
}

/**
 * Subtitle overlay component with line-based display and karaoke-style word highlighting.
 * Shows all words in the active line simultaneously.
 */
export function SubtitleOverlay({
    currentTime = 0,
    visible = true,
    videoDimensions = null,
}: SubtitleOverlayProps) {
    // Connect to store
    const {
        lines,
        // Appearance Settings
        baseColor,
        highlightColor,
        selectedFont,
        isAllCaps,
        fontSizeScale,
        subtitlePosition,
        // Text Processing Settings
        capitalizeFirst,
        removeTrailingPunctuation,
    } = useStore();

    // specific derivation
    const words = useMemo(() => flattenLinesToWords(lines as Line[]) as Word[], [lines]);

    // Construct the template based on settings
    const uniqueTemplate = useMemo(() => {
        const t = {
            ...karaokeTemplate,
            config: {
                ...karaokeTemplate.config,
                font: {
                    ...karaokeTemplate.config.font,
                    family: selectedFont,
                },
                position: {
                    ...karaokeTemplate.config.position,
                    bottom: `${subtitlePosition}%`,
                }
            },
            styles: {
                ...karaokeTemplate.styles,
                current: {
                    ...karaokeTemplate.styles.current,
                    color: highlightColor,
                },
                future: {
                    ...karaokeTemplate.styles.future,
                    color: baseColor,
                },
                past: {
                    ...karaokeTemplate.styles.past,
                }
            }
        };

        if (isAllCaps) {
            const capsStyle = { textTransform: 'uppercase' as const };
            t.styles.current = { ...t.styles.current, ...capsStyle };
            t.styles.future = { ...t.styles.future, ...capsStyle };
            t.styles.past = { ...t.styles.past, ...capsStyle };
        }

        return t;
    }, [selectedFont, subtitlePosition, highlightColor, baseColor, isAllCaps]);

    // Find the active line for the current time
    const activeLine = useMemo((): Line | null => {
        if (lines.length > 0) {
            return getActiveLine(lines as Line[], currentTime) as Line | null;
        }
        // Fallback to words-based if no lines provided
        return null;
    }, [lines, currentTime]);

    // Get words to display - either from active line or nothing
    const visibleWords = useMemo((): Word[] => {
        // If we have an active line, show all its words
        if (activeLine) {
            return activeLine.words;
        }

        // If we have lines data but no active line, show nothing (we're between lines)
        if (lines.length > 0) {
            return [];
        }

        // Fallback: show words in a time window (only when no lines exist at all)
        if (!words.length) return [];
        const windowStart = currentTime - 1;
        const windowEnd = currentTime + 3;
        return words.filter((word: Word) =>
            word.end_time >= windowStart && word.start_time <= windowEnd
        );
    }, [activeLine, lines.length, words, currentTime]);

    // Track container dimensions to scale font size dynamically
    const containerRef = useRef<HTMLDivElement>(null);
    const [containerDimensions, setContainerDimensions] = useState({ width: 0, height: 0 });

    useEffect(() => {
        const element = containerRef.current;
        if (!element || !element.parentElement) return;

        const handleResize = (entries: ResizeObserverEntry[]) => {
            for (const entry of entries) {
                setContainerDimensions({
                    width: entry.contentRect.width,
                    height: entry.contentRect.height
                });
            }
        };

        const observer = new ResizeObserver(handleResize);
        observer.observe(element.parentElement);

        // Initial measurement
        setContainerDimensions({
            width: element.parentElement.clientWidth,
            height: element.parentElement.clientHeight
        });

        return () => {
            observer.disconnect();
        };
    }, []);

    // Calculate responsive font size based on displayed video dimensions
    // This matches the formula used in SubtitleRenderer.js: Math.max(24, Math.min(width, height) / 15)
    const responsiveFontSize = useMemo(() => {
        const containerWidth = containerDimensions.width;
        const containerHeight = containerDimensions.height;
        const videoWidth = videoDimensions?.width || 0;
        const videoHeight = videoDimensions?.height || 0;

        // If we have video dimensions, calculate the actual rendered video size
        // The video uses object-fit: contain, so we need to compute the displayed dimensions
        if (videoWidth > 0 && videoHeight > 0 && containerWidth > 0 && containerHeight > 0) {
            const containerRatio = containerWidth / containerHeight;
            const videoRatio = videoWidth / videoHeight;

            // Calculate the actual rendered dimensions of the video within the container
            let renderedHeight: number;
            if (containerRatio > videoRatio) {
                // Container is wider than video (pillarboxing) - height is the constraint
                renderedHeight = containerHeight;
            } else {
                // Container is taller than video (letterboxing) - width is the constraint
                renderedHeight = containerWidth / videoRatio;
            }

            const scaleFactor = renderedHeight / videoHeight;
            const exportFontSize = Math.max(24, Math.min(videoWidth, videoHeight) / 15);
            const previewFontSize = Math.floor(exportFontSize * scaleFactor * fontSizeScale);

            return `${previewFontSize}px`;
        }

        // Fallback: Estimate based on container size directly
        const width = containerWidth || videoWidth || 0;
        const height = containerHeight || videoHeight || 0;

        if (width > 0 && height > 0) {
            const fontSize = Math.max(24, Math.min(width, height) / 15);
            return `${Math.floor(fontSize * fontSizeScale)}px`;
        }

        return uniqueTemplate.config.font.size;
    }, [containerDimensions, videoDimensions, uniqueTemplate, fontSizeScale]);

    // Get container style with responsive font size
    const containerStyle: React.CSSProperties = {
        ...uniqueTemplate.getContainerStyle(),
        fontSize: responsiveFontSize,
    };

    // Always render the container for ResizeObserver measurement
    // But only render content when visible and we have words to show
    const showContent = visible && visibleWords.length > 0;

    return (
        <div ref={containerRef} className="subtitle-overlay" style={containerStyle}>
            {showContent && (
                <div className="subtitle-overlay__line">
                    {visibleWords.map((word: Word, index: number) => {
                        const state = uniqueTemplate.getWordState(word, currentTime);
                        const style = uniqueTemplate.getWordStyle(state);

                        // Apply text transformations
                        let displayText = word.text;

                        // Remove trailing punctuation
                        if (removeTrailingPunctuation) {
                            displayText = displayText.replace(/[.,!?;:]+$/, '');
                        }

                        // Capitalize first word of the line
                        if (capitalizeFirst && index === 0) {
                            displayText = displayText.charAt(0).toUpperCase() + displayText.slice(1);
                        }

                        return (
                            <span
                                key={`${word.start_time}-${index}`}
                                className={`subtitle-overlay__word subtitle-overlay__word--${state}`}
                                style={style}
                            >
                                {displayText}
                            </span>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export default SubtitleOverlay;
