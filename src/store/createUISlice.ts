import type { StateCreator } from 'zustand';
import type { UIState } from '../types/ui';

type UISliceCreator = StateCreator<UIState, [], [], UIState>;

export const createUISlice: UISliceCreator = (set) => ({
    // State
    isExtractingAudio: false,
    audioExtractionProgress: 0,
    isDragging: false,

    // Actions
    setIsExtractingAudio: (isExtractingAudio: boolean) => set({ isExtractingAudio }),
    setAudioExtractionProgress: (audioExtractionProgress: number) => set({ audioExtractionProgress }),
    setIsDragging: (isDragging: boolean) => set({ isDragging }),
});
