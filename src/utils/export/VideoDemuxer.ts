
import { MP4Demuxer } from './MP4Demuxer';
// Import interfaces for type usage
import type { TrackOffsetInfo } from './MP4Demuxer';

/**
 * Video Demuxer
 * 
 * Wrapper around MP4Demuxer. 
 * Previously handled hybrid demuxing with FFmpeg fallback, now strictly MP4/MOV via MP4Box.
 */
export class VideoDemuxer {
    private demuxer: MP4Demuxer;
    public isConverted: boolean;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    constructor(videoFile: File, _options = {}) {
        this.demuxer = new MP4Demuxer(videoFile);
        this.isConverted = false; // Always false now that we don't convert
    }

    /**
     * Parse file metadata.
     * @param onProgress - Unused but kept for API compatibility
     * @returns Video track info
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async getInfo(_onProgress?: (progress: number) => void): Promise<TrackOffsetInfo> {
        // We can ignore onProgress since MP4 info parsing is instant compared to conversion
        return await this.demuxer.getInfo();
    }

    /**
     * Get decoder description from the demuxer
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getDecoderDescription(track: any): Uint8Array | null {
        return this.demuxer.getDecoderDescription(track);
    }

    /**
     * Extract samples using the demuxer
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async extractSamples(track: any, onSamples: (samples: any[]) => Promise<void>): Promise<void> {
        return this.demuxer.extractSamples(track, onSamples);
    }
}
