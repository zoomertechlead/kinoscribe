/**
 * Types for subtitle templates (karaoke style rendering).
 */

import type { Word } from './transcription';

/**
 * Word timing state for subtitle rendering.
 */
export type WordState = 'past' | 'current' | 'future';

/**
 * Font configuration for subtitles.
 */
export interface FontConfig {
    family: string;
    size: string;
    weight: string;
}

/**
 * Position configuration for subtitle container.
 */
export interface PositionConfig {
    bottom: string;
    left?: string;
    right?: string;
    transform?: string;
}

/**
 * Template configuration object.
 */
export interface TemplateConfig {
    font: FontConfig;
    position: PositionConfig;
}

/**
 * Style properties for word rendering.
 */
export interface WordStyle {
    color?: string;
    fontStyle?: string;
    opacity?: number;
    textShadow?: string;
    textTransform?: 'uppercase' | 'lowercase' | 'capitalize' | 'none';
    [key: string]: string | number | undefined;
}

/**
 * Template styles object.
 */
export interface TemplateStyles {
    current: WordStyle;
    past: WordStyle;
    future: WordStyle;
}

/**
 * Complete karaoke template interface.
 */
export interface KaraokeTemplate {
    name: string;
    config: TemplateConfig;
    styles: TemplateStyles;
    getContainerStyle: () => React.CSSProperties;
    getWordState: (word: Word, currentTime: number) => WordState;
    getWordStyle: (state: WordState) => React.CSSProperties;
}
