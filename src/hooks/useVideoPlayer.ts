import { useState, useRef, useCallback, useEffect, RefObject } from 'react';
import { extractAudio } from '../utils/audioExtractor';

/**
 * Video dimensions interface.
 */
interface VideoDimensions {
    width: number;
    height: number;
}

/**
 * Video player event handlers.
 */
interface VideoEventHandlers {
    onLoadedMetadata: () => void;
    onTimeUpdate: () => void;
    onEnded: () => void;
    onError: (e: React.SyntheticEvent<HTMLVideoElement | HTMLAudioElement, Event>) => void;
    onPlay: () => void;
    onPause: () => void;
}

/**
 * Return type for useVideoPlayer hook.
 */
export interface UseVideoPlayerReturn {
    // Refs
    videoRef: RefObject<HTMLVideoElement | null>;

    // State
    videoFile: File | null;
    videoUrl: string | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    dimensions: VideoDimensions;
    isLoading: boolean;
    error: string | null;
    isAudioOnly: boolean;

    // Actions
    loadVideo: (file: File) => Promise<void>;
    play: () => void;
    pause: () => void;
    togglePlayPause: () => void;
    seek: (time: number) => void;
    seekBy: (delta: number) => void;
    extractVideoAudio: (onProgress?: (progress: number) => void) => Promise<Float32Array>;

    // Event handlers (to attach to video element)
    handlers: VideoEventHandlers;
}

/**
 * Custom hook for video player state management.
 * Handles playback, seeking, and audio extraction.
 */
export function useVideoPlayer(): UseVideoPlayerReturn {
    // Video element ref
    const videoRef = useRef<HTMLVideoElement>(null);

    // Player state
    const [videoFile, setVideoFile] = useState<File | null>(null);
    const [videoUrl, setVideoUrl] = useState<string | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isAudioOnly, setIsAudioOnly] = useState(false);

    // Video dimensions
    const [dimensions, setDimensions] = useState<VideoDimensions>({ width: 0, height: 0 });

    /**
     * Load a video file.
     */
    const loadVideo = useCallback(async (file: File) => {
        setIsLoading(true);
        setError(null);

        // Clean up previous video URL
        if (videoUrl) {
            URL.revokeObjectURL(videoUrl);
        }

        try {
            const url = URL.createObjectURL(file);
            setVideoFile(file);
            setVideoUrl(url);
            setIsAudioOnly(file.type.startsWith('audio/'));
            setIsPlaying(false);
            setCurrentTime(0);
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setIsLoading(false);
        }
    }, [videoUrl]);

    /**
     * Handle video metadata loaded.
     */
    const handleLoadedMetadata = useCallback(() => {
        const video = videoRef.current;
        if (video) {
            setDuration(video.duration);
            setDimensions({
                width: video.videoWidth,
                height: video.videoHeight,
            });
        }
    }, []);

    /**
     * Handle time update.
     */
    const handleTimeUpdate = useCallback(() => {
        const video = videoRef.current;
        if (video) {
            setCurrentTime(video.currentTime);
        }
    }, []);

    // High-frequency time update loop for smooth subtitle sync
    useEffect(() => {
        let animationFrameId: number;

        const updateTime = () => {
            const video = videoRef.current;
            if (video) {
                if (!video.paused && !video.ended) {
                    setCurrentTime(video.currentTime);
                }
                // Continue loop while effect is active
                animationFrameId = requestAnimationFrame(updateTime);
            }
        };

        if (isPlaying) {
            updateTime();
        }

        return () => {
            if (animationFrameId) {
                cancelAnimationFrame(animationFrameId);
            }
        };
    }, [isPlaying]);

    /**
     * Play video.
     */
    const play = useCallback(() => {
        const video = videoRef.current;
        if (video) {
            video.play().catch(err => console.error("Error playing video:", err));
        }
    }, []);

    /**
     * Pause video.
     */
    const pause = useCallback(() => {
        const video = videoRef.current;
        if (video) {
            video.pause();
        }
    }, []);

    /**
     * Toggle play/pause.
     */
    const togglePlayPause = useCallback(() => {
        if (isPlaying) {
            pause();
        } else {
            play();
        }
    }, [isPlaying, play, pause]);

    /**
     * Seek to a specific time.
     */
    const seek = useCallback((time: number) => {
        const video = videoRef.current;
        if (video) {
            video.currentTime = Math.max(0, Math.min(time, duration));
            setCurrentTime(video.currentTime);
        }
    }, [duration]);

    /**
     * Seek by relative amount.
     */
    const seekBy = useCallback((delta: number) => {
        seek(currentTime + delta);
    }, [currentTime, seek]);

    /**
     * Extract audio from loaded video.
     * @param onProgress - Progress callback
     * @returns Audio PCM data
     */
    const extractVideoAudio = useCallback(async (onProgress?: (progress: number) => void): Promise<Float32Array> => {
        if (!videoFile) {
            throw new Error('No video loaded');
        }

        return await extractAudio(videoFile, { onProgress: onProgress || undefined });
    }, [videoFile]);

    /**
     * Handle video ended.
     */
    const handleEnded = useCallback(() => {
        setIsPlaying(false);
    }, []);

    /**
     * Handle video play event.
     */
    const handlePlay = useCallback(() => {
        setIsPlaying(true);
    }, []);

    /**
     * Handle video pause event.
     */
    const handlePause = useCallback(() => {
        setIsPlaying(false);
    }, []);

    /**
     * Handle video error.
     */
    const handleError = useCallback((e: React.SyntheticEvent<HTMLVideoElement | HTMLAudioElement, Event>) => {
        const target = e.target as HTMLVideoElement | HTMLAudioElement;
        const errorMessage = (target as HTMLVideoElement)?.error?.message || 'Unknown error';
        setError(`Media error: ${errorMessage}`);
        setIsLoading(false);
        setIsPlaying(false);
    }, []);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (videoUrl) {
                URL.revokeObjectURL(videoUrl);
            }
        };
    }, [videoUrl]);

    return {
        // Refs
        videoRef,

        // State
        videoFile,
        videoUrl,
        isPlaying,
        currentTime,
        duration,
        dimensions,
        isLoading,
        error,
        isAudioOnly,

        // Actions
        loadVideo,
        play,
        pause,
        togglePlayPause,
        seek,
        seekBy,
        extractVideoAudio,

        // Event handlers (to attach to video element)
        handlers: {
            onLoadedMetadata: handleLoadedMetadata,
            onTimeUpdate: handleTimeUpdate,
            onEnded: handleEnded,
            onError: handleError,
            onPlay: handlePlay,
            onPause: handlePause,
        },
    };
}

export default useVideoPlayer;
