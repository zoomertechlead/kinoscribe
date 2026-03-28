/**
 * Handles audio extraction, processing, and encoding.
 */
export class AudioProcessor {
    private ctx: AudioContext;

    constructor() {
        this.ctx = new AudioContext();
    }

    /**
     * Decode audio from video file.
     * @param file Video file
     * @returns Decoded audio
     */
    async decode(file: File): Promise<AudioBuffer> {
        const arrayBuffer = await file.arrayBuffer();
        return await this.ctx.decodeAudioData(arrayBuffer);
    }

    /**
     * Process and encode audio.
     * @param audioBuffer Source audio
     * @param encoder Configured AudioEncoder
     * @param signal Abort signal
     */
    async processAndEncode(
        audioBuffer: AudioBuffer,
        encoder: AudioEncoder,
        signal: AbortSignal,
        startTime = 0
    ): Promise<void> {
        // Standardize format: stereo 44.1kHz
        const TARGET_RATE = 44100;
        const CHANNELS = 2;

        // Offline render to resample/mix
        const offlineCtx = new OfflineAudioContext(CHANNELS, audioBuffer.duration * TARGET_RATE, TARGET_RATE);
        const source = offlineCtx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(offlineCtx.destination);
        source.start();

        const renderedBuffer = await offlineCtx.startRendering();

        // Chunk and Encode
        // 100ms chunks
        const chunkSize = TARGET_RATE / 10;
        const totalSamples = renderedBuffer.length;

        // Calculate start sample offset
        // Ensure we don't start negative or out of bounds
        const startSample = Math.max(0, Math.floor(startTime * TARGET_RATE));
        console.log(`[AudioProcessor] Trimming audio: start time ${startTime}s -> sample ${startSample}`);

        for (let offset = startSample; offset < totalSamples; offset += chunkSize) {
            if (signal.aborted) break;

            const size = Math.min(chunkSize, totalSamples - offset);
            // Timestamp should start from 0 for the exported video
            const timestamp = ((offset - startSample) / TARGET_RATE) * 1_000_000;

            // Prepare planar buffer
            const buffer = new ArrayBuffer(size * 4 * CHANNELS); // f32 = 4 bytes
            const view = new Float32Array(buffer);

            for (let ch = 0; ch < CHANNELS; ch++) {
                const data = renderedBuffer.getChannelData(ch);
                const slice = data.subarray(offset, offset + size);
                view.set(slice, ch * size); // Planar layout: [CH1...][CH2...]
            }

            const audioData = new AudioData({
                format: 'f32-planar',
                sampleRate: TARGET_RATE,
                numberOfFrames: size,
                numberOfChannels: CHANNELS,
                timestamp,
                data: buffer
            });

            encoder.encode(audioData);
            audioData.close();
        }
    }

    close(): void {
        if (this.ctx && this.ctx.state !== 'closed') {
            this.ctx.close();
        }
    }
}
