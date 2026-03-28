import type { StateCreator } from 'zustand';
import type { SettingsState, ModelOptions } from '../types/settings';

type SettingsSliceCreator = StateCreator<SettingsState, [], [], SettingsState>;

export const createSettingsSlice: SettingsSliceCreator = (set) => ({
    // Model Selection
    hasSelectedModel: false,
    modelOptions: null as ModelOptions | null,
    setHasSelectedModel: (hasSelectedModel: boolean) => set({ hasSelectedModel }),
    setModelOptions: (modelOptions: ModelOptions | null) => set({ modelOptions }),

    // Appearance Settings
    baseColor: localStorage.getItem('baseColor') || '#ffffff',
    highlightColor: localStorage.getItem('highlightColor') || '#00ff88',
    selectedFont: localStorage.getItem('selectedFont') || "'Inter', sans-serif",
    isAllCaps: localStorage.getItem('isAllCaps') === 'true',
    fontSizeScale: parseFloat(localStorage.getItem('fontSizeScale') || '1.0'),
    subtitlePosition: parseInt(localStorage.getItem('subtitlePosition') || '10'),

    // Text Processing Settings
    capitalizeFirst: localStorage.getItem('capitalizeFirst') === 'true',
    removeTrailingPunctuation: localStorage.getItem('removeTrailingPunctuation') === 'true',

    // Actions
    setBaseColor: (baseColor: string) => {
        localStorage.setItem('baseColor', baseColor);
        set({ baseColor });
    },
    setHighlightColor: (highlightColor: string) => {
        localStorage.setItem('highlightColor', highlightColor);
        set({ highlightColor });
    },
    setSelectedFont: (selectedFont: string) => {
        localStorage.setItem('selectedFont', selectedFont);
        set({ selectedFont });
    },
    setIsAllCaps: (isAllCaps: boolean) => {
        localStorage.setItem('isAllCaps', String(isAllCaps));
        set({ isAllCaps });
    },
    setFontSizeScale: (fontSizeScale: number) => {
        localStorage.setItem('fontSizeScale', fontSizeScale.toString());
        set({ fontSizeScale });
    },
    setSubtitlePosition: (subtitlePosition: number) => {
        localStorage.setItem('subtitlePosition', subtitlePosition.toString());
        set({ subtitlePosition });
    },
    setCapitalizeFirst: (capitalizeFirst: boolean) => {
        localStorage.setItem('capitalizeFirst', String(capitalizeFirst));
        set({ capitalizeFirst });
    },
    setRemoveTrailingPunctuation: (removeTrailingPunctuation: boolean) => {
        localStorage.setItem('removeTrailingPunctuation', String(removeTrailingPunctuation));
        set({ removeTrailingPunctuation });
    },
});
