
import { VideoDemuxer } from './export/VideoDemuxer';
import { AudioProcessor } from './export/AudioProcessor';
import { SubtitleRenderer } from './export/SubtitleRenderer';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

import type { Line, Word } from '../types/transcription';
import type { KaraokeTemplate } from '../types/template';
// import type { MP4Sample } from './export/MP4Demuxer';

export interface ExportOptions {
    videoFile: File;
    lines?: Line[];
    words?: Word[];
    template?: KaraokeTemplate;
    textOptions?: {
        fontSizeScale?: number;
        capitalizeFirst?: boolean;
        removeTrailingPunctuation?: boolean;
    };
    onProgress?: (progress: number) => void;
    forceSoftwareDecoder?: boolean;
}

/**
 * Check if WebCodecs API is available.
 */
export function isWebCodecsSupported(): boolean {
    return typeof VideoEncoder !== 'undefined' &&
        typeof VideoDecoder !== 'undefined' &&
        typeof VideoFrame !== 'undefined';
}

/**
 * Video Exporter class for rendering subtitles onto video.
 */
export class VideoExporter {
    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private abortController: AbortController | null = null;

    /**
     * Export video with burned-in subtitles.
     */
    async export(options: ExportOptions): Promise<Blob> {
        console.log("[VideoExporter] export started", options);
        const { videoFile, lines, words, template, textOptions = {}, onProgress = () => { }, forceSoftwareDecoder = false } = options;

        if (!isWebCodecsSupported()) {
            throw new Error('WebCodecs API is not supported in this browser. Please use Chrome or Edge.');
        }

        this.abortController = new AbortController();
        const signal = this.abortController.signal;

        // Components
        const demuxer = new VideoDemuxer(videoFile);
        const audioProcessor = new AudioProcessor();

        try {
            // 1. Initialize & Get Info
            // Pass progress callback for potential sanitization/conversion step
            const info = await demuxer.getInfo((p) => {
                if (onProgress) onProgress(p * 0.1); // Conversion takes up to 10%
            });
            const { track: videoTrack, width: videoWidth, height: videoHeight, durationInSeconds, bitrate: inputBitrate, fps: detectedFps, trackOffset } = info;

            // Sync Detection & Correction
            let trimStartTime = 0;
            let audioTrimOffset = 0;

            if (trackOffset && trackOffset.offsetSeconds > 0.1) {
                if (trackOffset.audioStartsFirst) {
                    // CASE 1: Audio starts before video (video frozen on first frame)
                    trimStartTime = trackOffset.offsetSeconds;
                    audioTrimOffset = trackOffset.offsetSeconds; // Audio also needs to skip this portion
                    console.log(`[VideoExporter] Audio starts first. Video frozen for ${trackOffset.offsetSeconds}s.`);
                    console.log(`[VideoExporter] Will skip ${trimStartTime}s of video and ${audioTrimOffset}s of audio.`);
                } else if (trackOffset.videoStartsFirst) {
                    // CASE 2: Video starts before audio (audio delayed)
                    trimStartTime = trackOffset.offsetSeconds;
                    audioTrimOffset = 0; // Audio starts at its natural beginning
                    console.log(`[VideoExporter] Video starts first. Audio delayed by ${trackOffset.offsetSeconds}s.`);
                    console.log(`[VideoExporter] Will skip ${trimStartTime}s of video.`);
                }
            } else {
                console.log('[VideoExporter] No significant A/V offset detected.');
            }

            // Calculate output bitrate (1.1x input to preserve quality, capped at 15Mbps)
            const targetBitrate = Math.min(Math.floor(inputBitrate * 1.1), 15_000_000);
            console.log(`Input bitrate: ${inputBitrate}, Target bitrate: ${targetBitrate}, FPS: ${detectedFps}`);

            // 2. Setup Canvas
            this.canvas = document.createElement('canvas');
            this.canvas.width = videoWidth;
            this.canvas.height = videoHeight;
            this.ctx = this.canvas.getContext('2d', { alpha: false });

            if (!this.ctx) {
                throw new Error('Failed to create canvas context');
            }

            // 3. Setup Muxer
            const target = new ArrayBufferTarget();

            const muxer = new Muxer({
                target,
                video: {
                    codec: 'avc',
                    width: videoWidth,
                    height: videoHeight,
                },
                audio: {
                    codec: 'aac',
                    numberOfChannels: 2,
                    sampleRate: 44100
                },
                fastStart: 'in-memory',
                firstTimestampBehavior: 'offset',
            });

            // 4. Setup Encoders
            const videoEncoder = new VideoEncoder({
                output: (chunk, meta) => {
                    // Always ensure decoderConfig has colorSpace for mp4-muxer
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const metaAny = meta as any;
                    if (metaAny && metaAny.decoderConfig) {
                        // Force colorSpace even if it exists but is incomplete
                        metaAny.decoderConfig.colorSpace = {
                            primaries: 'bt709',
                            transfer: 'bt709',
                            matrix: 'bt709',
                            fullRange: false
                        };
                    }
                    muxer.addVideoChunk(chunk, meta);
                },
                error: (e) => console.error('Video Encoder error:', e),
            });

            const fps = detectedFps || 30;

            await videoEncoder.configure({
                codec: 'avc1.640028', // H.264 High Profile
                width: videoWidth,
                height: videoHeight,
                bitrate: targetBitrate,
                framerate: fps,
            });

            const audioEncoder = new AudioEncoder({
                output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
                error: (e) => console.error('Audio Encoder error:', e),
            });

            await audioEncoder.configure({
                codec: 'mp4a.40.2',
                numberOfChannels: 2,
                sampleRate: 44100,
                bitrate: 128_000,
            });

            // 5. Audio Pipeline (Parallel)
            // Process audio with optional trim
            const audioPromise = (async () => {
                console.log('[VideoExporter] Starting audio processing...');
                const audioBuffer = await audioProcessor.decode(videoFile);
                await audioProcessor.processAndEncode(audioBuffer, audioEncoder, signal, audioTrimOffset);
            })();

            // 6. Video Pipeline (Decode -> Render -> Encode)
            const description = demuxer.getDecoderDescription(videoTrack);
            console.log('[VideoExporter] Decoder description:', description);

            // Validate decoder configuration before proceeding
            if (!description) {
                console.warn('[VideoExporter] No decoder description found. H.264/HEVC requires description for AVCC format.');
                throw new Error('Video codec configuration missing. The video file may use an unsupported format.');
            }

            // Check if configuration is supported, try hardware first then software
            // Unless forceSoftwareDecoder is set (retry after hardware failure)
            const decoderConfig: VideoDecoderConfig = {
                codec: videoTrack.codec,
                description: description,
                optimizeForLatency: false,
                hardwareAcceleration: forceSoftwareDecoder ? 'prefer-software' : 'prefer-hardware'
            };

            if (forceSoftwareDecoder) {
                console.log('[VideoExporter] Forced software decoder mode (retry after hardware failure)');
            }

            let configSupport = await VideoDecoder.isConfigSupported(decoderConfig);
            console.log(`[VideoExporter] ${forceSoftwareDecoder ? 'Software' : 'Hardware'} config support:`, configSupport);

            if (!configSupport.supported && !forceSoftwareDecoder) {
                console.warn('[VideoExporter] Hardware decoding not supported, trying software...');
                decoderConfig.hardwareAcceleration = 'prefer-software';
                configSupport = await VideoDecoder.isConfigSupported(decoderConfig);
                console.log('[VideoExporter] Software config support:', configSupport);
            }

            if (!configSupport.supported) {
                throw new Error(`Video codec "${videoTrack.codec}" is not supported by this browser.`);
            }

            const useSoftwareDecoder = decoderConfig.hardwareAcceleration === 'prefer-software';
            if (useSoftwareDecoder) {
                console.log('[VideoExporter] Using software decoder.');
            }
            let frameCounter = 0;
            // Best guess for total frames for progress bar
            const estimatedTotalFrames = Math.ceil((durationInSeconds - trimStartTime) * fps);

            // Calculate duration per frame in microseconds
            const frameDuration = 1_000_000 / fps;

            console.log('[VideoExporter] Starting video pipeline, estimated frames:', estimatedTotalFrames);
            await new Promise<void>((resolve, reject) => {
                const videoDecoder = new VideoDecoder({
                    output: async (frame) => {
                        if (signal.aborted) {
                            frame.close();
                            return;
                        }

                        // Filter frames before trim point
                        // Convert timestamp to seconds for comparison
                        const frameTime = frame.timestamp / 1_000_000;
                        if (frameTime < trimStartTime) {
                            // Skip this frame, we haven't reached the start point yet
                            frame.close();
                            return;
                        }

                        // Sanitize timestamp: force pure CBR logic to avoid monotonicity errors
                        const timestamp = frameCounter * frameDuration;

                        // Rendering
                        if (this.ctx) {
                            this.ctx.drawImage(frame, 0, 0, videoWidth, videoHeight);

                            const timeInSeconds = timestamp / 1_000_000;
                            // Subtitles match the Audio timeline.
                            // We use audioTrimOffset because that represents how much of the Audio we skipped.
                            // If we only trimmed Video (trimStartTime > 0, audioTrimOffset = 0), Subtitles should start at 0.
                            SubtitleRenderer.render(this.ctx, timeInSeconds + audioTrimOffset, {
                                lines, words, template, width: videoWidth, height: videoHeight, textOptions
                            });
                        }

                        // Encode - must specify colorSpace for mp4-muxer compatibility
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const newFrame = new VideoFrame(this.canvas!, {
                            timestamp: timestamp,
                            duration: frameDuration,
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            colorSpace: (frame.colorSpace || { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false }) as any
                        } as any);

                        // Keyframe logic
                        const keyFrame = frameCounter % (Math.round(fps) * 2) === 0;
                        videoEncoder.encode(newFrame, { keyFrame });

                        newFrame.close();
                        frame.close();

                        frameCounter++;
                        // Video part ends at 90%, audio at 100%
                        const baseProgress = demuxer.isConverted ? 0.1 : 0;
                        const videoScope = 0.9 - baseProgress;
                        onProgress(baseProgress + ((frameCounter / estimatedTotalFrames) * videoScope));
                    },
                    error: (e) => {
                        console.error('[VideoExporter] VideoDecoder error:', {
                            name: e.name,
                            message: e.message,
                            frameCount: frameCounter,
                            usingSoftware: useSoftwareDecoder
                        });
                        reject(new Error(`Video decoding failed after ${frameCounter} frames: ${e.message}`));
                    }
                });

                console.log('[VideoExporter] Configuring decoder with codec:', videoTrack.codec, 'hw:', decoderConfig.hardwareAcceleration);
                videoDecoder.configure(decoderConfig);

                console.log('[VideoExporter] Starting sample extraction...');
                // Feed samples one by one (streaming)
                let totalSamplesProcessed = 0;
                let hasFoundFirstKeyFrame = false;

                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                demuxer.extractSamples(videoTrack, async (samples: any[]) => {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const typedSamples = samples as any[];
                    const firstDts = typedSamples[0]?.dts;
                    const lastDts = typedSamples[typedSamples.length - 1]?.dts;
                    console.log(`[VideoExporter] Received batch: ${typedSamples.length} samples, DTS range: ${firstDts} - ${lastDts}`);
                    if (signal.aborted) return;

                    for (const sample of typedSamples) {
                        if (signal.aborted) break;
                        // Prevent feeding if decoder has crashed/closed
                        if (videoDecoder.state === 'closed') {
                            console.warn('[VideoExporter] VideoDecoder is closed, stopping extraction feed.');
                            break;
                        }

                        // Ensure we strictly start feeding on a Key Frame (IDR/Sync)
                        // Even if we intend to show frames later, the decoder needs context.
                        // Since we aren't "seeking" deep into the file, we just waiting for the first keyframe (usually sample 0).
                        if (!hasFoundFirstKeyFrame) {
                            if (sample.is_sync) {
                                hasFoundFirstKeyFrame = true;
                                console.log('[VideoExporter] Found first active key frame, submitting to decoder.');
                            } else {
                                // Provide simple warning if we skip many
                                if (totalSamplesProcessed % 100 === 0) {
                                    console.log('[VideoExporter] Waiting for first keyframe...');
                                }
                                continue;
                            }
                        }

                        // Convert timestamps from mp4box timescale to microseconds
                        const timestampUs = Math.floor((sample.cts / sample.timescale) * 1_000_000);
                        const durationUs = Math.floor((sample.duration / sample.timescale) * 1_000_000);

                        // Debug logging for first 15 samples
                        if (totalSamplesProcessed < 15) {
                            const dataPreview = sample.data ?
                                Array.from(new Uint8Array(sample.data.slice(0, 8))).map(b => b.toString(16).padStart(2, '0')).join(' ') : 'no data';

                            console.log(`[VideoExporter] Sample ${totalSamplesProcessed}:`, {
                                is_sync: sample.is_sync,
                                cts: sample.cts,
                                timestampUs,
                                durationUs,
                                dataSize: sample.data?.byteLength || sample.data?.length,
                                dataPreview,
                            });
                        }

                        const chunk = new EncodedVideoChunk({
                            type: sample.is_sync ? 'key' : 'delta',
                            timestamp: timestampUs,
                            duration: durationUs,
                            data: sample.data
                        });

                        try {
                            videoDecoder.decode(chunk);
                        } catch (e) {
                            console.error(`[VideoExporter] Failed to submit decode for sample ${totalSamplesProcessed}`, e);
                            throw e;
                        }

                        // Release sample data to allow garbage collection
                        // This is important for large videos to prevent memory exhaustion
                        sample.data = null;

                        totalSamplesProcessed++;

                        // Backpressure: Check both queues
                        // If either queue is getting full, pause feeding to avoid exhausting resources (especially GPU memory)
                        // This prevents "WebCGL Context Lost" and "EncodingError"
                        if (videoDecoder.decodeQueueSize > 5 || videoEncoder.encodeQueueSize > 5) {
                            // Wait until the queues drain a bit
                            while (videoDecoder.decodeQueueSize > 2 || videoEncoder.encodeQueueSize > 2) {
                                await new Promise(r => setTimeout(r, 20));
                                if (signal.aborted) break;
                            }
                        }
                    }
                }).then(() => {
                    // All samples extracted
                    // Only flush if not closed
                    if (videoDecoder.state !== 'closed') {
                        videoDecoder.flush().then(() => {
                            videoDecoder.close();
                            resolve();
                        }).catch(e => {
                            console.warn("Decoder flush failed", e);
                            resolve(); // Resolve anyway to finish up
                        });
                    } else {
                        console.warn("Decoder was already closed, skipping flush.");
                        resolve();
                    }
                }).catch(reject);
            });

            await audioPromise;

            // Finalize
            await videoEncoder.flush();
            await audioEncoder.flush();

            if (frameCounter === 0) {
                throw new Error("Video export failed: No frames could be decoded from the source video.");
            }

            muxer.finalize();

            // Cleanup
            videoEncoder.close();
            audioEncoder.close();
            audioProcessor.close();

            const blob = new Blob([target.buffer], { type: 'video/mp4' });
            return blob;

        } catch (error) {
            console.error("Export failed:", error);

            if (this.abortController) {
                this.abortController.abort();
            }

            throw error;
        }
    }

    /**
     * Cancel ongoing export.
     */
    cancel(): void {
        if (this.abortController) {
            this.abortController.abort();
        }
    }
}

/**
 * Download a blob as a file.
 * @param blob - The blob to download
 * @param filename - Filename for the download
 */
export function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}
