/**
 * Types for UI state management.
 */

/**
 * UI state slice interface.
 */
export interface UIState {
    // State
    isExtractingAudio: boolean;
    audioExtractionProgress: number;
    isDragging: boolean;

    // Actions
    setIsExtractingAudio: (isExtractingAudio: boolean) => void;
    setAudioExtractionProgress: (audioExtractionProgress: number) => void;
    setIsDragging: (isDragging: boolean) => void;
}
