/**
 * Types for video export functionality.
 */

import type { Line, Word } from './transcription';
import type { KaraokeTemplate } from './template';

/**
 * Text processing options for subtitle rendering.
 */
export interface TextOptions {
    capitalizeFirst?: boolean;
    removeTrailingPunctuation?: boolean;
    isAllCaps?: boolean;
    fontSizeScale?: number;
    subtitlePosition?: number;
}

/**
 * Options passed to the VideoExporter.export() method.
 */
export interface VideoExporterOptions {
    videoFile: File;
    lines: Line[];
    words: Word[];
    template: KaraokeTemplate;
    textOptions?: TextOptions;
    forceSoftwareDecoder?: boolean;
    onProgress?: (progress: number) => void;
}

/**
 * Options passed to the exportVideo store action.
 */
export interface ExportOptions {
    videoFile: File;
    lines: Line[];
    words: Word[];
    template: KaraokeTemplate;
    textOptions?: TextOptions;
    filename?: string;
    onDisposeModel?: () => Promise<void>;
}

/**
 * Export state slice interface.
 */
export interface ExportState {
    // State
    isExporting: boolean;
    exportProgress: number;
    exportStatus: string;
    exportError: string | null;

    // Actions
    exportVideo: (options: ExportOptions) => Promise<Blob | null>;
    cancelExport: () => void;
}
