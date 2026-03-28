
import type { Word, Line } from '../../types/transcription';
import type { KaraokeTemplate } from '../../types/template';

interface RenderOptions {
    lines?: Line[];
    words?: Word[];
    template?: KaraokeTemplate;
    width: number;
    height: number;
    textOptions?: {
        fontSizeScale?: number;
        capitalizeFirst?: boolean;
        removeTrailingPunctuation?: boolean;
    };
}

interface VisibleWord extends Word {
    displayText: string;
    measuredWidth: number;
}

interface WrappedLine {
    words: VisibleWord[];
    width: number;
}

/**
 * Handles rendering of subtitles onto a canvas context.
 */
export class SubtitleRenderer {
    /**
     * Render subtitles for a specific time.
     * @param ctx Target context
     * @param currentTime Current video time in seconds
     * @param options Data needed for rendering
     */
    static render(ctx: CanvasRenderingContext2D, currentTime: number, options: RenderOptions): void {
        const { lines, words, template, width, height, textOptions = {} } = options;

        // Find active line - the entire line appears at once and stays fixed
        let activeLine: Line | undefined;
        let visibleWords: Word[] = [];

        if (lines && lines.length > 0) {
            // Find the line that should be displayed at this time
            // Extend the effective end time for short lines to ensure visibility
            const MIN_LINE_DISPLAY_DURATION = 0.15; // 150ms matches preview
            activeLine = lines.filter(line => {
                const actualDuration = line.endTime - line.startTime;
                const effectiveEndTime = actualDuration < MIN_LINE_DISPLAY_DURATION
                    ? line.startTime + MIN_LINE_DISPLAY_DURATION
                    : line.endTime;
                return currentTime >= line.startTime && currentTime <= effectiveEndTime;
            }).sort((a, b) => b.startTime - a.startTime)[0]; // Pick latest start time if overlaps
            if (activeLine) {
                visibleWords = activeLine.words;
            }
        } else if (words && words.length > 0) {
            // Fallback: group words into a single pseudo-line based on time window
            const windowStart = currentTime - 0.5;
            const windowEnd = currentTime + 2;
            visibleWords = words.filter(word =>
                word.end_time >= windowStart && word.start_time <= windowEnd
            );
        }

        if (visibleWords.length === 0) return;

        // Get font size scale from textOptions (default 1.0)
        const fontSizeScale = textOptions.fontSizeScale || 1.0;

        // Calculate font size based on video dimensions (uses smaller dimension to handle vertical video)
        // Apply user's font size scale setting
        const baseFontSize = Math.max(24, Math.min(width, height) / 15);
        const fontSize = Math.floor(baseFontSize * fontSizeScale);

        // Set up text rendering
        ctx.textBaseline = 'middle';
        const fontFamily = template?.config?.font?.family || "'Inter', sans-serif";
        ctx.font = `bold ${fontSize}px ${fontFamily}`;

        // Position at bottom of frame, respecting template config
        let bottomOffset = height * 0.1; // Default 10%

        if (template?.config?.position?.bottom) {
            const val = parseFloat(template.config.position.bottom);
            if (!isNaN(val)) {
                // Assumes % value like "10%"
                bottomOffset = height * (val / 100);
            }
        }

        // Calculate Y position
        // In CSS preview, bottom: 10% positions the container, and padding pushes text up
        // We add a padding offset (~2% of height) to match the visual position
        const paddingOffset = height * 0.02;
        const y = height - bottomOffset - (fontSize / 2) - paddingOffset;

        // Apply text transformations
        const transformedWords: Partial<VisibleWord>[] = visibleWords.map((w, idx) => {
            let text = w.text;
            // Capitalize first word of line
            if (textOptions.capitalizeFirst && idx === 0 && text.length > 0) {
                text = text.charAt(0).toUpperCase() + text.slice(1);
            }
            // Remove trailing punctuation from last word
            if (textOptions.removeTrailingPunctuation && idx === visibleWords.length - 1) {
                text = text.replace(/[.,!?;:]+$/, '');
            }
            return { ...w, displayText: text };
        });

        // Word wrapping to fit within the frame width (matches preview flex-wrap behavior)
        // Match CSS gap: 0.425em
        const gapWidth = fontSize * 0.425;
        const containerPadding = Math.round(fontSize * 0.25); // approx var(--spacing-md) at common sizes
        const maxLineWidth = Math.max(0, width - (containerPadding * 2));

        const wordsWithMetrics: VisibleWord[] = transformedWords.map(word => ({
            ...(word as Word),
            displayText: word.displayText || '',
            measuredWidth: ctx.measureText(word.displayText || '').width
        }));

        const wrappedLines: WrappedLine[] = [];
        let currentLine: WrappedLine = { words: [], width: 0 };

        for (const word of wordsWithMetrics) {
            const wordWidth = word.measuredWidth;
            const additionalWidth = currentLine.words.length > 0 ? gapWidth + wordWidth : wordWidth;

            if (currentLine.words.length > 0 && currentLine.width + additionalWidth > maxLineWidth) {
                wrappedLines.push(currentLine);
                currentLine = { words: [word], width: wordWidth };
            } else {
                currentLine.words.push(word);
                currentLine.width += additionalWidth;
            }
        }

        if (currentLine.words.length > 0) {
            wrappedLines.push(currentLine);
        }

        if (wrappedLines.length === 0) return;

        // Draw text shadow/outline for readability
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
        ctx.lineWidth = fontSize / 8;
        ctx.lineJoin = 'round';

        // Draw each line (bottom-aligned) and each word at its fixed position within the line
        const lineHeight = fontSize * 1.2;
        const totalLines = wrappedLines.length;

        for (let lineIndex = 0; lineIndex < wrappedLines.length; lineIndex++) {
            const line = wrappedLines[lineIndex];
            const startX = (width - line.width) / 2;
            const lineY = y - (lineHeight * (totalLines - 1 - lineIndex));

            let currentX = startX;

            for (let i = 0; i < line.words.length; i++) {
                const word = line.words[i];
                const wordText = word.displayText;
                const wordWidth = word.measuredWidth;

                // Determine word state for highlighting
                // Extend the effective end time for short words to ensure they're visible
                const MIN_HIGHLIGHT_DURATION = 0.15; // 150ms matches preview
                const actualDuration = word.end_time - word.start_time;
                const effectiveEndTime = actualDuration < MIN_HIGHLIGHT_DURATION
                    ? word.start_time + MIN_HIGHLIGHT_DURATION
                    : word.end_time;

                const isPast = effectiveEndTime < currentTime;
                const isCurrent = word.start_time <= currentTime && effectiveEndTime >= currentTime;

                // Get colors from template
                const colorFuture = template?.styles?.future?.color || 'rgba(255, 255, 255, 0.4)';
                const colorCurrent = template?.styles?.current?.color || '#00ff88';
                const colorPast = template?.styles?.past?.color || 'rgba(255, 255, 255, 0.6)';

                let color = colorFuture;
                let scale = 1;

                if (isCurrent) {
                    // Animate Transition from Future to Current (Color)
                    // Transition duration is 0.1s
                    const timeSinceStart = currentTime - word.start_time;
                    const transitionDuration = 0.1;

                    if (timeSinceStart < transitionDuration) {
                        const t = timeSinceStart / transitionDuration;
                        color = lerpColor(colorFuture, colorCurrent, easeOutQuad(t));
                    } else {
                        color = colorCurrent;
                    }

                    // Animate Karaoke Pop (Scale)
                    // Duration: 0.15s, ease-out
                    // 0% -> 1.0
                    // 50% -> 1.15
                    // 100% -> 1.1
                    const popDuration = 0.15;
                    if (timeSinceStart < popDuration) {
                        const progress = timeSinceStart / popDuration;
                        // const t = easeOutQuad(progress);

                        if (progress < 0.5) {
                            // 0 to 0.5 maps to Scale 1.0 to 1.15
                            const subProgress = progress / 0.5;
                            // Approximate simplified scaling logic
                            scale = 1.0 + (0.15 * easeOutQuad(subProgress));
                        } else {
                            // 0.5 -> 1.0: 1.15 -> 1.1
                            const subProgress = (progress - 0.5) / 0.5; // 0 to 1
                            scale = 1.15 - (0.05 * subProgress);
                        }
                    } else {
                        scale = 1.1;
                    }

                } else if (isPast) {
                    // Animate Transition from Current to Past (Color)
                    // Transition duration 0.1s
                    const timeSinceEnd = currentTime - effectiveEndTime;
                    const transitionDuration = 0.1;

                    if (timeSinceEnd < transitionDuration) {
                        const t = timeSinceEnd / transitionDuration;
                        color = lerpColor(colorCurrent, colorPast, easeOutQuad(t));
                    } else {
                        color = colorPast;
                    }

                    // Animate Karaoke Fade (Scale)
                    // Duration: 0.2s, ease-in
                    // From 1.1 to 1.0
                    const fadeDuration = 0.2;
                    if (timeSinceEnd < fadeDuration) {
                        const progress = timeSinceEnd / fadeDuration;
                        const t = easeInQuad(progress); // ease-in for exit
                        scale = 1.1 - (0.1 * t);
                    } else {
                        scale = 1.0;
                    }
                } else {
                    color = colorFuture;
                    scale = 1.0;
                }


                // Draw word at its fixed position (left-aligned within the centered line)
                ctx.save();
                ctx.textAlign = 'left';

                // Round coordinates for sharper rendering at low resolutions
                // This prevents sub-pixel anti-aliasing artifacts
                const drawX = Math.round(currentX);
                const drawY = Math.round(lineY);

                if (scale !== 1) {
                    // Scale around the word's center
                    // Use rounded center to match the rounded draw position
                    const wordCenterX = Math.round(drawX + wordWidth / 2);

                    ctx.translate(wordCenterX, drawY);
                    ctx.scale(scale, scale);
                    ctx.translate(-wordCenterX, -drawY);
                }

                // Stroke (outline)
                ctx.strokeText(wordText, drawX, drawY);

                // Fill
                ctx.fillStyle = color;
                ctx.fillText(wordText, drawX, drawY);

                ctx.restore();

                // Move to next word position (add gap between words)
                currentX += wordWidth;
                if (i < line.words.length - 1) {
                    currentX += gapWidth;
                }
            }
        }
    }
}

// --- Animation Helpers ---

function easeOutQuad(t: number): number {
    return t * (2 - t);
}

function easeInQuad(t: number): number {
    return t * t;
}

function parseColor(color: string): { r: number, g: number, b: number, a: number } {
    if (!color) return { r: 255, g: 255, b: 255, a: 1 };

    // Hex
    if (color.startsWith('#')) {
        const hex = color.slice(1);
        if (hex.length === 3) {
            return {
                r: parseInt(hex[0] + hex[0], 16),
                g: parseInt(hex[1] + hex[1], 16),
                b: parseInt(hex[2] + hex[2], 16),
                a: 1
            };
        }
        if (hex.length === 6) {
            return {
                r: parseInt(hex.slice(0, 2), 16),
                g: parseInt(hex.slice(2, 4), 16),
                b: parseInt(hex.slice(4, 6), 16),
                a: 1
            };
        }
        if (hex.length === 8) {
            return {
                r: parseInt(hex.slice(0, 2), 16),
                g: parseInt(hex.slice(2, 4), 16),
                b: parseInt(hex.slice(4, 6), 16),
                a: parseInt(hex.slice(6, 8), 16) / 255
            };
        }
    }

    // RGB/RGBA
    const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (match) {
        return {
            r: parseInt(match[1]),
            g: parseInt(match[2]),
            b: parseInt(match[3]),
            a: match[4] ? parseFloat(match[4]) : 1
        };
    }

    return { r: 255, g: 255, b: 255, a: 1 };
}

function lerpColor(c1: string, c2: string, t: number): string {
    const color1 = parseColor(c1);
    const color2 = parseColor(c2);

    t = Math.max(0, Math.min(1, t));

    const r = Math.round(color1.r + (color2.r - color1.r) * t);
    const g = Math.round(color1.g + (color2.g - color1.g) * t);
    const b = Math.round(color1.b + (color2.b - color1.b) * t);
    const a = color1.a + (color2.a - color1.a) * t;

    return `rgba(${r}, ${g}, ${b}, ${a})`;
}
