/**
 * Type declarations for audioExtractor.js
 */

/**
 * Options for audio extraction.
 */
export interface ExtractAudioOptions {
    /** Progress callback (0-1) */
    onProgress?: (progress: number) => void;
}

/**
 * Extract audio from a video/audio file and convert to 16kHz mono PCM.
 * @param file - The video or audio file to extract audio from
 * @param options - Options for extraction
 * @returns 16kHz mono PCM audio data
 */
export function extractAudio(file: File | Blob, options?: ExtractAudioOptions): Promise<Float32Array>;

/**
 * Get audio duration from a file without fully decoding.
 * @param file - The audio/video file
 * @returns Duration in seconds
 */
export function getAudioDuration(file: File | Blob): Promise<number>;
