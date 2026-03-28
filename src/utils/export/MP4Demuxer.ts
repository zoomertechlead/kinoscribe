import * as MP4Box from 'mp4box';

// Minimal interfaces for MP4Box types since we don't have full definitions
interface MP4BoxFile {
    onReady: (info: MP4Info) => void;
    onError: (e: Error | string) => void;
    onSamples: (id: number, user: unknown, samples: MP4Sample[]) => void;
    appendBuffer: (buffer: ArrayBuffer & { fileStart: number }) => void;
    flush: () => void;
    start: () => void;
    setExtractionOptions: (trackId: number, user: unknown, options: { nbSamples: number }) => void;
    getTrackById?: (id: number) => TrackInfo;
    moov?: {
        start: number;
        size: number;
        traks?: {
            tkhd?: { track_id: number };
            mdia?: {
                minf?: {
                    stbl?: {
                        stsd?: {
                            entries?: {
                                type?: string;
                                codingname?: string;
                                avcC?: Box;
                                hvcC?: Box;
                                [key: string]: unknown;
                            }[];
                        };
                    };
                };
            };
        }[];
    };
}

interface Box {
    write: (stream: DataStream) => void;
}

interface DataStream {
    buffer: ArrayBuffer;
}

export interface TrackInfo {
    codec: string;
    video: {
        width: number;
        height: number;
    };
}

export interface MP4Info {
    duration: number;
    timescale: number;
    videoTracks: VideoTrack[];
    audioTracks: AudioTrack[];
}

export interface VideoTrack {
    id: number;
    duration: number;
    timescale: number;
    nb_samples: number;
    bitrate: number;
    codec: string;
    video: {
        width: number;
        height: number;
    };
    samples_offset?: number;
    edits?: Edit[];
}

export interface AudioTrack {
    id: number;
    duration: number;
    timescale: number;
    samples_offset?: number;
    edits?: Edit[];
}

export interface Edit {
    segment_duration: number;
    media_time: number;
    media_rate_integer: number;
}

export interface MP4Sample {
    dts: number;
    cts: number;
    duration: number;
    timescale: number;
    is_sync: boolean;
    data: Uint8Array | null;
}

export interface TrackOffsetInfo {
    track: VideoTrack;
    durationInSeconds: number;
    width: number;
    height: number;
    bitrate: number;
    fps: number;
    audioStartTime: number;
    videoStartTime: number;
    trackOffset: {
        audioStartsFirst: boolean;
        videoStartsFirst: boolean;
        offsetSeconds: number;
    };
}

/**
 * Handles video file parsing and sample extraction using mp4box.js.
 */
export class MP4Demuxer {
    private file: File;
    private mp4boxfile: MP4BoxFile;
    // private info: MP4Info | null;

    constructor(videoFile: File) {
        this.file = videoFile;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        this.mp4boxfile = (MP4Box as any).createFile();
        // this.info = null;
    }

    /**
     * Parse file metadata.
     * @returns Video track info
     */
    async getInfo(): Promise<TrackOffsetInfo> {
        console.log("[MP4Demuxer] getInfo started");
        return new Promise(async (resolve, reject) => {
            let resolved = false;

            this.mp4boxfile.onReady = (info) => {
                console.log("[MP4Demuxer] onReady fired", info);
                resolved = true;
                // this.info = info;
                const videoTrack = info.videoTracks[0];
                if (videoTrack) {
                    const durationInSeconds = info.duration / info.timescale;
                    // Calculate FPS
                    // videoTrack.nb_samples is reliable for MP4
                    // videoTrack.duration is in videoTrack.timescale units
                    const trackDurationInSeconds = videoTrack.duration / videoTrack.timescale;
                    // Fallback to info.duration if track duration seems wrong/zero (rare)
                    const finalDuration = trackDurationInSeconds || durationInSeconds;
                    const fps = videoTrack.nb_samples / finalDuration;

                    // Get track offset info (handles both audio-late and video-late cases)
                    const trackOffset = this.getTrackOffset(info);

                    resolve({
                        track: videoTrack,
                        durationInSeconds: finalDuration,
                        width: videoTrack.video.width,
                        height: videoTrack.video.height,
                        bitrate: videoTrack.bitrate || 5_000_000, // Default 5Mbps
                        fps: fps || 30, // Fallback to 30 if calc fails
                        // Track offset information for sync correction
                        audioStartTime: this._getAudioStartTime(info),
                        videoStartTime: this._getVideoStartTime(info),
                        trackOffset: trackOffset
                    });
                } else {
                    reject(new Error("No video track found"));
                }
            };
            this.mp4boxfile.onError = (e) => reject(e);

            // Read entire file in chunks until moov is found
            const chunkSize = 5 * 1024 * 1024;
            let offset = 0;

            while (offset < this.file.size && !resolved) {
                const end = Math.min(offset + chunkSize, this.file.size);
                const blob = this.file.slice(offset, end);
                const buffer = await blob.arrayBuffer() as ArrayBuffer & { fileStart: number };

                console.log(`[MP4Demuxer] Reading chunk at offset ${offset}/${this.file.size} for metadata`);
                buffer.fileStart = offset;
                this.mp4boxfile.appendBuffer(buffer);

                offset += chunkSize;
            }

            this.mp4boxfile.flush();

            // If we've read the entire file and onReady hasn't fired, something is wrong
            if (!resolved) {
                reject(new Error("Could not parse video metadata. The file may be corrupted or in an unsupported format."));
            }
        });
    }


    /**
     * Get the decoder description (avcC for H.264, hvcC for HEVC).
     * @param track Video track object 
     */
    getDecoderDescription(track: VideoTrack): Uint8Array | null {
        // Method 1: Use mp4box's built-in getTrackById and get from sample description
        // This is the most reliable method
        const trackInfo = this.mp4boxfile.getTrackById?.(track.id);
        if (trackInfo) {
            console.log('[MP4Demuxer] Track info from getTrackById:', {
                codec: trackInfo.codec,
                video: trackInfo.video,
            });
        }

        // Find the moov box (we assume it's parsed)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const traks = this.mp4boxfile.moov?.traks as any[];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const trak = traks?.find((t: any) => t.tkhd?.track_id === track.id);
        if (!trak) {
            console.warn(`[MP4Demuxer] Could not find trak for track id ${track.id}`);
            return null;
        }

        const sampleEntry = trak?.mdia?.minf?.stbl?.stsd?.entries?.[0];
        if (!sampleEntry) {
            console.warn("[MP4Demuxer] No sample entry found");
            return null;
        }

        // Log the sample entry type for debugging
        console.log('[MP4Demuxer] Sample entry type:', sampleEntry.type || sampleEntry.codingname);

        // Try avcC (H.264) first, then hvcC (HEVC)
        const descBox = sampleEntry.avcC || sampleEntry.hvcC;

        if (descBox) {
            const boxType = sampleEntry.avcC ? 'avcC' : 'hvcC';
            console.log(`[MP4Demuxer] Found decoder description box: ${boxType}`);

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const stream = new (MP4Box as any).DataStream(undefined, 0, (MP4Box as any).DataStream.BIG_ENDIAN);
            descBox.write(stream);

            // strip 8 bytes (size + type header)
            const description = new Uint8Array(stream.buffer.slice(8));

            // Log description details for debugging
            console.log(`[MP4Demuxer] Description size: ${description.length} bytes`);
            if (description.length >= 7) {
                // For avcC: bytes are [version, profile, compat, level, lengthSize, numSPS, ...]
                console.log(`[MP4Demuxer] Description header: version=${description[0]}, profile=${description[1]}, level=${description[3]}`);
            }

            return description;
        }

        console.warn("[MP4Demuxer] No avcC or hvcC box found, codec may not require description or is unsupported");
        return null;
    }


    /**
     * Cleanly extracts all samples for a track.
     * Uses chunked reading to avoid memory crash on large files.
     * @param track The video track
     * @param onSamples Callback for extracted samples
     */
    async extractSamples(track: VideoTrack, onSamples: (samples: MP4Sample[]) => Promise<void>): Promise<void> {
        // We need a fresh MP4Box instance for full extraction to avoid state conflicts
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const demuxer = (MP4Box as any).createFile() as MP4BoxFile;

        // Queue-based processing to ensure samples are processed in strict order
        // This prevents race conditions where onSamples fires multiple times before
        // the previous batch finishes async processing
        const sampleQueue: MP4Sample[][] = [];
        let isProcessing = false;
        let processingComplete: (() => void) | null = null;

        const processQueue = async () => {
            if (isProcessing) return;
            isProcessing = true;

            while (sampleQueue.length > 0) {
                const samples = sampleQueue.shift();
                if (samples) {
                    console.log(`[MP4Demuxer] Processing batch of ${samples.length} samples. First sample DTS: ${samples[0]?.dts}`);
                    await onSamples(samples);
                }
            }

            isProcessing = false;
            if (processingComplete) processingComplete();
        };

        // Setup track extraction
        demuxer.onReady = () => {
            console.log('[MP4Demuxer] extractSamples: onReady fired, setting extraction options');

            // Dynamic batch size based on available RAM
            let batchSize = 100; // Default conservative
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const nav = navigator as any;
            if (nav.deviceMemory) {
                if (nav.deviceMemory <= 4) {
                    batchSize = 100;
                    console.log('[MP4Demuxer] Low memory detected (<=4GB), using batch size 100');
                } else if (nav.deviceMemory <= 8) {
                    batchSize = 500;
                    console.log('[MP4Demuxer] Medium memory detected (<=8GB), using batch size 500');
                } else {
                    batchSize = 1000;
                    console.log('[MP4Demuxer] High memory detected (>8GB), using batch size 1000');
                }
            } else {
                // Fallback if API not supported
                batchSize = 250;
            }

            demuxer.setExtractionOptions(track.id, null, { nbSamples: batchSize });
            demuxer.start(); // CRITICAL: must call start() to begin extraction
        };

        // Capture samples - queue them for ordered processing
        demuxer.onSamples = (_id, _user, samples) => {
            console.log(`[MP4Demuxer] Extracted ${samples.length} samples. First DTS: ${samples[0]?.dts}, Last DTS: ${samples[samples.length - 1]?.dts}`);
            sampleQueue.push(samples);
            processQueue(); // Start processing if not already running
        };

        // Optimization for fast-start:
        // If we found the moov box, we want to ensure mp4box processes it ASAP.
        // For files with moov at the end, we normally wouldn't see it until the end of the file.
        // We'll manually read and append the header (ftyp) and the moov atom first.
        if (this.mp4boxfile.moov && this.mp4boxfile.moov.start > 0) {
            console.log('[MP4Demuxer] Pre-seeding header and moov atom');

            try {
                // 1. Read the first 256KB (likely contains ftyp + likely moov if it's at start, or just ftyp)
                // We need ftyp to initialize the parser state correctly.
                const headerSize = 256 * 1024; // 256KB
                const headerBlob = this.file.slice(0, Math.min(this.file.size, headerSize));
                const headerBuffer = await headerBlob.arrayBuffer() as ArrayBuffer & { fileStart: number };
                headerBuffer.fileStart = 0;
                demuxer.appendBuffer(headerBuffer);

                // 2. If moov is NOT in the first chunk, read and append it specifically
                if (this.mp4boxfile.moov.start >= headerSize) {
                    const moovStart = this.mp4boxfile.moov.start;
                    const moovSize = this.mp4boxfile.moov.size;
                    console.log(`[MP4Demuxer] Fetching moov atom from offset ${moovStart} (size: ${moovSize})`);

                    const moovBlob = this.file.slice(moovStart, moovStart + moovSize);
                    const moovBuffer = await moovBlob.arrayBuffer() as ArrayBuffer & { fileStart: number };
                    moovBuffer.fileStart = moovStart;
                    demuxer.appendBuffer(moovBuffer);
                }
            } catch (e) {
                console.error("[MP4Demuxer] Error during pre-seeding:", e);
                // Continue anyway, maybe the normal loop will catch it
            }
        }

        // Process file in chunks
        // 10MB chunks
        const chunkSize = 10 * 1024 * 1024;
        let offset = 0;

        while (offset < this.file.size) {
            // Optimization: Skip chunks that we have effectively fully read? 
            // It's safer to just re-read everything to ensure contiguity, mp4box handles overlaps.
            // But we can skip the moov chunk if it was huge and standalone? 
            // Let's explicitly skip ONLY if we are sure we appended it exactly. 
            // Actually, for safety, let's just feed everything sequentially. 
            // The only risk is performance, but correctness is priority right now.

            console.log(`[MP4Demuxer] Reading chunk at offset ${offset}/${this.file.size}`);
            const end = Math.min(offset + chunkSize, this.file.size);
            const blob = this.file.slice(offset, end);
            const buffer = await blob.arrayBuffer() as ArrayBuffer & { fileStart: number };

            buffer.fileStart = offset;
            demuxer.appendBuffer(buffer);

            // Wait for the queue to drain before loading more data
            // This provides backpressure to prevent excessive memory use
            if (sampleQueue.length > 0 || isProcessing) {
                await new Promise<void>(resolve => {
                    processingComplete = resolve;
                    processQueue();
                });
            }

            offset += chunkSize;
        }

        demuxer.flush();

        // Final wait for any remaining samples in the queue
        if (sampleQueue.length > 0 || isProcessing) {
            await new Promise<void>(resolve => {
                processingComplete = resolve;
                processQueue();
            });
        }
    }

    /**
     * Attempt to determine if audio starts later than video.
     * @param info MP4Box info object
     * @returns Start time in seconds (0 if starts immediately or undefined)
     */
    private _getAudioStartTime(info: MP4Info): number {
        if (!info.audioTracks || info.audioTracks.length === 0) return 0;

        const audioTrack = info.audioTracks[0];

        // 1. Check Edit List (most accurate for composition offsets/delays)
        // If there's an empty edit at the start, that's our delay.
        // mp4box parses edits into track.edits
        if (audioTrack.edits && audioTrack.edits.length > 0) {
            // Edits are usually: { segment_duration, media_time, media_rate_integer, ... }
            // media_time = -1 means "empty edit" (silence/delay)
            const firstEdit = audioTrack.edits[0];
            if (firstEdit.media_time === -1) {
                // segment_duration is in movie timescale (mvhd), usually info.timescale
                const delayInSeconds = firstEdit.segment_duration / info.timescale;
                console.log(`[MP4Demuxer] Detected audio delay from Edit List: ${delayInSeconds}s`);
                return delayInSeconds;
            }
        }

        // 2. Check Composition Time or Track creation time difference?
        // Harder to rely on. 
        // Some containers set video track to start at 0 and audio at X.
        // Usually handled by edits.

        return 0;
    }

    /**
     * Attempt to determine if video starts later than audio.
     * This is the case when the video appears frozen on the first frame while audio plays.
     * @param info MP4Box info object
     * @returns Video start delay in seconds (0 if starts immediately)
     */
    private _getVideoStartTime(info: MP4Info): number {
        if (!info.videoTracks || info.videoTracks.length === 0) return 0;

        const videoTrack = info.videoTracks[0];

        // 1. Check Edit List for video track
        // If video has an empty edit at the start, that's the frozen frame duration
        if (videoTrack.edits && videoTrack.edits.length > 0) {
            const firstEdit = videoTrack.edits[0];
            console.log(`[MP4Demuxer] Video edit list:`, videoTrack.edits);

            if (firstEdit.media_time === -1) {
                // Empty edit = video starts late (frozen frame period)
                const delayInSeconds = firstEdit.segment_duration / info.timescale;
                console.log(`[MP4Demuxer] Detected video delay from Edit List: ${delayInSeconds}s`);
                return delayInSeconds;
            }
        }

        // 2. Check first sample CTS (Composition Time Stamp)
        // Some videos have non-zero first sample CTS indicating a delay
        // This would require parsing samples, so we defer to extractSamples phase if needed

        return 0;
    }

    /**
     * Get the media start time offset.
     * Returns which track starts first and by how much.
     * @param info MP4Box info object
     * @returns Offset information
     */
    getTrackOffset(info: MP4Info): TrackOffsetInfo['trackOffset'] {
        const audioStart = this._getAudioStartTime(info);
        const videoStart = this._getVideoStartTime(info);

        console.log(`[MP4Demuxer] Track offsets from edit lists - Audio: ${audioStart}s, Video: ${videoStart}s`);

        // Primary check: Edit list based offsets
        if (audioStart > 0 && videoStart === 0) {
            // Audio starts late (silence at beginning)
            return { audioStartsFirst: false, videoStartsFirst: true, offsetSeconds: audioStart };
        } else if (videoStart > 0 && audioStart === 0) {
            // Video starts late (frozen frame at beginning) - this is the user's issue
            return { audioStartsFirst: true, videoStartsFirst: false, offsetSeconds: videoStart };
        } else if (audioStart > 0 && videoStart > 0) {
            // Both have delays, use the difference
            const diff = Math.abs(audioStart - videoStart);
            return {
                audioStartsFirst: videoStart > audioStart,
                videoStartsFirst: audioStart > videoStart,
                offsetSeconds: diff
            };
        }

        // Fallback: Check first sample composition time stamps (cts_base)
        // Some files don't use edit lists but have the offset baked into sample times
        const videoTrack = info.videoTracks?.[0];
        const audioTrack = info.audioTracks?.[0];

        if (videoTrack && audioTrack) {
            // cts_base is the composition time of the first sample
            // If it exists and is non-zero, it indicates a delay
            const videoFirstCts = videoTrack.samples_offset || 0;
            const audioFirstCts = audioTrack.samples_offset || 0;

            // Convert to seconds using track's timescale
            const videoCtsSeconds = videoFirstCts / (videoTrack.timescale || 1);
            const audioCtsSeconds = audioFirstCts / (audioTrack.timescale || 1);

            if (Math.abs(videoCtsSeconds - audioCtsSeconds) > 0.1) {
                console.log(`[MP4Demuxer] Track offsets from sample CTS - Video: ${videoCtsSeconds}s, Audio: ${audioCtsSeconds}s`);

                if (videoCtsSeconds > audioCtsSeconds) {
                    // Video starts later
                    return {
                        audioStartsFirst: true,
                        videoStartsFirst: false,
                        offsetSeconds: videoCtsSeconds - audioCtsSeconds
                    };
                } else {
                    // Audio starts later
                    return {
                        audioStartsFirst: false,
                        videoStartsFirst: true,
                        offsetSeconds: audioCtsSeconds - videoCtsSeconds
                    };
                }
            }
        }

        // No offset detected
        return { audioStartsFirst: false, videoStartsFirst: false, offsetSeconds: 0 };
    }
}
