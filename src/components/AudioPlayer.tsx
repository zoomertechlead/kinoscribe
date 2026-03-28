import React, { KeyboardEvent, RefObject, MouseEvent } from 'react';
import './AudioPlayer.css';

/**
 * AudioPlayer component props.
 */
interface AudioPlayerProps {
    audioRef: RefObject<HTMLAudioElement | HTMLVideoElement | null>;
    audioUrl: string | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    onTimeUpdate?: () => void;
    onLoadedMetadata?: () => void;
    onEnded?: () => void;
    onError?: (e: React.SyntheticEvent<HTMLAudioElement | HTMLVideoElement, Event>) => void;
    onPlay?: () => void;
    onPause?: () => void;
    onPlayPause?: () => void;
    onSeek?: (time: number) => void;
}

/**
 * Audio player component with custom controls.
 * Simplified version of VideoPlayer for audio-only files.
 */
export function AudioPlayer({
    audioRef,
    audioUrl,
    isPlaying,
    currentTime,
    duration,
    onTimeUpdate,
    onLoadedMetadata,
    onEnded,
    onError,
    onPlayPause,
    onSeek,
}: AudioPlayerProps): React.ReactElement {
    // Format time as MM:SS
    const formatTime = (seconds: number): string => {
        if (!seconds || isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    // Handle progress bar click
    const handleProgressClick = (e: MouseEvent<HTMLDivElement>): void => {
        const rect = e.currentTarget.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const percentage = clickX / rect.width;
        const newTime = percentage * duration;
        onSeek?.(newTime);
    };

    // Handle keyboard shortcuts
    const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
        switch (e.key) {
            case ' ':
                e.preventDefault();
                onPlayPause?.();
                break;
            case 'ArrowLeft':
                e.preventDefault();
                onSeek?.(Math.max(0, currentTime - 5));
                break;
            case 'ArrowRight':
                e.preventDefault();
                onSeek?.(Math.min(duration, currentTime + 5));
                break;
            default:
                break;
        }
    };

    const progressPercentage = duration > 0 ? (currentTime / duration) * 100 : 0;

    return (
        <div className="audio-player" tabIndex={0} onKeyDown={handleKeyDown}>
            {/* Hidden audio element */}
            {audioUrl && (
                <audio
                    ref={audioRef as RefObject<HTMLAudioElement>}
                    src={audioUrl}
                    onTimeUpdate={onTimeUpdate}
                    onLoadedMetadata={onLoadedMetadata}
                    onEnded={onEnded}
                    onError={onError}
                />
            )}

            <div className="audio-player__container">
                {audioUrl ? (
                    <div className="audio-player__display">
                        <div className="audio-player__icon">🎵</div>
                        <div className="audio-player__info">
                            <span className="audio-player__label">Audio File</span>
                            <span className="audio-player__time-display">
                                {formatTime(currentTime)} / {formatTime(duration)}
                            </span>
                        </div>
                    </div>
                ) : (
                    <div className="audio-player__placeholder">
                        <div className="audio-player__placeholder-icon">🎵</div>
                        <p>Load an audio file to get started</p>
                    </div>
                )}
            </div>

            {audioUrl && (
                <div className="audio-player__controls">
                    <button
                        className="audio-player__play-btn btn-icon"
                        onClick={onPlayPause}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                    >
                        {isPlaying ? '⏸️' : '▶️'}
                    </button>

                    <div className="audio-player__time">
                        {formatTime(currentTime)}
                    </div>

                    <div
                        className="audio-player__progress"
                        onClick={handleProgressClick}
                    >
                        <div
                            className="audio-player__progress-fill"
                            style={{ width: `${progressPercentage}%` }}
                        />
                        <div
                            className="audio-player__progress-thumb"
                            style={{ left: `${progressPercentage}%` }}
                        />
                    </div>

                    <div className="audio-player__time">
                        {formatTime(duration)}
                    </div>
                </div>
            )}
        </div>
    );
}

export default AudioPlayer;
