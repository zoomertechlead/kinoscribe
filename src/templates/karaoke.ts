/**
 * Karaoke Subtitle Template
 * Default animation template with word-level highlighting.
 */

import type { Word } from '../types/transcription';
import type { KaraokeTemplate, WordState } from '../types/template';

/**
 * Extended karaoke template with additional properties.
 */
interface KaraokeTemplateImpl extends KaraokeTemplate {
    id: string;
    description: string;
    transitions: {
        enter: string;
        exit: string;
    };
    minHighlightDuration: number;
}

export const karaokeTemplate: KaraokeTemplateImpl = {
    id: 'karaoke',
    name: 'Karaoke Highlight',
    description: 'Classic karaoke-style highlighting where the current word pops and glows',

    // Default configuration
    config: {
        font: {
            family: "'Inter', sans-serif",
            weight: '700',
            size: '2.5rem',
        },
        position: {
            bottom: '10%',
        },
    },

    // Styling for different word states
    styles: {
        past: {
            color: 'rgba(255, 255, 255, 0.6)',
            transform: 'scale(1)',
            WebkitTextStroke: '0.125em rgba(0, 0, 0, 0.8)',
            paintOrder: 'stroke fill',
        },
        current: {
            color: '#00ff88',
            transform: 'scale(1.1)',
            WebkitTextStroke: '0.125em rgba(0, 0, 0, 0.8)',
            paintOrder: 'stroke fill',
        },
        future: {
            color: 'rgba(255, 255, 255, 0.4)',
            transform: 'scale(1)',
            WebkitTextStroke: '0.125em rgba(0, 0, 0, 0.8)',
            paintOrder: 'stroke fill',
        },
    },

    // CSS transition timing
    transitions: {
        enter: '0.1s ease-out',
        exit: '0.2s ease-in',
    },

    /**
     * Minimum duration (in seconds) a word should be highlighted as "current".
     * Words shorter than this will have their end_time extended for display purposes.
     * This ensures animations complete and frames capture the highlight.
     */
    minHighlightDuration: 0.15, // 150ms matches karaoke-pop animation duration

    /**
     * Get CSS styles for a word based on its state.
     * @param state - Word state
     * @returns CSS style object
     */
    getWordStyle(state: WordState): React.CSSProperties {
        const baseStyles = this.styles[state] || this.styles.future;
        return {
            ...baseStyles,
            fontFamily: this.config.font.family,
            fontWeight: this.config.font.weight,
            transition: `all ${this.transitions.enter}`,
            display: 'inline-block',
            padding: '0 0.1em',
        } as React.CSSProperties;
    },

    /**
     * Determine word state based on current time.
     * For very short words, extends the "current" window to ensure visibility.
     * @param word - Word object with start_time, end_time
     * @param currentTime - Current playback time in seconds
     * @returns Word state: 'past' | 'current' | 'future'
     */
    getWordState(word: Word, currentTime: number): WordState {
        const actualDuration = word.end_time - word.start_time;
        // Extend the effective end time for short words
        const effectiveEndTime = actualDuration < this.minHighlightDuration
            ? word.start_time + this.minHighlightDuration
            : word.end_time;

        if (currentTime >= word.start_time && currentTime <= effectiveEndTime) {
            return 'current';
        } else if (currentTime > effectiveEndTime) {
            return 'past';
        }
        return 'future';
    },

    /**
     * Get container styles for the subtitle overlay.
     * @returns CSS style object for container
     */
    getContainerStyle(): React.CSSProperties {
        return {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: this.config.position.bottom,
            textAlign: 'center',
            fontSize: this.config.font.size,
            fontFamily: this.config.font.family,
            fontWeight: this.config.font.weight,
            pointerEvents: 'none',
            userSelect: 'none',
            zIndex: 10,
        };
    },
};

export default karaokeTemplate;
