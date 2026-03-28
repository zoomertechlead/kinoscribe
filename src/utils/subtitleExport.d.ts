import type { Word } from '../types/transcription';

/**
 * Options for grouping words into subtitle segments.
 */
export interface SegmentGroupingOptions {
    /** Maximum words per subtitle segment (default: 8) */
    maxWordsPerSegment?: number;
    /** Maximum segment duration in seconds (default: 5) */
    maxDuration?: number;
    /** Minimum gap between segments in seconds (default: 0.5) */
    minGap?: number;
}

/**
 * Subtitle segment.
 */
export interface SubtitleSegment {
    words: Word[];
    startTime: number;
    endTime: number;
    text: string;
}

/**
 * Group words into subtitle segments based on timing and length.
 */
export function groupWordsIntoSegments(
    words: Word[],
    options?: SegmentGroupingOptions
): SubtitleSegment[];

/**
 * Convert transcription to SRT format.
 */
export function toSrt(words: Word[], options?: SegmentGroupingOptions): string;

/**
 * Convert transcription to VTT format.
 */
export function toVtt(words: Word[], options?: SegmentGroupingOptions): string;

/**
 * Download subtitles as a file.
 */
export function downloadSubtitles(
    content: string,
    filename: string,
    mimeType?: string
): void;

/**
 * Export transcription as SRT file.
 * Note: This function downloads the file directly, returning the SRT content string.
 */
export function exportAsSrt(
    words: Word[],
    filename?: string,
    options?: SegmentGroupingOptions
): string;

/**
 * Export transcription as VTT file.
 * Note: This function downloads the file directly, returning the VTT content string.
 */
export function exportAsVtt(
    words: Word[],
    filename?: string,
    options?: SegmentGroupingOptions
): string;

/**
 * Convert transcription to plain text (no timestamps).
 */
export function toPlainText(words: Word[]): string;

/**
 * Export transcription as plain text file (no timestamps).
 * Note: This function downloads the file directly, returning the text content.
 */
export function exportAsPlainText(words: Word[], filename?: string): string;
