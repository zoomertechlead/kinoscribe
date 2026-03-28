/* eslint-disable no-restricted-globals */
import { ParakeetModel, getParakeetModel } from 'parakeet.js';
import { shouldChunkAudio, chunkAudioBySpeech, mergeChunkResults, applyTimingOffset } from '../utils/audioChunker';
import type { TranscriptionResult } from '../types/transcription';
import type { AudioSegment, ChunkResult } from '../utils/audioChunker';

// Define Worker Context
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ctx: Worker = self as any;

// Helper for formatting file size speed
const formatSpeed = (bytesPerSec: number): string => {
    if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
};

// Helper for formatting time
const formatDuration = (seconds: number): string => {
    if (!isFinite(seconds) || seconds < 0) return 'calculating...';
    if (seconds < 60) return `${Math.round(seconds)}s`;
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return `${mins}m ${secs}s`;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let model: any = null;

ctx.onmessage = async (e: MessageEvent) => {
    const { type, id, payload } = e.data;

    try {
        if (type === 'loadModel') {
            await handleLoadModel(payload);
            ctx.postMessage({ type: 'response', id, payload: { success: true } });
        } else if (type === 'transcribe') {
            const result = await handleTranscribe(payload);
            ctx.postMessage({ type: 'response', id, payload: result });
        } else if (type === 'dispose') {
            if (model) {
                await model.dispose();
                model = null;
            }
            ctx.postMessage({ type: 'response', id, payload: { success: true } });
        }
    } catch (err: unknown) {
        console.error('Worker error:', err);
        const errorMessage = err instanceof Error ? err.message : String(err);
        ctx.postMessage({ type: 'error', id, error: errorMessage });
    }
};

interface LoadModelOptions {
    repoId?: string;
    backend?: string;
    encoderQuant?: string;
    decoderQuant?: string;
    preprocessor?: string;
    baseUrl?: string;
    cpuThreads?: number;
}

interface TranscribePayload {
    audioData: Float32Array;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    options?: any;
}

async function handleLoadModel(options: LoadModelOptions): Promise<void> {
    const {
        repoId = 'istupakov/parakeet-tdt-0.6b-v2-onnx',
        backend = 'webgpu-hybrid',
        encoderQuant = 'fp32',
        decoderQuant = 'int8',
        preprocessor = 'nemo128',
        cpuThreads
    } = options;

    ctx.postMessage({ type: 'progress', payload: { stage: 'init', text: 'Diagnosing hardware...', progress: 0 } });

    // Download
    let currentFile = '';
    let fileStartTime = 0;

    const modelUrls = await getParakeetModel(repoId, {
        encoderQuant: encoderQuant as 'fp32' | 'fp16' | 'q8' | 'int8',
        decoderQuant: decoderQuant as 'fp32' | 'fp16' | 'q8' | 'int8',
        preprocessor: preprocessor as 'nemo128' | 'nemo80',
        baseUrl: options.baseUrl,
        progress: (info: { loaded: number, total: number, file: string }) => {
            const { loaded, total, file } = info;
            const now = Date.now();
            if (file !== currentFile) {
                currentFile = file;
                fileStartTime = now;
            }
            const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
            const elapsedSeconds = (now - fileStartTime) / 1000;
            const speed = elapsedSeconds > 0 ? loaded / elapsedSeconds : 0;
            const remainingBytes = total - loaded;
            const eta = speed > 0 ? remainingBytes / speed : 0;

            ctx.postMessage({
                type: 'progress',
                payload: {
                    stage: 'downloading',
                    text: `Downloading ${file}: ${pct}% (${formatSpeed(speed)}, ${formatDuration(eta)} left)`,
                    progress: pct
                }
            });
        }
    });

    ctx.postMessage({ type: 'progress', payload: { stage: 'loading', text: 'Creating model sessions...', progress: 0 } });

    model = await ParakeetModel.fromUrls({
        ...modelUrls.urls,
        // @ts-expect-error filenames might not be in the type definition but is required/supported runtime
        filenames: modelUrls.filenames,
        backend: backend as 'wasm' | 'webgpu',
        wasmPaths: self.location.origin + '/models/',
        cpuThreads,
        verbose: false,
    });

    ctx.postMessage({ type: 'progress', payload: { stage: 'warmup', text: 'Warming up model...', progress: 0 } });

    // Warm-up
    const silentAudio = new Float32Array(16000);
    await model.transcribe(silentAudio, 16000);

    ctx.postMessage({ type: 'progress', payload: { stage: 'ready', text: 'Model ready', progress: 100 } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function handleTranscribe(payload: TranscribePayload): Promise<TranscriptionResult> {
    if (!model) throw new Error('Model not loaded');
    const { audioData, options = {} } = payload;
    const { sampleRate = 16000 } = options;

    // Check for chunking
    if (shouldChunkAudio(audioData, sampleRate)) {
        ctx.postMessage({ type: 'transcriptionStatus', payload: 'Scanning audio for speech (VAD)...' });

        const segments: AudioSegment[] = await chunkAudioBySpeech(audioData, sampleRate, {
            onProgress: (p: number) => {
                ctx.postMessage({ type: 'transcriptionProgress', payload: Math.round(p * 0.2) });
                ctx.postMessage({ type: 'transcriptionStatus', payload: `Scanning audio for speech... ${p}%` });
            }
        });

        ctx.postMessage({ type: 'vadSegments', payload: segments });

        const chunkResults: ChunkResult[] = [];
        for (let i = 0; i < segments.length; i++) {
            const segment = segments[i];
            ctx.postMessage({ type: 'transcriptionStatus', payload: `Transcribing segment ${i + 1}/${segments.length}...` });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chunkResult: any = await model.transcribe(segment.audio, sampleRate, {
                returnTimestamps: true,
                returnConfidences: true,
                ...options
            });

            chunkResults.push({
                chunkStart: segment.start,
                chunkEnd: segment.end,
                result: chunkResult
            });

            const progress = 20 + Math.round(((i + 1) / segments.length) * 80);
            ctx.postMessage({ type: 'transcriptionProgress', payload: progress });
        }

        return mergeChunkResults(chunkResults) as TranscriptionResult;
    } else {
        ctx.postMessage({ type: 'transcriptionStatus', payload: 'Transcribing audio...' });
        const transcribeOptions = {
            returnTimestamps: true,
            returnConfidences: true,
            ...options
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result: any = await model.transcribe(audioData, sampleRate, transcribeOptions);
        ctx.postMessage({ type: 'transcriptionProgress', payload: 100 });
        return applyTimingOffset(result) as TranscriptionResult;
    }
}
