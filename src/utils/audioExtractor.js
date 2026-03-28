/**
 * Audio Extractor Utility
 * Extracts audio from video files and converts to 16kHz mono PCM Float32Array
 * for parakeet.js transcription.
 */

/**
 * Extract audio from a video/audio file and convert to 16kHz mono PCM.
 * @param {File|Blob} file - The video or audio file to extract audio from
 * @param {Object} options - Options for extraction
 * @param {function} options.onProgress - Progress callback (0-1)
 * @returns {Promise<Float32Array>} - 16kHz mono PCM audio data
 */
export async function extractAudio(file, options = {}) {
    const { onProgress } = options;

    // Read file as ArrayBuffer
    const arrayBuffer = await file.arrayBuffer();

    if (onProgress) onProgress(0.2);

    // Create AudioContext with target sample rate
    const audioContext = new AudioContext({ sampleRate: 16000 });

    try {
        // Decode audio data
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

        if (onProgress) onProgress(0.6);

        // Convert to mono if needed
        const pcmData = convertToMono(audioBuffer);

        if (onProgress) onProgress(1.0);

        return pcmData;
    } finally {
        // Clean up
        await audioContext.close();
    }
}

/**
 * Convert AudioBuffer to mono Float32Array.
 * If stereo, averages the channels.
 * @param {AudioBuffer} audioBuffer - The audio buffer to convert
 * @returns {Float32Array} - Mono audio data
 */
function convertToMono(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;

    if (numChannels === 1) {
        // Already mono, just return the data
        return audioBuffer.getChannelData(0);
    }

    // Mix down to mono by averaging channels
    const monoData = new Float32Array(length);

    for (let i = 0; i < numChannels; i++) {
        const channelData = audioBuffer.getChannelData(i);
        for (let j = 0; j < length; j++) {
            monoData[j] += channelData[j] / numChannels;
        }
    }

    return monoData;
}

/**
 * Get audio duration from a file without fully decoding.
 * @param {File|Blob} file - The audio/video file
 * @returns {Promise<number>} - Duration in seconds
 */
export async function getAudioDuration(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const audio = new Audio();

        audio.addEventListener('loadedmetadata', () => {
            resolve(audio.duration);
            URL.revokeObjectURL(url);
        });

        audio.addEventListener('error', (e) => {
            reject(new Error('Failed to load audio: ' + e.message));
            URL.revokeObjectURL(url);
        });

        audio.src = url;
    });
}
