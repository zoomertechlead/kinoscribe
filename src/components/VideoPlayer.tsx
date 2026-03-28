import React, { KeyboardEvent, RefObject, ReactNode } from 'react';
import { useScrubber } from '../hooks/useScrubber';
import './VideoPlayer.css';

/**
 * Video dimensions interface.
 */
interface VideoDimensions {
    width: number;
    height: number;
}

/**
 * VideoPlayer component props.
 */
interface VideoPlayerProps {
    videoRef: RefObject<HTMLVideoElement | null>;
    videoUrl: string | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    videoDimensions: VideoDimensions;
    onTimeUpdate?: () => void;
    onLoadedMetadata?: () => void;
    onEnded?: () => void;
    onError?: (e: React.SyntheticEvent<HTMLVideoElement, Event>) => void;
    onPlayPause?: () => void;
    onPlay?: () => void;
    onPause?: () => void;
    onSeek?: (time: number) => void;
    children?: ReactNode; // For subtitle overlay
}

/**
 * Video player component with custom controls.
 */
export function VideoPlayer({
    videoRef,
    videoUrl,
    isPlaying,
    currentTime,
    duration,
    onTimeUpdate,
    onLoadedMetadata,
    onEnded,
    onError,
    onPlayPause,
    onPlay,
    onPause,
    onSeek,
    videoDimensions,
    children, // For subtitle overlay
}: VideoPlayerProps): React.ReactElement {
    // Format time as MM:SS
    const formatTime = (seconds: number): string => {
        if (!seconds || isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    // Use customized scrubber hook
    const { elementRef: progressRef, handleMouseDown } = useScrubber({
        duration,
        onSeek: onSeek || (() => { })
    });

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

    const containerStyle = (videoDimensions?.width && videoDimensions?.height)
        ? { aspectRatio: `${videoDimensions.width} / ${videoDimensions.height}`, maxHeight: '80vh' }
        : {};

    return (
        <div className="video-player" tabIndex={0} onKeyDown={handleKeyDown}>
            <div className="video-player__container" style={containerStyle}>
                {videoUrl ? (
                    <>
                        <video
                            ref={videoRef}
                            src={videoUrl}
                            className="video-player__video"
                            onTimeUpdate={onTimeUpdate}
                            onLoadedMetadata={onLoadedMetadata}
                            onEnded={onEnded}
                            onError={onError}
                            onPlay={onPlay}
                            onPause={onPause}
                            onClick={onPlayPause}
                        />
                        {/* Subtitle overlay layer */}
                        {children}
                    </>
                ) : (
                    <div className="video-player__placeholder">
                        <div className="video-player__placeholder-icon">🎬</div>
                        <p>Load a video to get started</p>
                    </div>
                )}
            </div>

            {videoUrl && (
                <div className="video-player__controls">
                    <button
                        className="video-player__play-btn btn-icon"
                        onClick={onPlayPause}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                    >
                        {isPlaying ? '⏸️' : '▶️'}
                    </button>

                    <div className="video-player__time">
                        {formatTime(currentTime)}
                    </div>

                    <div
                        className="video-player__progress"
                        ref={progressRef}
                        onMouseDown={handleMouseDown}
                    >
                        <div
                            className="video-player__progress-fill"
                            style={{ width: `${progressPercentage}%` }}
                        />
                        <div
                            className="video-player__progress-thumb"
                            style={{ left: `${progressPercentage}%` }}
                        />
                    </div>

                    <div className="video-player__time">
                        {formatTime(duration)}
                    </div>
                </div>
            )}
        </div>
    );
}

export default VideoPlayer;
