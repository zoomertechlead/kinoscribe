import React, { useState, useEffect, ReactNode } from 'react';
import { useStore } from '../store/useStore';
import type { ModelOptions } from '../types/settings';
import './StartScreen.css';

type ModelVersion = 'v2' | 'v3';

/**
 * Start Screen component displayed before the main app.
 * Handles triggering the initial model load.
 */
export function StartScreen(): React.ReactElement {
    // Connect to store
    const {
        // Model Status
        isModelLoading: isLoading,
        modelProgress: progress,
        modelProgressText: progressText,
        modelStage,
        error,
        estimatedLoadTime,
        elapsedLoadTime,

        // Actions
        loadModel,
        setHasSelectedModel,
        setModelOptions,
    } = useStore();

    const [lastSelectedModel, setLastSelectedModel] = useState<ModelVersion>(() => {
        return localStorage.getItem('clanker_model_v3') === 'true' ? 'v3' : 'v2';
    });
    const [compatibilityError, setCompatibilityError] = useState<ReactNode | null>(null);

    // Only show estimate when actually loading/compiling the model into memory
    const isLoadingModelIntoMemory = modelStage === 'loading' || modelStage === 'warmup';

    useEffect(() => {
        const checkCompatibility = (): void => {
            const errors: string[] = [];

            // Check for WebCodecs
            if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
                errors.push("WebCodecs API (VideoEncoder/VideoDecoder) is missing.");
            }

            // Check for SharedArrayBuffer
            if (typeof SharedArrayBuffer === 'undefined') {
                errors.push("SharedArrayBuffer is missing. COOP/COEP headers might be missing or the browser is unsupported.");
            }

            if (errors.length > 0) {
                setCompatibilityError(
                    <>
                        <strong>Browser Incompatible</strong>
                        <ul style={{ textAlign: 'left', margin: '0.5rem 0', paddingLeft: '1.5rem' }}>
                            {errors.map((e, i) => <li key={i}>{e}</li>)}
                        </ul>
                        <p style={{ marginTop: '0.5rem' }}>
                            Please use the latest version of <strong>Chrome</strong>, <strong>Edge</strong>, or another Chromium-based browser on Desktop.
                        </p>
                    </>
                );
            }
        };

        checkCompatibility();
    }, []);

    const handleModelSelect = async (modelVersion: ModelVersion): Promise<void> => {
        const useV3Value = modelVersion === 'v3';
        setLastSelectedModel(modelVersion);
        localStorage.setItem('clanker_model_v3', String(useV3Value));

        const options: ModelOptions = {
            repoId: useV3Value
                ? 'istupakov/parakeet-tdt-0.6b-v3-onnx'
                : 'istupakov/parakeet-tdt-0.6b-v2-onnx'
        };

        // Update settings
        setModelOptions(options);

        // Start loading and immediately transition to main app
        loadModel(options);
        setHasSelectedModel(true);
    };


    return (
        <div className="start-screen">
            <div className="start-screen__content">
                <h1>
                    <span className="start-screen__title-text">KinoScribe</span>
                    <span className="start-screen__title-icon" style={{ marginLeft: '0.5rem' }}>🎬</span>
                </h1>
                <p className="start-screen__description">
                    Autocaption videos using local AI.
                </p>

                <p className="start-screen__instructions" style={{ marginTop: '1rem', marginBottom: '2rem', opacity: 0.8, maxWidth: '500px' }}>
                    Select a speech-to-text model to continue. The model will be downloaded on first use.
                </p>

                <div className="start-screen__actions">
                    {!isLoading && !error && !compatibilityError && (
                        <>
                            <div className="start-screen__model-select">
                                <label className="start-screen__model-label">Model Version:</label>
                                <div className="start-screen__model-buttons">
                                    <button
                                        className="start-screen__model-btn"
                                        onClick={() => handleModelSelect('v2')}
                                        title="Standard model (Recommended for English)"
                                    >
                                        English (Parakeet V2)
                                    </button>
                                    <button
                                        className="start-screen__model-btn"
                                        onClick={() => handleModelSelect('v3')}
                                        title="Multilingual model (Better for non-English audio)"
                                    >
                                        Multilingual (Parakeet V3)
                                    </button>
                                </div>
                            </div>
                        </>
                    )}

                    {compatibilityError && (
                        <div className="start-screen__error" style={{ display: 'block' }}>
                            {compatibilityError}
                        </div>
                    )}

                    {(isLoading || error) && (
                        <div className="start-screen__status">
                            {isLoading && (
                                <>
                                    <span className="start-screen__progress-text">
                                        {progressText || 'Initializing...'}
                                    </span>

                                    {estimatedLoadTime && isLoadingModelIntoMemory && (
                                        <div className="start-screen__estimate">
                                            <span className="start-screen__time-info">
                                                Estimated time: ~{estimatedLoadTime.duration}s
                                                {elapsedLoadTime > 0 && ` (Elapsed: ${Math.round(elapsedLoadTime)}s)`}
                                            </span>
                                        </div>
                                    )}

                                    <div className="start-screen__progress-bar">
                                        <div
                                            className={`start-screen__progress-fill ${progress === 0 ? 'start-screen__progress-fill--pulsing' : ''}`}
                                            style={{ width: `${Math.max(5, progress)}%` }} // Always show a little bit
                                        />
                                    </div>
                                </>
                            )}

                            {error && (
                                <div className="start-screen__error">
                                    ⚠️ {error}
                                    <br />
                                    <button
                                        className="btn-secondary"
                                        onClick={() => handleModelSelect(lastSelectedModel || 'v2')}
                                        style={{ marginTop: '0.5rem', fontSize: '0.9rem' }}
                                    >
                                        Try Again
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
