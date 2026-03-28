import type { StateCreator } from 'zustand';
import type { Line, ModelStage, TranscriptionResult, TranscriptionState, Word } from '../types/transcription';
import { groupWordsIntoLines, updateLineText, updateLineStartTime, updateLineEndTime, flattenLinesToWords, splitLineInTwo, mergeTwoLines } from '../utils/lineUtils';
import { estimateLoadTime } from '../utils/hardwareEstimator';

// Worker and interaction state (kept outside store state)
let worker: Worker | null = null;
const pendingPromises = new Map<string, { resolve: (value: unknown) => void; reject: (reason?: unknown) => void }>();
let loadPromise: Promise<{ success: boolean }> | null = null;
let lastLoadOptions: Record<string, unknown> | null = null;
let loadTimer: ReturnType<typeof setInterval> | null = null;
let loadStartTime = 0;

type TranscriptionSliceCreator = StateCreator<TranscriptionState, [], [], TranscriptionState>;

export const createTranscriptionSlice: TranscriptionSliceCreator = (set, get) => ({
    // Model State
    isModelLoading: false,
    isModelReady: false,
    modelProgress: 0,
    modelProgressText: '',
    modelStage: 'init' as ModelStage,
    estimatedLoadTime: null,
    elapsedLoadTime: 0,

    // Transcription State
    isTranscribing: false,
    transcriptionProgress: 0,
    transcription: null,
    transcriptionStatus: '',
    vadSegments: [],
    error: null,

    // Lines State
    lines: [],

    // History State
    history: [],
    future: [],

    // Actions

    // Initialize Worker
    initWorker: () => {
        if (worker) return;

        worker = new Worker(new URL('../workers/transcriptionWorker.ts', import.meta.url), { type: 'module' });

        worker.onmessage = (e: MessageEvent) => {
            const { type, payload, error: errorMsg, id } = e.data;

            if (type === 'progress') {
                set({
                    modelProgress: payload.progress,
                    modelProgressText: payload.text
                });
                if (payload.stage) {
                    set({ modelStage: payload.stage as ModelStage });
                }

                if (payload.stage === 'loading' && !loadTimer) {
                    loadStartTime = Date.now();
                    loadTimer = setInterval(() => {
                        set({ elapsedLoadTime: (Date.now() - loadStartTime) / 1000 });
                    }, 100);
                }
            } else if (type === 'transcriptionStatus') {
                set({ transcriptionStatus: payload });
            } else if (type === 'transcriptionProgress') {
                set({ transcriptionProgress: payload });
            } else if (type === 'vadSegments') {
                set({ vadSegments: payload });
            } else if (type === 'response') {
                const resolver = pendingPromises.get(id);
                if (resolver) {
                    resolver.resolve(payload);
                    pendingPromises.delete(id);
                }
            } else if (type === 'error') {
                const resolver = pendingPromises.get(id);
                if (resolver) {
                    resolver.reject(new Error(errorMsg));
                    pendingPromises.delete(id);
                } else {
                    console.error('Worker error:', errorMsg);
                    set({
                        error: errorMsg,
                        isModelLoading: false,
                        isTranscribing: false
                    });
                }
            }
        };

        worker.onerror = (err: ErrorEvent) => {
            console.error('Worker error (uncaught):', err);
            set({
                error: `Worker error: ${err.message}`,
                isModelLoading: false,
                isTranscribing: false
            });
        };
    },

    disposeModel: async () => {
        console.log('[useTranscription] Disposing model via worker...');
        try {
            await get().postToWorker('dispose');
            set({
                isModelReady: false,
                modelStage: 'init'
            });
            console.log('[useTranscription] Model disposed');
        } catch (err) {
            console.warn('[useTranscription] Failed to dispose model:', err);
        }
    },

    postToWorker: <T = unknown>(type: string, payload?: unknown): Promise<T> => {
        return new Promise((resolve, reject) => {
            if (!worker) {
                // Try initializing if not ready (auto-init)
                get().initWorker();
                if (!worker) {
                    reject(new Error('Worker not initialized'));
                    return;
                }
            }
            const id = Math.random().toString(36).substring(7);
            pendingPromises.set(id, { resolve: resolve as (value: unknown) => void, reject });
            worker.postMessage({ type, id, payload });
        });
    },

    loadModel: async (options = {}) => {
        const mergedOptions = { ...(lastLoadOptions || {}), ...options };
        lastLoadOptions = mergedOptions;
        const state = get();

        if (state.isModelReady) return Promise.resolve({ success: true });
        if (state.isModelLoading && loadPromise) return loadPromise;

        const promise = (async () => {
            set({
                isModelLoading: true,
                isModelReady: false,
                error: null,
                modelProgress: 0,
                modelProgressText: 'Preparing model — you can upload now',
                modelStage: 'init',
                elapsedLoadTime: 0
            });

            try {
                const estimate = await estimateLoadTime();
                set({ estimatedLoadTime: estimate });

                await get().postToWorker('loadModel', {
                    ...mergedOptions,
                    cpuThreads: Math.max(1, (navigator.hardwareConcurrency || 8) - 2),
                });

                set({
                    isModelReady: true,
                    modelProgressText: 'Model ready',
                    modelStage: 'ready'
                });

                return { success: true };
            } catch (err) {
                console.error('Failed to load model:', err);
                set({
                    error: `Failed to load model: ${(err as Error).message}`,
                    isModelReady: false
                });
                throw err;
            } finally {
                if (loadTimer) {
                    clearInterval(loadTimer);
                    loadTimer = null;
                }
                loadPromise = null;
                set({ isModelLoading: false });
            }
        })();

        loadPromise = promise;
        return promise;
    },

    transcribe: async (audioData: Float32Array, options = {}) => {
        const state = get();
        // Ensure model is loaded
        if (!state.isModelReady) {
            if (loadPromise) {
                await loadPromise;
            } else {
                await get().loadModel(lastLoadOptions || {});
            }
        }

        set({
            isTranscribing: true,
            transcriptionProgress: 0,
            transcriptionStatus: 'Initializing transcription...',
            error: null
        });

        try {
            console.log(`[useTranscription] Audio data length: ${audioData.length}`);

            const result = await get().postToWorker<TranscriptionResult>('transcribe', { audioData, options });

            set({
                transcription: result,
                transcriptionProgress: 100,
                lines: groupWordsIntoLines(result.words || []) as Line[]
            });

            return result;
        } catch (err) {
            console.error('Transcription failed:', err);
            set({ error: `Transcription failed: ${(err as Error).message}` });
            throw err;
        } finally {
            set({ isTranscribing: false });
        }
    },

    clearTranscription: () => {
        set({
            transcription: null,
            transcriptionProgress: 0,
            transcriptionStatus: '',
            vadSegments: [],
            lines: []
        });
    },

    // Editor Actions
    pushHistory: () => {
        set((state) => ({
            history: [...state.history, state.lines],
            future: []
        }));
    },

    undo: () => {
        set((state) => {
            if (state.history.length === 0) return {};
            const previous = state.history[state.history.length - 1];
            return {
                future: [...state.future, state.lines],
                lines: previous,
                history: state.history.slice(0, -1)
            };
        });
    },

    redo: () => {
        set((state) => {
            if (state.future.length === 0) return {};
            const next = state.future[state.future.length - 1];
            return {
                history: [...state.history, state.lines],
                lines: next,
                future: state.future.slice(0, -1)
            };
        });
    },

    updateLine: (lineId: string, updates: { text?: string; startTime?: number; endTime?: number }) => {
        get().pushHistory();
        set((state) => ({
            lines: state.lines.map((line: Line) => {
                if (line.id !== lineId) return line;
                let updatedLine: Line = line;
                if (updates.text !== undefined) updatedLine = updateLineText(updatedLine, updates.text) as Line;
                if (updates.startTime !== undefined) updatedLine = updateLineStartTime(updatedLine, updates.startTime) as Line;
                if (updates.endTime !== undefined) updatedLine = updateLineEndTime(updatedLine, updates.endTime) as Line;
                return updatedLine;
            })
        }));
    },

    deleteLine: (lineId: string) => {
        get().pushHistory();
        set((state) => ({
            lines: state.lines.filter((l: Line) => l.id !== lineId)
        }));
    },

    splitLine: (lineId: string, cursorIndex: number) => {
        get().pushHistory();
        set((state) => {
            const index = state.lines.findIndex((l: Line) => l.id === lineId);
            if (index === -1) return {};

            const lineToSplit = state.lines[index];
            const newLines = splitLineInTwo(lineToSplit, cursorIndex) as Line[];

            const result = [...state.lines];
            result.splice(index, 1, ...newLines);
            return { lines: result };
        });
    },

    mergeLines: (index: number) => {
        get().pushHistory();
        set((state) => {
            if (index < 0 || index >= state.lines.length - 1) return {};
            const line1 = state.lines[index];
            const line2 = state.lines[index + 1];
            const merged = mergeTwoLines(line1, line2) as Line;

            const result = [...state.lines];
            result.splice(index, 2, merged);
            return { lines: result };
        });
    },

    splitAllLinesToWords: () => {
        get().pushHistory();
        set((state) => {
            const allWords = flattenLinesToWords(state.lines) as Word[];
            const newLines: Line[] = allWords.map((word: Word, index: number) => ({
                id: `split-${Date.now()}-${index}`,
                startTime: word.start_time,
                endTime: word.end_time,
                text: word.text,
                words: [word]
            }));
            return { lines: newLines };
        });
    },

    regroupLines: (options = {}) => {
        get().pushHistory();
        set((state) => {
            const allWords = flattenLinesToWords(state.lines) as Word[];
            const regrouped = groupWordsIntoLines(allWords, options) as Line[];
            return { lines: regrouped };
        });
    },
});
