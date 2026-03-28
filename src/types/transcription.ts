/**
 * Core types for transcription data and state management.
 */

/**
 * A single word with its timing and confidence.
 */
export interface Word {
    text: string;
    start_time: number;
    end_time: number;
    confidence?: number;
}

/**
 * A line (subtitle) composed of one or more words.
 */
export interface Line {
    id: string;
    startTime: number;
    endTime: number;
    text: string;
    words: Word[];
}

/**
 * Voice Activity Detection segment.
 */
export interface VADSegment {
    start: number;
    end: number;
}

/**
 * Result returned by the transcription worker.
 */
export interface TranscriptionResult {
    words: Word[];
    text?: string;
}

/**
 * Stages of model loading.
 */
export type ModelStage = 'init' | 'downloading' | 'loading' | 'warmup' | 'ready';

/**
 * Result from hardware estimator.
 */
export interface LoadTimeEstimate {
    duration: number;
    tier?: string;
    deviceName: string;
}

/**
 * State slice for transcription.
 */
export interface TranscriptionState {
    // Model State
    isModelLoading: boolean;
    isModelReady: boolean;
    modelProgress: number;
    modelProgressText: string;
    modelStage: ModelStage;
    estimatedLoadTime: LoadTimeEstimate | null;
    elapsedLoadTime: number;

    // Transcription State
    isTranscribing: boolean;
    transcriptionProgress: number;
    transcription: TranscriptionResult | null;
    transcriptionStatus: string;
    vadSegments: VADSegment[];
    error: string | null;

    // Lines State
    lines: Line[];

    // History State
    history: Line[][];
    future: Line[][];

    // Actions
    initWorker: () => void;
    disposeModel: () => Promise<void>;
    postToWorker: <T = unknown>(type: string, payload?: unknown) => Promise<T>;
    loadModel: (options?: Record<string, unknown>) => Promise<{ success: boolean }>;
    transcribe: (audioData: Float32Array, options?: Record<string, unknown>) => Promise<TranscriptionResult>;
    clearTranscription: () => void;
    pushHistory: () => void;
    undo: () => void;
    redo: () => void;
    updateLine: (lineId: string, updates: { text?: string; startTime?: number; endTime?: number }) => void;
    deleteLine: (lineId: string) => void;
    splitLine: (lineId: string, cursorIndex: number) => void;
    mergeLines: (index: number) => void;
    splitAllLinesToWords: () => void;
    regroupLines: (options?: Record<string, unknown>) => void;
}
