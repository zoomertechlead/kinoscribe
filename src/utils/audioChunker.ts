import { SileroVAD, FRAME_SIZE } from './vad/SileroVAD';
import type { Word, TranscriptionResult } from '../types/transcription';

export const CHUNK_THRESHOLD_SECONDS = 0; // Always use VAD to strip silence/hallucinations

// VAD Parameters (Silero defaults/recommendations)
// Tuning these controls how aggressive the splitting is
const VAD_PARAMS = {
    positiveSpeechThreshold: 0.4,
    negativeSpeechThreshold: 0.35,
    redemptionFrames: 16,
    preSpeechPadFrames: 6,
    minSpeechFrames: 6,
};

const MAX_SEGMENT_DURATION = 30; // 30 seconds
const OVERLAP_DURATION = 2.0; // 2 seconds overlap for hard splits
const MAX_MERGE_SILENCE = 0.5; // Don't merge segments separated by more than 0.5s of silence

// === Merge Configuration ===
const DEBUG_MERGE = true;          // Set to true to log merge decisions
const BOUNDARY_WORDS = 1;           // Last/first N words of chunk are "suspicious"
const BOUNDARY_PENALTY = 0.3;       // Reduce confidence by this factor for boundary words
const OVERLAP_THRESHOLD = 0.3;      // seconds - time proximity for conflict detection
const SIMILARITY_THRESHOLD = 0.8;   // Levenshtein ratio for "same word" detection

/**
 * Timing offset applied to all word timestamps to compensate for:
 * - VAD detection latency
 * - Human reading latency (~100-200ms to find and process text)
 * Negative value = subtitles appear earlier (recommended for better UX)
 */
export const TIMING_OFFSET_SECONDS = -0.1; // 100ms earlier

/**
 * Audio segment interface.
 */
export interface AudioSegment {
    start: number;
    end: number;
    audio: Float32Array;
}

/**
 * Basic segment info without audio data.
 */
export interface SimpleSegment {
    start: number;
    end: number;
}

/**
 * Options for audio chunking.
 */
export interface ChunkAudioOptions {
    onProgress?: (progress: number) => void;
}

/**
 * Result of a chunk transcription to be merged.
 */
export interface ChunkResult {
    chunkStart: number;
    chunkEnd: number; // chunkEnd is optional in legacy, but good to have
    result: TranscriptionResult;
}


/**
 * Extended Word interface with internal merge properties.
 */
interface MergeWord extends Word {
    _isBoundary?: boolean;
    _boundaryType?: 'start' | 'end' | null;
    _chunkIdx?: number;
}


/**
 * Chunk audio by speech segments using Silero VAD (Direct ORT).
 */
export async function chunkAudioBySpeech(
    audio: Float32Array,
    sampleRate = 16000,
    options: ChunkAudioOptions = {}
): Promise<AudioSegment[]> {
    const { onProgress } = options;
    const vad = new SileroVAD(sampleRate);

    try {
        await vad.init();

        // Run VAD inference
        const probs = await vad.process(audio, onProgress);

        // Generate segments
        const rawSegments = getSegmentsFromProbs(probs, sampleRate);

        // Merge consecutive short segments to provide longer context
        const mergedSegments = mergeConsecutiveSegments(rawSegments, MAX_SEGMENT_DURATION);

        // Post-process: Extract audio and split long segments
        const finalSegments: AudioSegment[] = [];

        for (const seg of mergedSegments) {
            const startSample = Math.floor(seg.start * sampleRate);
            const endSample = Math.floor(seg.end * sampleRate);

            // Extract the actual audio
            const segAudio = audio.slice(startSample, endSample);

            const segmentObj: AudioSegment = {
                start: seg.start,
                end: seg.end,
                audio: segAudio
            };

            // Split if too long
            const split = splitLongSegment(segmentObj, MAX_SEGMENT_DURATION, sampleRate);
            finalSegments.push(...split);
        }

        // Fallback if no speech found
        if (finalSegments.length === 0) {
            const fullSegment: AudioSegment = {
                start: 0,
                end: audio.length / sampleRate,
                audio: audio,
            };
            return splitLongSegment(fullSegment, MAX_SEGMENT_DURATION, sampleRate);
        }

        return finalSegments;

    } catch (error) {
        console.error('VAD chunking failed:', error);
        // Fallback: return the whole audio as chunk(s)
        const fullSegment: AudioSegment = {
            start: 0,
            end: audio.length / sampleRate,
            audio: audio,
        };
        try {
            return splitLongSegment(fullSegment, MAX_SEGMENT_DURATION, sampleRate);
        } catch (e) {
            return [fullSegment];
        }
    } finally {
        vad.dispose();
    }
}


/**
 * Convert probabilities to speech segments
 */
function getSegmentsFromProbs(probs: Float32Array, sampleRate: number): SimpleSegment[] {
    const segments: SimpleSegment[] = [];
    let isSpeech = false;
    let startFrame = 0;
    let silenceFrameCount = 0;

    for (let i = 0; i < probs.length; i++) {
        const p = probs[i];

        if (!isSpeech) {
            if (p >= VAD_PARAMS.positiveSpeechThreshold) {
                isSpeech = true;
                // Apply pre-speech padding
                startFrame = Math.max(0, i - VAD_PARAMS.preSpeechPadFrames);
                silenceFrameCount = 0;
            }
        } else {
            if (p < VAD_PARAMS.negativeSpeechThreshold) {
                silenceFrameCount++;
                if (silenceFrameCount > VAD_PARAMS.redemptionFrames) {
                    // Speech ended
                    isSpeech = false;
                    const endFrame = Math.max(0, i - silenceFrameCount); // Exclude the silence tail

                    const segStart = (startFrame * FRAME_SIZE) / sampleRate;
                    const segEnd = (endFrame * FRAME_SIZE) / sampleRate;

                    if ((endFrame - startFrame) >= VAD_PARAMS.minSpeechFrames) {
                        segments.push({ start: segStart, end: segEnd });
                    }
                }
            } else {
                silenceFrameCount = 0;
            }
        }
    }

    // Handle active speech at end
    if (isSpeech) {
        const segStart = (startFrame * FRAME_SIZE) / sampleRate;
        const segEnd = (probs.length * FRAME_SIZE) / sampleRate;
        segments.push({ start: segStart, end: segEnd });
    }

    return segments;
}

/**
 * Split a segment into smaller chunks if it exceeds maxDuration.
 * Includes overlap at boundaries to prevent cutting words.
 */
function splitLongSegment(segment: AudioSegment, maxDuration: number, sampleRate: number): AudioSegment[] {
    const duration = segment.end - segment.start;
    if (duration <= maxDuration) {
        return [segment];
    }

    const chunks: AudioSegment[] = [];
    const maxSamples = Math.floor(maxDuration * sampleRate);
    const overlapSamples = Math.floor(OVERLAP_DURATION * sampleRate);

    let offset = 0; // relative to segment start samples

    while (offset < segment.audio.length) {
        // Determine the chunk size (up to maxSamples)
        const remaining = segment.audio.length - offset;
        const chunkSamples = Math.min(maxSamples, remaining);

        const chunkAudio = segment.audio.slice(offset, offset + chunkSamples);

        // Calculate absolute times
        const chunkStartOffset = offset / sampleRate;
        const chunkDuration = chunkSamples / sampleRate;

        chunks.push({
            start: segment.start + chunkStartOffset,
            end: segment.start + chunkStartOffset + chunkDuration,
            audio: chunkAudio,
        });

        // Break if we just processed the last bit
        if (offset + chunkSamples >= segment.audio.length) {
            break;
        }

        // Advance with overlap
        // Next chunk starts 'overlapSamples' before the current chunk ends
        const stride = maxSamples - overlapSamples;
        offset += stride;

        // Safety to avoid infinite loop
        if (stride <= 0) {
            offset += maxSamples;
        }
    }

    return chunks;
}

/**
 * Merge consecutive segments if their combined duration doesn't exceed maxDuration.
 * Also checks if the gap between segments is small enough.
 */
function mergeConsecutiveSegments(segments: SimpleSegment[], maxDuration: number): SimpleSegment[] {
    if (segments.length === 0) return [];

    const merged: SimpleSegment[] = [];
    let current = { ...segments[0] };

    for (let i = 1; i < segments.length; i++) {
        const nextSeg = segments[i];

        // Calculate potential new duration from current start to next end
        const proposedDuration = nextSeg.end - current.start;
        const gapDuration = nextSeg.start - current.end;

        if (proposedDuration <= maxDuration && gapDuration <= MAX_MERGE_SILENCE) {
            // Extend the current segment to include the next one
            current.end = nextSeg.end;
        } else {
            // Commit current and start a new one
            merged.push(current);
            current = { ...nextSeg };
        }
    }

    merged.push(current);

    return merged;
}

/**
 * Apply timing offset to transcription result words.
 * Use this for non-chunked transcription results.
 * @param result - Transcription result with words array
 * @returns Result with adjusted timestamps
 */
export function applyTimingOffset(result: TranscriptionResult): TranscriptionResult {
    if (!result || !result.words) return result;

    const adjustedWords = result.words.map(word => ({
        ...word,
        start_time: +Math.max(0, word.start_time + TIMING_OFFSET_SECONDS).toFixed(3),
        end_time: +Math.max(0, word.end_time + TIMING_OFFSET_SECONDS).toFixed(3),
    }));

    return {
        ...result,
        words: adjustedWords,
    };
}

/**
 * Merge transcription results from multiple chunks.
 * Uses confidence scoring, boundary detection, and fuzzy matching to resolve overlaps.
 * 
 * @param chunkResults - Array of { chunkStart, chunkEnd, result } objects
 * @returns Merged transcription result
 */
export function mergeChunkResults(chunkResults: ChunkResult[]): TranscriptionResult & { is_final: boolean, utterance_text: string } {
    const allWords: MergeWord[] = [];

    // 1. Flatten all words with absolute timestamps and metadata
    for (let chunkIdx = 0; chunkIdx < chunkResults.length; chunkIdx++) {
        const { chunkStart, chunkEnd, result } = chunkResults[chunkIdx];
        if (!result || !result.words || result.words.length === 0) continue;

        const words = result.words;
        // fallback if chunkEnd not provided, though we should provide it
        const effectiveChunkEnd = chunkEnd ?? (chunkStart + 30);
        const chunkDuration = effectiveChunkEnd - chunkStart;
        const chunkMidpoint = chunkStart + chunkDuration / 2;
        const isFirstChunk = chunkIdx === 0;
        const isLastChunk = chunkIdx === chunkResults.length - 1;

        for (let wordIdx = 0; wordIdx < words.length; wordIdx++) {
            const word = words[wordIdx];
            // Apply timing offset for better subtitle sync (slightly early is preferred)
            const absStart = +Math.max(0, word.start_time + chunkStart + TIMING_OFFSET_SECONDS).toFixed(3);
            const absEnd = +Math.max(0, word.end_time + chunkStart + TIMING_OFFSET_SECONDS).toFixed(3);

            // === Boundary Detection ===
            const isAtChunkStart = wordIdx < BOUNDARY_WORDS;
            const isAtChunkEnd = wordIdx >= words.length - BOUNDARY_WORDS;

            // First chunk's start isn't a boundary (it's the real audio start)
            // Last chunk's end isn't a boundary (it's the real audio end)
            const isStartBoundary = isAtChunkStart && !isFirstChunk;
            const isEndBoundary = isAtChunkEnd && !isLastChunk;
            const isBoundaryWord = isStartBoundary || isEndBoundary;

            // === Positional Confidence ===
            const wordMidpoint = (absStart + absEnd) / 2;
            const distanceFromCenter = Math.abs(wordMidpoint - chunkMidpoint);
            const maxDistance = chunkDuration / 2;
            const positionalConfidence = maxDistance > 0
                ? 1 - (distanceFromCenter / maxDistance)
                : 1;

            // === Combined Confidence ===
            let modelConfidence = word.confidence ?? 1.0;

            // Apply boundary penalty
            if (isBoundaryWord) {
                modelConfidence *= (1 - BOUNDARY_PENALTY);
            }

            const combinedConfidence = modelConfidence * (0.7 + 0.3 * positionalConfidence);

            allWords.push({
                ...word,
                start_time: absStart,
                end_time: absEnd,
                confidence: combinedConfidence,
                _isBoundary: isBoundaryWord,
                _boundaryType: isStartBoundary ? 'start' : isEndBoundary ? 'end' : null,
                _chunkIdx: chunkIdx,
            });
        }
    }

    // 2. Sort by start time, then prefer non-boundary words, then by confidence
    allWords.sort((a, b) => {
        const timeDiff = a.start_time - b.start_time;
        if (Math.abs(timeDiff) < 0.05) {
            // Same time region: prefer non-boundary words
            if (a._isBoundary !== b._isBoundary) {
                return a._isBoundary ? 1 : -1;
            }
            // Then by confidence (descending)
            return (b.confidence ?? 0) - (a.confidence ?? 0);
        }
        return timeDiff;
    });

    // 3. Merge with conflict resolution
    const mergedWords: MergeWord[] = [];

    for (const word of allWords) {
        if (mergedWords.length === 0) {
            mergedWords.push(word);
            if (DEBUG_MERGE) console.log(`[Merge] ADD (first): "${word.text}" [${word.start_time.toFixed(2)}s] chunk=${word._chunkIdx}`);
            continue;
        }

        let dominated = false;
        let replaceIdx = -1;

        // Check recent words for conflicts (look back up to 4 words)
        for (let i = mergedWords.length - 1; i >= Math.max(0, mergedWords.length - 4); i--) {
            const existing = mergedWords[i];

            // Skip if existing word ends well before current word starts
            if (existing.end_time < word.start_time - OVERLAP_THRESHOLD) break;

            const timeOverlap = computeTimeOverlap(existing, word);
            if (timeOverlap < 0.2) continue; // No meaningful overlap

            const existingText = (existing.text || '').trim().toLowerCase();
            const currentText = (word.text || '').trim().toLowerCase();
            const textSim = computeTextSimilarity(existingText, currentText);

            // === Case 1: Same/similar text (duplicate from overlap) ===
            if (textSim >= SIMILARITY_THRESHOLD) {
                // Prefer non-boundary word
                if (existing._isBoundary && !word._isBoundary) {
                    replaceIdx = i;
                    if (DEBUG_MERGE) console.log(`[Merge] REPLACE (dup, prefer non-boundary): "${existingText}" → "${currentText}" sim=${textSim.toFixed(2)}`);
                } else if (!existing._isBoundary && word._isBoundary) {
                    dominated = true;
                    if (DEBUG_MERGE) console.log(`[Merge] SKIP (dup, boundary word): "${currentText}" vs existing "${existingText}" sim=${textSim.toFixed(2)}`);
                } else {
                    // Both boundary or both non-boundary: use confidence
                    if ((word.confidence ?? 0) > (existing.confidence ?? 0)) {
                        replaceIdx = i;
                        if (DEBUG_MERGE) console.log(`[Merge] REPLACE (dup, higher conf): "${existingText}" → "${currentText}" conf=${word.confidence?.toFixed(2)} > ${existing.confidence?.toFixed(2)}`);
                    } else {
                        dominated = true;
                        if (DEBUG_MERGE) console.log(`[Merge] SKIP (dup, lower conf): "${currentText}" conf=${word.confidence?.toFixed(2)} <= ${existing.confidence?.toFixed(2)}`);
                    }
                }
                break;
            }

            // === Case 2: Substring/superstring (truncated word) ===
            if (existingText.length >= 2 && currentText.length >= 2) {
                const isSubstring = (
                    currentText.startsWith(existingText) ||
                    currentText.endsWith(existingText) ||
                    existingText.startsWith(currentText) ||
                    existingText.endsWith(currentText)
                );

                if (isSubstring && timeOverlap > 0.4) {
                    // Prefer the LONGER word (likely the complete word)
                    if (currentText.length > existingText.length) {
                        replaceIdx = i;
                        if (DEBUG_MERGE) console.log(`[Merge] REPLACE (substring, longer): "${existingText}" → "${currentText}" overlap=${(timeOverlap * 100).toFixed(0)}%`);
                    } else {
                        dominated = true;
                        if (DEBUG_MERGE) console.log(`[Merge] SKIP (substring, shorter): "${currentText}" vs "${existingText}" overlap=${(timeOverlap * 100).toFixed(0)}%`);
                    }
                    break;
                }
            }

            // === Case 3: Fragment concatenation (both boundary words) ===
            if (timeOverlap > 0.3 && textSim < 0.5 &&
                existing._boundaryType === 'end' && word._boundaryType === 'start') {

                const overlap = findTextOverlap(existingText, currentText);

                if (overlap.length >= 2) {
                    // Merge fragments: "remem" + "ember" → "remember"
                    const mergedText = existingText + currentText.slice(overlap.length);
                    if (DEBUG_MERGE) console.log(`[Merge] CONCAT: "${existingText}" + "${currentText}" → "${mergedText}" (overlap="${overlap}")`);

                    mergedWords[i] = {
                        ...existing,
                        text: mergedText,
                        end_time: word.end_time,
                        confidence: Math.max(existing.confidence ?? 0, word.confidence ?? 0),
                        _isBoundary: false,
                        _boundaryType: null,
                    };
                    dominated = true;
                    break;
                }
            }

            // === Case 4: Conflicting transcription (different text, high overlap) ===
            if (timeOverlap > 0.5 && textSim < 0.3) {
                // Strongly prefer non-boundary words
                if (existing._isBoundary && !word._isBoundary) {
                    replaceIdx = i;
                    if (DEBUG_MERGE) console.log(`[Merge] REPLACE (conflict, prefer non-boundary): "${existingText}" → "${currentText}"`);
                } else if (!existing._isBoundary && word._isBoundary) {
                    dominated = true;
                    if (DEBUG_MERGE) console.log(`[Merge] SKIP (conflict, boundary word): "${currentText}" vs "${existingText}"`);
                } else if ((word.confidence ?? 0) > (existing.confidence ?? 0) * 1.2) {
                    // Require 20% higher confidence to replace
                    replaceIdx = i;
                    if (DEBUG_MERGE) console.log(`[Merge] REPLACE (conflict, higher conf): "${existingText}" → "${currentText}"`);
                } else {
                    dominated = true;
                    if (DEBUG_MERGE) console.log(`[Merge] SKIP (conflict, lower conf): "${currentText}" vs "${existingText}"`);
                }
                break;
            }
        }

        if (replaceIdx >= 0) {
            mergedWords[replaceIdx] = word;
        } else if (!dominated) {
            mergedWords.push(word);
            if (DEBUG_MERGE) console.log(`[Merge] ADD: "${word.text}" [${word.start_time.toFixed(2)}s-${word.end_time.toFixed(2)}s] chunk=${word._chunkIdx} boundary=${word._isBoundary}`);
        }
    }

    // 4. Clean up internal metadata
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const cleanWords: Word[] = mergedWords.map(({ _isBoundary, _boundaryType, _chunkIdx, ...w }) => w);

    return {
        utterance_text: cleanWords.map(w => w.text).join(' '),
        words: cleanWords,
        is_final: true,
    };
}

/**
 * Compute temporal overlap ratio between two words.
 * Returns 0-1 where 1 = complete overlap of shorter word.
 */
function computeTimeOverlap(wordA: MergeWord, wordB: MergeWord): number {
    const overlapStart = Math.max(wordA.start_time, wordB.start_time);
    const overlapEnd = Math.min(wordA.end_time, wordB.end_time);

    if (overlapEnd <= overlapStart) return 0;

    const overlapDuration = overlapEnd - overlapStart;
    const minDuration = Math.min(
        wordA.end_time - wordA.start_time,
        wordB.end_time - wordB.start_time
    );

    return minDuration > 0 ? overlapDuration / minDuration : 0;
}

/**
 * Compute text similarity using Levenshtein distance ratio.
 * Returns 0-1 where 1 = identical.
 */
function computeTextSimilarity(textA: string, textB: string): number {
    if (textA === textB) return 1.0;
    if (textA === '' || textB === '') return 0;

    const maxLen = Math.max(textA.length, textB.length);
    const distance = levenshteinDistance(textA, textB);

    return 1 - (distance / maxLen);
}

/**
 * Levenshtein distance between two strings.
 */
function levenshteinDistance(s1: string, s2: string): number {
    const m = s1.length, n = s2.length;

    // Use single-row optimization for memory efficiency
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    let curr = new Array(n + 1);

    for (let i = 1; i <= m; i++) {
        curr[0] = i;
        for (let j = 1; j <= n; j++) {
            curr[j] = s1[i - 1] === s2[j - 1]
                ? prev[j - 1]
                : 1 + Math.min(prev[j], curr[j - 1], prev[j - 1]);
        }
        [prev, curr] = [curr, prev];
    }

    return prev[n];
}

/**
 * Find the longest suffix of 'a' that matches a prefix of 'b'.
 * Used for detecting word fragments that can be concatenated.
 */
function findTextOverlap(a: string, b: string): string {
    for (let len = Math.min(a.length, b.length); len > 0; len--) {
        if (a.slice(-len) === b.slice(0, len)) {
            return a.slice(-len);
        }
    }
    return '';
}

export function shouldChunkAudio(audio: Float32Array, sampleRate = 16000, thresholdSeconds = CHUNK_THRESHOLD_SECONDS): boolean {
    const durationSeconds = audio.length / sampleRate;
    return durationSeconds > thresholdSeconds;
}
