/**
 * Subtitle Export Utility
 * Converts transcription data to SRT and VTT subtitle formats.
 */

/**
 * Format time in seconds to SRT timestamp format (HH:MM:SS,mmm)
 * @param {number} seconds - Time in seconds
 * @returns {string} - Formatted timestamp
 */
function formatSrtTime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.round((seconds % 1) * 1000);

    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')},${ms.toString().padStart(3, '0')}`;
}

/**
 * Format time in seconds to VTT timestamp format (HH:MM:SS.mmm)
 * @param {number} seconds - Time in seconds
 * @returns {string} - Formatted timestamp
 */
function formatVttTime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.round((seconds % 1) * 1000);

    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}

/**
 * Group words into subtitle segments based on timing and length.
 * @param {Array} words - Array of word objects with start_time, end_time, text
 * @param {Object} options - Grouping options
 * @param {number} options.maxWordsPerSegment - Maximum words per subtitle segment (default: 8)
 * @param {number} options.maxDuration - Maximum segment duration in seconds (default: 5)
 * @param {number} options.minGap - Minimum gap between segments in seconds (default: 0.5)
 * @returns {Array} - Array of subtitle segments
 */
export function groupWordsIntoSegments(words, options = {}) {
    const {
        maxWordsPerSegment = 8,
        maxDuration = 5,
        minGap = 0.5
    } = options;

    if (!words || words.length === 0) return [];

    const segments = [];
    let currentSegment = {
        words: [],
        startTime: words[0].start_time,
        endTime: words[0].end_time,
        text: ''
    };

    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const nextWord = words[i + 1];

        // Add word to current segment
        currentSegment.words.push(word);
        currentSegment.endTime = word.end_time;

        // Check if we should start a new segment
        const segmentDuration = currentSegment.endTime - currentSegment.startTime;
        const wordsInSegment = currentSegment.words.length;
        const hasGap = nextWord && (nextWord.start_time - word.end_time) >= minGap;

        const shouldBreak =
            wordsInSegment >= maxWordsPerSegment ||
            segmentDuration >= maxDuration ||
            hasGap ||
            !nextWord; // Last word

        if (shouldBreak) {
            // Finalize current segment
            currentSegment.text = currentSegment.words.map(w => w.text).join(' ');
            segments.push(currentSegment);

            // Start new segment if there are more words
            if (nextWord) {
                currentSegment = {
                    words: [],
                    startTime: nextWord.start_time,
                    endTime: nextWord.end_time,
                    text: ''
                };
            }
        }
    }

    return segments;
}

/**
 * Convert transcription to SRT format.
 * @param {Array} words - Array of word objects with start_time, end_time, text
 * @param {Object} options - Conversion options
 * @returns {string} - SRT formatted string
 */
export function toSrt(words, options = {}) {
    const segments = groupWordsIntoSegments(words, options);

    return segments.map((segment, index) => {
        const num = index + 1;
        const start = formatSrtTime(segment.startTime);
        const end = formatSrtTime(segment.endTime);

        return `${num}\n${start} --> ${end}\n${segment.text}\n`;
    }).join('\n');
}

/**
 * Convert transcription to VTT format.
 * @param {Array} words - Array of word objects with start_time, end_time, text
 * @param {Object} options - Conversion options
 * @returns {string} - VTT formatted string
 */
export function toVtt(words, options = {}) {
    const segments = groupWordsIntoSegments(words, options);

    const header = 'WEBVTT\n\n';
    const cues = segments.map((segment, index) => {
        const start = formatVttTime(segment.startTime);
        const end = formatVttTime(segment.endTime);

        return `${index + 1}\n${start} --> ${end}\n${segment.text}\n`;
    }).join('\n');

    return header + cues;
}

/**
 * Download subtitles as a file.
 * @param {string} content - Subtitle content
 * @param {string} filename - Filename to save as
 * @param {string} mimeType - MIME type of the file
 */
export function downloadSubtitles(content, filename, mimeType = 'text/plain') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    URL.revokeObjectURL(url);
}

/**
 * Export transcription as SRT file.
 * @param {Array} words - Array of word objects
 * @param {string} filename - Base filename (without extension)
 * @param {Object} options - Export options
 */
export function exportAsSrt(words, filename, options = {}) {
    const srtContent = toSrt(words, options);
    downloadSubtitles(srtContent, `${filename}.srt`, 'application/x-subrip');
}

/**
 * Export transcription as VTT file.
 * @param {Array} words - Array of word objects
 * @param {string} filename - Base filename (without extension)
 * @param {Object} options - Export options
 */
export function exportAsVtt(words, filename, options = {}) {
    const vttContent = toVtt(words, options);
    downloadSubtitles(vttContent, `${filename}.vtt`, 'text/vtt');
}

/**
 * Convert transcription to plain text (no timestamps).
 * @param {Array} words - Array of word objects with text
 * @returns {string} - Plain text string
 */
export function toPlainText(words) {
    if (!words || words.length === 0) return '';
    return words.map(w => w.text).join(' ');
}

/**
 * Export transcription as plain text file (no timestamps).
 * @param {Array} words - Array of word objects
 * @param {string} filename - Base filename (without extension)
 */
export function exportAsPlainText(words, filename) {
    const textContent = toPlainText(words);
    downloadSubtitles(textContent, `${filename}.txt`, 'text/plain');
}
