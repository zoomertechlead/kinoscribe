/**
 * Type declarations for videoExporter.js
 * This file provides TypeScript type information for the JavaScript module.
 */

import type { VideoExporterOptions } from '../types/export';

/**
 * Check if WebCodecs API is available.
 */
export function isWebCodecsSupported(): boolean;

/**
 * Video Exporter class for rendering subtitles onto video.
 */
export class VideoExporter {
    canvas: HTMLCanvasElement | null;
    ctx: CanvasRenderingContext2D | null;
    abortController: AbortController | null;

    constructor();

    /**
     * Export video with burned-in subtitles.
     * @param options - Export options
     * @returns Blob containing the exported video
     */
    export(options: VideoExporterOptions): Promise<Blob>;

    /**
     * Cancel ongoing export.
     */
    cancel(): void;
}

/**
 * Download a blob as a file.
 * @param blob - The blob to download
 * @param filename - Filename for the download
 */
export function downloadBlob(blob: Blob, filename: string): void;
