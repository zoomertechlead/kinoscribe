import React, { useMemo, ChangeEvent } from 'react';
import { exportAsSrt, exportAsVtt, exportAsPlainText } from '../utils/subtitleExport';
import { flattenLinesToWords } from '../utils/lineUtils';
import { isWebCodecsSupported } from '../utils/videoExporter';
import { useStore } from '../store/useStore';
import { karaokeTemplate } from '../templates/karaoke';
import type { KaraokeTemplate } from '../types/template';
import './ExportPanel.css';

/**
 * Font option interface.
 */
interface FontOption {
    name: string;
    value: string;
}

const FONTS: FontOption[] = [
    { name: 'Inter', value: "'Inter', sans-serif" },
    { name: 'Roboto', value: "'Roboto', sans-serif" },
    { name: 'Lora', value: "'Lora', serif" },
    { name: 'Montserrat', value: "'Montserrat', sans-serif" },
    { name: 'Open Sans', value: "'Open Sans', sans-serif" },
    { name: 'Lato', value: "'Lato', sans-serif" },
    { name: 'Poppins', value: "'Poppins', sans-serif" },
    { name: 'Bangers', value: "'Bangers', cursive" },
    { name: 'Permanent Marker', value: "'Permanent Marker', cursive" },
    { name: 'Oswald', value: "'Oswald', sans-serif" },
    { name: 'Rubik Mono One', value: "'Rubik Mono One', sans-serif" },
];

/**
 * ExportPanel component props.
 */
interface ExportPanelProps {
    videoFile: File | null;
}

/**
 * Export panel component with video and subtitle export options.
 */
export function ExportPanel({ videoFile }: ExportPanelProps): React.ReactElement {
    const isAudioOnly = videoFile && videoFile.type.startsWith('audio/');
    const webCodecsSupported = isWebCodecsSupported();
    // Connect to store
    const {
        // Data
        // Export State & Actions
        isExporting,
        exportProgress,
        exportStatus,
        exportVideo,
        cancelExport,

        // Settings
        baseColor, setBaseColor,
        highlightColor, setHighlightColor,
        selectedFont, setSelectedFont,
        isAllCaps, setIsAllCaps,
        capitalizeFirst, setCapitalizeFirst,
        removeTrailingPunctuation, setRemoveTrailingPunctuation,
        fontSizeScale, setFontSizeScale,
        subtitlePosition, setSubtitlePosition,
    } = useStore();


    // Get lines from store
    const lines = useStore(state => state.lines);
    const words = useMemo(() => flattenLinesToWords(lines), [lines]);
    const modelDispose = useStore(state => state.disposeModel); // For memory management

    const getBaseFilename = (): string => {
        if (!videoFile) return 'kinoscribe-export';
        const name = videoFile.name;
        return name.substring(0, name.lastIndexOf('.')) || name;
    };

    const handleExportSrt = (): void => {
        if (words.length === 0) return;
        const content = exportAsSrt(words);
        const filename = getBaseFilename();
        const blob = new Blob([content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename}.srt`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleExportVtt = (): void => {
        if (words.length === 0) return;
        const content = exportAsVtt(words);
        const filename = getBaseFilename();
        const blob = new Blob([content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename}.vtt`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleExportTxt = (): void => {
        if (words.length === 0) return;
        const content = exportAsPlainText(words);
        const filename = getBaseFilename();
        const blob = new Blob([content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleExportVideo = async (): Promise<void> => {
        if (!videoFile || words.length === 0) return;

        // Reconstruct template configuration
        const template: KaraokeTemplate = {
            ...karaokeTemplate,
            config: {
                ...karaokeTemplate.config,
                font: {
                    ...karaokeTemplate.config.font,
                    family: selectedFont,
                },
                position: {
                    ...karaokeTemplate.config.position,
                    bottom: `${subtitlePosition}%`,
                }
            },
            styles: {
                ...karaokeTemplate.styles,
                current: {
                    ...karaokeTemplate.styles.current,
                    color: highlightColor,
                },
                future: {
                    ...karaokeTemplate.styles.future,
                    color: baseColor,
                },
                past: {
                    ...karaokeTemplate.styles.past,
                }
            }
        };

        if (isAllCaps) {
            const capsStyle = { textTransform: 'uppercase' as const };
            template.styles.current = { ...template.styles.current, ...capsStyle };
            template.styles.future = { ...template.styles.future, ...capsStyle };
            template.styles.past = { ...template.styles.past, ...capsStyle };
        }

        const filename = getBaseFilename();

        exportVideo({
            videoFile,
            lines,
            words,
            template,
            textOptions: {
                capitalizeFirst,
                removeTrailingPunctuation,
                fontSizeScale,
            },
            filename,
            onDisposeModel: modelDispose,
        });
    };

    const hasTranscription = words.length > 0;


    return (
        <div className="export-panel card">
            <h3>Export</h3>

            {!hasTranscription ? (
                <p className="export-panel__notice">
                    Generate a transcription first to enable export options.
                </p>
            ) : (
                <>
                    {/* Video Export - only for video files */}
                    {!isAudioOnly && (
                        <div className="export-panel__section">
                            <h4>Video Export</h4>
                            <p className="export-panel__description">
                                Export video with burned-in subtitles
                            </p>

                            {/* Color Configuration */}
                            <div className="export-panel__options-group">
                                <h5 className="export-panel__options-title">Appearance</h5>
                                <div className="export-panel__color-row">
                                    <label className="export-panel__color-label">
                                        <span>Base</span>
                                        <input
                                            type="color"
                                            value={baseColor || '#ffffff'}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setBaseColor?.(e.target.value)}
                                            className="export-panel__color-input"
                                            title="Base text color"
                                        />
                                    </label>
                                    <label className="export-panel__color-label">
                                        <span>Highlight</span>
                                        <input
                                            type="color"
                                            value={highlightColor || '#00ff88'}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setHighlightColor?.(e.target.value)}
                                            className="export-panel__color-input"
                                            title="Highlight text color"
                                        />
                                    </label>
                                </div>

                                <div className="export-panel__font-options">
                                    <label className="export-panel__select-label">
                                        <span>Font</span>
                                        <select
                                            value={selectedFont}
                                            onChange={(e: ChangeEvent<HTMLSelectElement>) => setSelectedFont?.(e.target.value)}
                                            className="export-panel__select"
                                            style={{ fontFamily: selectedFont }}
                                        >
                                            {FONTS.map(font => (
                                                <option key={font.name} value={font.value} style={{ fontFamily: font.value }}>
                                                    {font.name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>

                                    <label className="export-panel__checkbox" style={{ marginTop: '8px' }}>
                                        <input
                                            type="checkbox"
                                            checked={isAllCaps}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setIsAllCaps?.(e.target.checked)}
                                        />
                                        <span>ALL CAPS</span>
                                    </label>
                                    <label className="export-panel__checkbox">
                                        <input
                                            type="checkbox"
                                            checked={capitalizeFirst}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setCapitalizeFirst(e.target.checked)}
                                        />
                                        <span>Capitalize first word</span>
                                    </label>
                                    <label className="export-panel__checkbox">
                                        <input
                                            type="checkbox"
                                            checked={removeTrailingPunctuation}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setRemoveTrailingPunctuation(e.target.checked)}
                                        />
                                        <span>Remove trailing punctuation</span>
                                    </label>
                                </div>

                                <div className="export-panel__slider-group">
                                    <label className="export-panel__slider-label">
                                        <span>Size: {Math.round(fontSizeScale * 100)}%</span>
                                        <input
                                            type="range"
                                            min="0.5"
                                            max="2"
                                            step="0.1"
                                            value={fontSizeScale}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setFontSizeScale?.(parseFloat(e.target.value))}
                                            className="export-panel__slider"
                                        />
                                    </label>
                                    <label className="export-panel__slider-label">
                                        <span>Position: {subtitlePosition}% from bottom</span>
                                        <input
                                            type="range"
                                            min="5"
                                            max="45"
                                            step="1"
                                            value={subtitlePosition}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setSubtitlePosition?.(parseInt(e.target.value))}
                                            className="export-panel__slider"
                                        />
                                    </label>
                                </div>
                            </div>

                            {!webCodecsSupported && (
                                <div className="export-panel__warning">
                                    ⚠️ Video export requires WebCodecs API. Please use Chrome or Edge.
                                </div>
                            )}

                            {isExporting ? (
                                <div className="export-panel__progress">
                                    <div className="progress-bar">
                                        <div
                                            className="progress-bar__fill"
                                            style={{ width: `${exportProgress}%` }}
                                        />
                                    </div>
                                    <span className="export-panel__status">{exportStatus}</span>
                                    <button onClick={cancelExport} className="btn-text">Cancel</button>
                                </div>
                            ) : (
                                <button
                                    className="btn-primary export-panel__btn"
                                    onClick={handleExportVideo}
                                    disabled={!webCodecsSupported || !videoFile}
                                >
                                    🎬 Export MP4
                                </button>
                            )}
                        </div>
                    )}

                    {/* Subtitle Export */}
                    <div className="export-panel__section">
                        <h4>Subtitle Export</h4>
                        <p className="export-panel__description">
                            Download subtitles as standard formats
                        </p>

                        <div className="export-panel__buttons">
                            <button
                                className="btn-secondary export-panel__btn"
                                onClick={handleExportSrt}
                            >
                                📄 SRT
                            </button>
                            <button
                                className="btn-secondary export-panel__btn"
                                onClick={handleExportVtt}
                            >
                                📄 VTT
                            </button>
                            <button
                                className="btn-secondary export-panel__btn"
                                onClick={handleExportTxt}
                            >
                                📄 TXT
                            </button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}

export default ExportPanel;
