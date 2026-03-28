/**
 * Types for application settings state and actions.
 */

/**
 * Model options passed to the transcription worker.
 */
export interface ModelOptions {
    modelId?: string;
    quantized?: boolean;
    [key: string]: unknown;
}

/**
 * Settings state slice interface.
 */
export interface SettingsState {
    // Model Selection
    hasSelectedModel: boolean;
    modelOptions: ModelOptions | null;
    setHasSelectedModel: (hasSelectedModel: boolean) => void;
    setModelOptions: (modelOptions: ModelOptions | null) => void;

    // Appearance Settings
    baseColor: string;
    highlightColor: string;
    selectedFont: string;
    isAllCaps: boolean;
    fontSizeScale: number;
    subtitlePosition: number;

    // Text Processing Settings
    capitalizeFirst: boolean;
    removeTrailingPunctuation: boolean;

    // Actions
    setBaseColor: (baseColor: string) => void;
    setHighlightColor: (highlightColor: string) => void;
    setSelectedFont: (selectedFont: string) => void;
    setIsAllCaps: (isAllCaps: boolean) => void;
    setFontSizeScale: (fontSizeScale: number) => void;
    setSubtitlePosition: (subtitlePosition: number) => void;
    setCapitalizeFirst: (capitalizeFirst: boolean) => void;
    setRemoveTrailingPunctuation: (removeTrailingPunctuation: boolean) => void;
}
