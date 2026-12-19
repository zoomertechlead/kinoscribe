import React, { useCallback, useRef, useEffect, useMemo, ChangeEvent, DragEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { VideoPlayer } from './components/VideoPlayer';
import { AudioPlayer } from './components/AudioPlayer';
import { SubtitleOverlay } from './components/SubtitleOverlay';
import { Timeline } from './components/Timeline';
import { TranscriptEditor } from './components/TranscriptEditor';
import { ExportPanel } from './components/ExportPanel';
import { useVideoPlayer } from './hooks/useVideoPlayer';
import { StartScreen } from './components/StartScreen';
import { useStore } from './store/useStore';
import { flattenLinesToWords } from './utils/lineUtils';
import './App.css';

export default function App(): React.ReactElement {
    // File input ref
    const fileInputRef = useRef<HTMLInputElement>(null);
    const transcriptionRequestRef = useRef(false);
    const dragCounterRef = useRef(0);

    // Video player hook
    const {
        videoRef,
        videoFile,
        videoUrl,
        isPlaying,
        currentTime,
        duration,
        dimensions,
        isAudioOnly,
        loadVideo,
        togglePlayPause,
        seek,
        extractVideoAudio,
        handlers: videoHandlers,
    } = useVideoPlayer();

    // Use Zustand Store
    const {
        // State
        hasSelectedModel,
        modelOptions,
        lines,
        transcription,

        // Status
        isModelLoading,
        isModelReady,
        modelProgress,
        modelProgressText,
        modelStage,
        estimatedLoadTime,
        elapsedLoadTime,
        isTranscribing,
        transcriptionProgress,
        transcriptionStatus,
        error: transcriptionError,
        vadSegments,

        // UI State
        isExtractingAudio,
        audioExtractionProgress,

        // Export State
        error: exportError,

        // Actions
        initWorker,
        loadModel,
        transcribe,
        clearTranscription,
        setIsExtractingAudio,
        setAudioExtractionProgress,
        setIsDragging,
        isDragging,
    } = useStore(useShallow(state => ({
        ...state
    })));

    // Initialize worker once
    useEffect(() => {
        initWorker();
    }, [initWorker]);

    // Derive words from lines (memoized)
    const words = useMemo(() => flattenLinesToWords(lines), [lines]);

    // Handle file selection
    const handleFileSelect = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            clearTranscription();
            await loadVideo(file);
        }
    }, [loadVideo, clearTranscription]);

    // Handle drag and drop
    const handleDragEnter = useCallback((e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current++;
        if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
            setIsDragging(true);
        }
    }, [setIsDragging]);

    const handleDragLeave = useCallback((e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current--;
        if (dragCounterRef.current === 0) {
            setIsDragging(false);
        }
    }, [setIsDragging]);

    const handleDragOver = useCallback((e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const handleDrop = useCallback(async (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        dragCounterRef.current = 0;

        const files = e.dataTransfer.files;
        if (files && files.length > 0) {
            const file = files[0];
            // Check if file is video or audio
            if (file.type.startsWith('video/') || file.type.startsWith('audio/')) {
                clearTranscription();
                await loadVideo(file);
            }
        }
    }, [loadVideo, clearTranscription, setIsDragging]);


    // Handle transcription
    const handleTranscribe = useCallback(async () => {
        if (transcriptionRequestRef.current) return;
        transcriptionRequestRef.current = true;

        try {
            if (!isModelReady && modelOptions) {
                await loadModel(modelOptions);
            }

            setIsExtractingAudio(true);
            setAudioExtractionProgress(0);

            // Extract audio from video
            const audioData = await extractVideoAudio((progress) => {
                setAudioExtractionProgress(progress * 100);
            });

            setIsExtractingAudio(false);

            // Transcribe
            await transcribe(audioData);

        } catch (err) {
            console.error('Transcription failed:', err);
        } finally {
            transcriptionRequestRef.current = false;
        }
    }, [isModelReady, loadModel, modelOptions, extractVideoAudio, transcribe, setIsExtractingAudio, setAudioExtractionProgress]);

    // Auto-transcribe when video loads and model is ready
    useEffect(() => {
        if (videoFile && !isTranscribing && !transcription && !transcriptionError && !isExtractingAudio && isModelReady) {
            handleTranscribe();
        }
    }, [videoFile, isTranscribing, transcription, transcriptionError, isExtractingAudio, isModelReady, handleTranscribe]);

    // Keep seek handler
    const handleLineClick = useCallback((time: number) => {
        seek(time);
    }, [seek]);

    // Determine overall status
    const getStatus = (): string => {
        if (isExtractingAudio) return `Extracting audio... ${Math.round(audioExtractionProgress)}%`;
        if (isTranscribing) return transcriptionStatus || `Transcribing... ${transcriptionProgress}%`;
        if (isModelLoading) {
            const isLoadingModelIntoMemory = modelStage === 'loading' || modelStage === 'warmup';
            const estimateText = (estimatedLoadTime && isLoadingModelIntoMemory) ? `Estimated: ~${estimatedLoadTime.duration}s` : null;
            const elapsedText = elapsedLoadTime > 0 ? `Elapsed: ${Math.round(elapsedLoadTime)}s` : null;
            const timing = [estimateText, elapsedText].filter(Boolean).join(' · ');
            const detail = modelProgressText || 'Preparing model';
            const base = timing ? `Preparing model — ${detail} (${timing})` : `Preparing model — ${detail}`;

            // If main UI is visible, we show queued message
            if (videoFile && !isExtractingAudio && !isTranscribing) {
                return `Video transcription queued — ${base}`;
            }
            return base;
        }
        if (transcriptionError) return `Error: ${transcriptionError}`;
        if (exportError) return `Export error: ${exportError}`;
        if (words.length > 0) return `${words.length} words transcribed`;
        if (isModelReady) return 'Model ready - load a video to transcribe';
        if (videoFile) return 'Video loaded - click Generate to transcribe';
        return 'Load a video to get started';
    };

    return (
        <div className="app">
            {!hasSelectedModel && (
                <StartScreen />
            )}
            {/* Header */}
            <header className="app__header">
                <div className="app__logo">
                    <span className="app__logo-icon">🎬</span>
                    <h1>KinoScribe</h1>
                </div>
                <p className="app__tagline">Subtitle Video Editor</p>
            </header>

            {/* Main content */}
            <main
                className={`app__main ${isDragging ? 'app__main--dragging' : ''}`}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
            >
                {/* Drag overlay */}
                {isDragging && (
                    <div className="app__drop-overlay">
                        <div className="app__drop-content">
                            <span className="app__drop-icon">📥</span>
                            <span className="app__drop-text">Drop video or audio file here</span>
                        </div>
                    </div>
                )}

                {/* Left column - Video and controls */}
                <div className="app__video-column">
                    {/* Video upload */}
                    <div className="app__upload-bar">
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="video/*,audio/*"
                            onChange={handleFileSelect}
                            className="app__file-input"
                            id="video-input"
                        />
                        <label htmlFor="video-input" className="btn-secondary app__upload-btn">
                            📂 {videoFile ? 'Change File' : 'Load Video/Audio'}
                        </label>

                        {videoFile && (
                            <span className="app__filename">{videoFile.name}</span>
                        )}
                    </div>

                    {/* Status bar */}
                    <div className="app__status-bar">
                        <span className={`app__status ${transcriptionError || exportError ? 'app__status--error' : ''}`}>
                            {getStatus()}
                        </span>

                        {isModelLoading && (
                            <div className="progress-bar app__progress">
                                <div
                                    className="progress-bar__fill"
                                    style={{ width: `${modelProgress}%` }}
                                />
                            </div>
                        )}
                    </div>

                    {/* Video/Audio player */}
                    {isAudioOnly ? (
                        <AudioPlayer
                            audioRef={videoRef}
                            audioUrl={videoUrl}
                            isPlaying={isPlaying}
                            currentTime={currentTime}
                            duration={duration}
                            onPlayPause={togglePlayPause}
                            onSeek={seek}
                            {...videoHandlers}
                        />
                    ) : (
                        <VideoPlayer
                            videoRef={videoRef}
                            videoUrl={videoUrl}
                            videoDimensions={dimensions}
                            isPlaying={isPlaying}
                            currentTime={currentTime}
                            duration={duration}
                            onPlayPause={togglePlayPause}
                            onSeek={seek}
                            {...videoHandlers}
                        >
                            <SubtitleOverlay
                                currentTime={currentTime}
                                visible={lines.length > 0}
                                videoDimensions={dimensions}
                            />
                        </VideoPlayer>
                    )}

                    {/* Timeline */}
                    {duration > 0 && (
                        <Timeline
                            duration={duration}
                            currentTime={currentTime}
                            isPlaying={isPlaying}
                            lines={lines}
                            words={words}
                            vadSegments={vadSegments}
                            onSeek={seek}
                        />
                    )}
                </div>

                {/* Right column - Sidebar */}
                <aside className="app__sidebar">
                    {/* Transcript */}
                    <TranscriptEditor
                        currentTime={currentTime}
                        onLineClick={handleLineClick}
                    />

                    {/* Export options */}
                    <ExportPanel videoFile={videoFile} />
                </aside>
            </main>

            {/* Footer */}
            <footer className="app__footer">
                <p>
                    Powered by <a href="https://github.com/ysdede/parakeet.js" target="_blank" rel="noopener noreferrer">parakeet.js</a> •
                    Client-side speech recognition with NVIDIA Parakeet
                </p>
            </footer>
        </div>
    );
}
