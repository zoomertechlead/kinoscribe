import type { StateCreator } from 'zustand';
import type { ExportState, ExportOptions } from '../types/export';
import { VideoExporter, isWebCodecsSupported, downloadBlob } from '../utils/videoExporter';

// Exporter instance kept outside store state
let exporter: VideoExporter | null = null;

type ExportSliceCreator = StateCreator<ExportState, [], [], ExportState>;

export const createExportSlice: ExportSliceCreator = (set) => ({
    // State
    isExporting: false,
    exportProgress: 0,
    exportStatus: '',
    exportError: null,

    exportVideo: async (options: ExportOptions): Promise<Blob | null> => {
        const {
            videoFile,
            lines,
            words,
            template,
            textOptions = {},
            filename = 'kinoscribe-export',
            onDisposeModel
        } = options;

        if (!isWebCodecsSupported()) {
            set({ exportError: 'WebCodecs API is not supported. Please use Chrome or Edge.' });
            return null;
        }

        if (!videoFile) {
            set({ exportError: 'No video file provided' });
            return null;
        }

        if (!words || words.length === 0) {
            set({ exportError: 'No transcription data available' });
            return null;
        }

        set({
            isExporting: true,
            exportProgress: 0,
            exportStatus: 'Initializing export...',
            exportError: null
        });

        // Helper to check if error is memory-related
        const isMemoryError = (err: unknown): boolean => {
            const msg = (err as Error)?.message?.toLowerCase() || '';
            return msg.includes('out of memory') ||
                msg.includes('context lost') ||
                msg.includes('gpu') ||
                msg.includes('webgl') ||
                msg.includes('allocation failed');
        };

        // Helper to check if error is a decoding error
        const isDecodingError = (err: unknown): boolean => {
            const msg = (err as Error)?.message || '';
            return msg.includes('Decoding error') ||
                msg.includes('decoding failed');
        };

        try {
            exporter = new VideoExporter();
            set({ exportStatus: 'Processing video frames...' });

            const doExport = async (forceSoftware = false): Promise<Blob> => {
                // TODO: Remove 'as any' cast after videoExporter.js is migrated to TypeScript
                return await (exporter!.export as (options: unknown) => Promise<Blob>)({
                    videoFile,
                    lines,
                    words,
                    template,
                    textOptions,
                    forceSoftwareDecoder: forceSoftware,
                    onProgress: (progress: number) => {
                        set({ exportProgress: Math.round(progress * 100) });
                        if (progress < 0.5) {
                            set({ exportStatus: `Decoding and rendering frames${forceSoftware ? ' (software)' : ''}...` });
                        } else if (progress < 0.9) {
                            set({ exportStatus: 'Encoding video...' });
                        } else {
                            set({ exportStatus: 'Finalizing...' });
                        }
                    }
                });
            };

            let videoBlob: Blob;
            let hasDisposedModel = false;

            try {
                videoBlob = await doExport(false);
            } catch (hwError) {
                // Check if this is a memory-related error
                if (isMemoryError(hwError) && onDisposeModel && !hasDisposedModel) {
                    console.warn('[VideoExport] GPU memory error detected, disposing model and retrying...');
                    set({
                        exportStatus: 'Memory pressure detected, freeing resources...',
                        exportProgress: 0
                    });

                    await onDisposeModel();
                    hasDisposedModel = true;

                    // Allow time for GPU resources to be garbage collected
                    await new Promise(resolve => setTimeout(resolve, 500));

                    // Retry with fresh exporter
                    exporter = new VideoExporter();
                    videoBlob = await doExport(false);
                }
                // Check if this is a decoding error that might benefit from software decoder
                else if (isDecodingError(hwError)) {
                    console.warn('[VideoExport] Hardware decoding failed, retrying with software decoder...');
                    set({
                        exportStatus: 'Hardware decoder failed, retrying with software decoder...',
                        exportProgress: 0
                    });

                    // Create a fresh exporter for the retry
                    exporter = new VideoExporter();
                    videoBlob = await doExport(true);
                } else {
                    throw hwError;
                }
            }

            set({ exportStatus: 'Export complete!' });
            downloadBlob(videoBlob, `${filename}.mp4`);
            return videoBlob;

        } catch (err) {
            console.error('Export failed:', err);
            set({ exportError: `Export failed: ${(err as Error).message}` });
            return null;
        } finally {
            set({ isExporting: false });
            exporter = null;
        }
    },

    cancelExport: () => {
        if (exporter) {
            exporter.cancel();
            set({
                isExporting: false,
                exportStatus: 'Export cancelled'
            });
        }
    }
});
