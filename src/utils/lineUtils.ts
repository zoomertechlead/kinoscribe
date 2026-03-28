/**
 * Line Utilities for Transcription
 * Groups words into subtitle lines based on pauses and character limits.
 */

import type { Line, Word } from '../types/transcription';

/**
 * Options for line grouping.
 */
export interface LineGroupingOptions {
    pauseThreshold?: number;
    maxChars?: number;
}

/**
 * Default configuration for line grouping.
 */
export const LINE_DEFAULTS: Required<LineGroupingOptions> = {
    pauseThreshold: 0.5,  // Seconds of pause to trigger new line
    maxChars: 28,         // Max characters per line (shorter lines for readability)
};

/**
 * Generate unique ID.
 */
export const generateId = (): string => `line_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

/**
 * Group words into lines based on pause duration and character limits.
 * @param words - Word objects with { text, start_time, end_time }
 * @param options - Grouping options
 * @returns Array of line objects
 */
export function groupWordsIntoLines(words: Word[], options: LineGroupingOptions = {}): Line[] {
    if (!words || words.length === 0) return [];

    const { pauseThreshold = LINE_DEFAULTS.pauseThreshold, maxChars = LINE_DEFAULTS.maxChars } = options;
    const lines: Line[] = [];
    let currentLine: Line | null = null;
    let currentChars = 0;

    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const prevWord = i > 0 ? words[i - 1] : null;
        const wordLength = word.text.length;

        // Calculate gap from previous word
        const gap = prevWord ? word.start_time - prevWord.end_time : 0;

        // Check if previous word ends with a comma
        const prevEndsWithComma = prevWord && prevWord.text.endsWith(',');

        // Determine if we should start a new line
        const shouldStartNewLine =
            !currentLine ||
            gap >= pauseThreshold ||
            prevEndsWithComma ||
            (currentChars + wordLength + 1) > maxChars;

        if (shouldStartNewLine) {
            // Save current line if exists
            if (currentLine && currentLine.words.length > 0) {
                currentLine.text = currentLine.words.map(w => w.text).join(' ');
                currentLine.endTime = currentLine.words[currentLine.words.length - 1].end_time;
                lines.push(currentLine);
            }

            // Start new line
            currentLine = {
                id: generateId(),
                startTime: word.start_time,
                endTime: word.end_time,
                text: '',
                words: [],
            };
            currentChars = 0;
        }

        // Add word to current line
        currentLine!.words.push(word);
        currentChars += wordLength + (currentLine!.words.length > 1 ? 1 : 0);
    }

    // Push last line
    if (currentLine && currentLine.words.length > 0) {
        currentLine.text = currentLine.words.map(w => w.text).join(' ');
        currentLine.endTime = currentLine.words[currentLine.words.length - 1].end_time;
        lines.push(currentLine);
    }

    return lines;
}

/**
 * Update a line's text while preserving word timings exactly.
 * - Deleted words: remaining words keep their exact original timing
 * - Added words: share timing slot with adjacent word (no recalculation)
 * @param line - The line to update
 * @param newText - New text for the line
 * @returns Updated line
 */
export function updateLineText(line: Line, newText: string): Line {
    const newWordTexts = newText.trim().split(/\s+/).filter(Boolean);
    const oldWords = line.words || [];

    // If no words, return early
    if (newWordTexts.length === 0) {
        return {
            ...line,
            text: '',
            words: [],
        };
    }

    // Same word count - preserve all timing exactly, just update text
    if (newWordTexts.length === oldWords.length) {
        const updatedWords = oldWords.map((word, index) => ({
            ...word,
            text: newWordTexts[index],
        }));

        return {
            ...line,
            text: newText.trim(),
            words: updatedWords,
        };
    }

    // Fewer words (deletion) - preserve exact timing for remaining words
    if (newWordTexts.length < oldWords.length) {
        const updatedWords = newWordTexts.map((text, i) => {
            // Use the timing from the old word at same position, or the last available
            const oldWord = oldWords[i] || oldWords[oldWords.length - 1];
            return {
                ...oldWord,
                text,
            };
        });

        return {
            ...line,
            text: newText.trim(),
            words: updatedWords,
        };
    }

    // More words (addition) - merge extra words into existing timing slots
    // Each old word's timing slot may contain one or more new words
    const updatedWords: Word[] = [];
    const wordsPerSlot = newWordTexts.length / oldWords.length;

    for (let i = 0; i < oldWords.length; i++) {
        const oldWord = oldWords[i];
        // Determine which new words fall into this timing slot
        const slotStart = Math.floor(i * wordsPerSlot);
        const slotEnd = Math.floor((i + 1) * wordsPerSlot);

        // Combine all words in this slot into one word with the old timing
        const slotWords = newWordTexts.slice(slotStart, slotEnd);
        if (slotWords.length > 0) {
            updatedWords.push({
                ...oldWord,
                text: slotWords.join(' '), // Merge words that share this timing slot
            });
        }
    }

    // Handle any remaining words at the end (assign to last slot)
    const coveredCount = Math.floor(oldWords.length * wordsPerSlot);
    if (coveredCount < newWordTexts.length && updatedWords.length > 0) {
        const lastWord = updatedWords[updatedWords.length - 1];
        const remainingWords = newWordTexts.slice(coveredCount);
        lastWord.text = lastWord.text + ' ' + remainingWords.join(' ');
    }

    return {
        ...line,
        text: newText.trim(),
        words: updatedWords,
    };
}

/**
 * Update a line's start time and shift all word timings.
 * @param line - The line to update
 * @param newStartTime - New start time in seconds
 * @returns Updated line
 */
export function updateLineStartTime(line: Line, newStartTime: number): Line {
    const offset = newStartTime - line.startTime;
    const updatedWords = line.words.map(word => ({
        ...word,
        start_time: word.start_time + offset,
        end_time: word.end_time + offset,
    }));

    return {
        ...line,
        startTime: newStartTime,
        endTime: line.endTime + offset,
        words: updatedWords,
    };
}

/**
 * Update a line's end time.
 * This does NOT shift word timings, it only extends/shrinks the duration of the line (the gap after the last word).
 * @param line - The line to update
 * @param newEndTime - New end time in seconds
 * @returns Updated line
 */
export function updateLineEndTime(line: Line, newEndTime: number): Line {
    return {
        ...line,
        endTime: newEndTime,
    };
}

/**
 * Minimum duration (in seconds) a line should be displayed.
 * Lines shorter than this will have their endTime extended for display purposes.
 */
export const MIN_LINE_DISPLAY_DURATION = 0.15; // 150ms matches word-level handling

/**
 * Find the active line for a given time.
 * For very short lines, extends the effective end time to ensure visibility.
 * @param lines - Array of lines
 * @param currentTime - Current playback time
 * @returns Active line or null
 */
export function getActiveLine(lines: Line[], currentTime: number): Line | null {
    const activeLines = lines.filter(line => {
        const actualDuration = line.endTime - line.startTime;
        // Extend the effective end time for short lines
        const effectiveEndTime = actualDuration < MIN_LINE_DISPLAY_DURATION
            ? line.startTime + MIN_LINE_DISPLAY_DURATION
            : line.endTime;

        // Use inclusive check. Overlaps are resolved by sorting.
        return currentTime >= line.startTime && currentTime <= effectiveEndTime;
    });

    if (activeLines.length === 0) return null;

    // If overlap, prioritize the line that starts *later*.
    // This allows a new line to "take over" immediately even if the previous one overlaps.
    // Also ensures we don't get stuck on the old line at the exact boundary.
    if (activeLines.length > 1) {
        return activeLines.sort((a, b) => b.startTime - a.startTime)[0];
    }

    return activeLines[0];
}

/**
 * Flatten lines back to words array.
 * @param lines - Array of lines
 * @returns Flattened words array
 */
export function flattenLinesToWords(lines: Line[]): Word[] {
    return lines.flatMap(line => line.words);
}

/**
 * Split a line into two based on a character cursor index.
 * Splits at the nearest word boundary to preserve timestamps.
 * @param line - The line to split
 * @param cursorIndex - Character index in the line text
 * @returns Array of two new line objects (or one if split is at ends)
 */
export function splitLineInTwo(line: Line, cursorIndex: number): Line[] {
    if (!line || !line.words) return [line];

    // normalize text
    const text = line.text;
    if (cursorIndex <= 0) return [line]; // Split at start -> no change
    if (cursorIndex >= text.length) return [line]; // Split at end

    // Find split point in words
    let currentLength = 0;
    let splitWordIndex = line.words.length;

    for (let i = 0; i < line.words.length; i++) {
        const word = line.words[i];
        const wordLength = word.text.length;

        // Check if cursor is before this word (in previous space)
        if (cursorIndex <= currentLength) {
            splitWordIndex = i;
            break;
        }

        // Check if cursor is inside this word
        if (cursorIndex < currentLength + wordLength) {
            // Cursor is inside the word.
            // Decision: Split AFTER this word if cursor is > 50% through, else BEFORE.
            const offsetInWord = cursorIndex - currentLength;
            if (offsetInWord > wordLength / 2) {
                splitWordIndex = i + 1;
            } else {
                splitWordIndex = i;
            }
            break;
        }

        currentLength += wordLength + 1; // +1 for space
    }

    if (splitWordIndex === 0 || splitWordIndex === line.words.length) {
        // Effective split is at start or end, return original
        return [line];
    }

    const words1 = line.words.slice(0, splitWordIndex);
    const words2 = line.words.slice(splitWordIndex);

    const line1: Line = {
        id: generateId(),
        startTime: words1[0].start_time,
        endTime: words1[words1.length - 1].end_time,
        text: words1.map(w => w.text).join(' '),
        words: words1
    };

    const line2: Line = {
        id: generateId(),
        startTime: words2[0].start_time,
        endTime: words2[words2.length - 1].end_time,
        text: words2.map(w => w.text).join(' '),
        words: words2
    };

    return [line1, line2];
}

/**
 * Merge two lines into one.
 * @param line1 - First line
 * @param line2 - Second line
 * @returns Merged line
 */
export function mergeTwoLines(line1: Line | null, line2: Line | null): Line | null {
    if (!line1) return line2;
    if (!line2) return line1;

    const words = [...line1.words, ...line2.words];
    const text = words.map(w => w.text).join(' ');

    return {
        id: line1.id, // Keep first ID
        startTime: line1.startTime,
        endTime: line2.endTime,
        text: text,
        words: words
    };
}

export default {
    groupWordsIntoLines,
    updateLineText,
    updateLineStartTime,
    updateLineEndTime,
    getActiveLine,
    flattenLinesToWords,
    splitLineInTwo,
    mergeTwoLines,
    generateId,
    LINE_DEFAULTS,
};
