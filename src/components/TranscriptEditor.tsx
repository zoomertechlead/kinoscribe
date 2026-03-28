import React, { useState, useCallback, useEffect, useRef, KeyboardEvent, MouseEvent, FocusEvent, ChangeEvent } from 'react';
import { useStore } from '../store/useStore';
import type { Line } from '../types/transcription';
import './TranscriptEditor.css';

/**
 * Format time in mm:ss.ms format
 */
const formatTimestamp = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 100);
    return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
};

/**
 * Parse timestamp string back to seconds
 */
const parseTimestamp = (str: string): number | null => {
    const match = str.match(/^(\d+):(\d{1,2})(?:\.(\d{1,2}))?$/);
    if (!match) return null;
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    const ms = match[3] ? parseInt(match[3].padEnd(2, '0'), 10) : 0;
    return mins * 60 + secs + ms / 100;
};

/**
 * Adjust timestamp string by delta seconds.
 */
const adjustTimestamp = (value: string, deltaSeconds: number): string => {
    const current = parseTimestamp(value);
    if (current === null) return value;
    const next = Math.max(0, current + deltaSeconds);
    return formatTimestamp(next);
};

/**
 * TranscriptEditor component props.
 */
interface TranscriptEditorProps {
    currentTime?: number;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    onLineClick?: (time: number) => void;
}

/**
 * Word range interface.
 */
interface WordRange {
    start: number;
    end: number;
}

/**
 * Transcript editor component showing lines with editable timestamps and text.
 * Clicking a line seeks to that time in the video.
 */
export function TranscriptEditor({
    currentTime = 0,
    // onLineClick prop is kept for API compatibility but not used internally
}: TranscriptEditorProps): React.ReactElement {
    // Connect to store
    const {
        lines,
        updateLine: onUpdateLine,
        deleteLine: onDeleteLine,
        splitLine: onSplitLine,
        mergeLines: onMergeLines,
        undo: onUndo,
        redo: onRedo,
        history,
        future,
        splitAllLinesToWords: onSplitAllLinesToWords,
    } = useStore();

    const canUndo = history.length > 0;
    const canRedo = future.length > 0;

    const [editingId, setEditingId] = useState<string | null>(null);
    const [editText, setEditText] = useState('');
    const [editTimestamp, setEditTimestamp] = useState('');
    const [editEndTimestamp, setEditEndTimestamp] = useState('');
    const [initialCursorPos, setInitialCursorPos] = useState(0);
    const editRowRef = useRef<HTMLDivElement>(null);

    // Determine if a line is currently active
    const isLineActive = (line: Line): boolean => {
        return currentTime >= line.startTime && currentTime <= line.endTime;
    };

    // Determine if a line has been spoken
    const isLinePast = (line: Line): boolean => {
        return currentTime > line.endTime;
    };

    // Start editing a line with cursor at click position
    const handleStartEdit = useCallback((line: Line, e?: MouseEvent<HTMLDivElement>) => {
        e?.stopPropagation();
        setEditingId(line.id);
        setEditText(line.text);
        setEditTimestamp(formatTimestamp(line.startTime));
        setEditEndTimestamp(formatTimestamp(line.endTime));

        // Calculate cursor position from click location
        let cursorPos = 0;
        if (e) {
            // Try to find the text span that was clicked
            const textSpan = e.currentTarget.querySelector('.transcript-editor__text');
            if (textSpan) {
                const rect = textSpan.getBoundingClientRect();
                const clickX = e.clientX - rect.left;

                // Estimate character position based on average character width
                // We'll use a rough estimate and then refine using a canvas measurement
                const text = line.text;
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    // Use same font as the input
                    ctx.font = '14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

                    // Find the character position by measuring text widths
                    let bestPos = 0;
                    let minDist = Infinity;

                    for (let i = 0; i <= text.length; i++) {
                        const width = ctx.measureText(text.substring(0, i)).width;
                        const dist = Math.abs(width - clickX);
                        if (dist < minDist) {
                            minDist = dist;
                            bestPos = i;
                        }
                    }
                    cursorPos = bestPos;
                }
            }
        }
        setInitialCursorPos(cursorPos);
    }, []);

    // Save edits
    const handleSaveEdit = useCallback((lineId: string) => {
        const newStartTime = parseTimestamp(editTimestamp);
        const newEndTime = parseTimestamp(editEndTimestamp);

        const updates: Partial<Line> = {
            text: editText,
            startTime: newStartTime !== null ? newStartTime : undefined,
            endTime: newEndTime !== null ? newEndTime : undefined,
        };

        if (onUpdateLine) {
            onUpdateLine(lineId, updates);
        }
        setEditingId(null);
    }, [editText, editTimestamp, editEndTimestamp, onUpdateLine]);

    // Save when focus leaves the edit row (but not when focusing another field inside it)
    const handleEditRowBlur = useCallback((lineId: string, e: FocusEvent<HTMLDivElement>) => {
        if (!editRowRef.current) {
            handleSaveEdit(lineId);
            return;
        }

        const nextFocus = e.relatedTarget as Node | null;
        if (nextFocus && editRowRef.current.contains(nextFocus)) {
            return;
        }

        handleSaveEdit(lineId);
    }, [handleSaveEdit]);

    // Split line - split first using original timing, then text edits are handled by the split
    const handleSplit = useCallback((lineId: string, cursorIndex: number) => {
        // Split at cursor position using original word timing
        // Do NOT call onUpdateLine first - that destroys word timing
        if (onSplitLine) {
            onSplitLine(lineId, cursorIndex);
        }
        setEditingId(null);
    }, [onSplitLine]);

    // Delete line
    const handleDelete = useCallback((lineId: string, e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        // Removed confirmation as requested
        if (onDeleteLine) {
            onDeleteLine(lineId);
        }
        if (editingId === lineId) {
            setEditingId(null);
        }
    }, [onDeleteLine, editingId]);

    // Merge lines
    const handleMerge = useCallback((index: number, e: MouseEvent<HTMLDivElement>) => {
        e.stopPropagation(); // Prevent line click
        onMergeLines?.(index);
    }, [onMergeLines]);

    const handleTimestampWheel = useCallback((e: globalThis.WheelEvent, kind: 'start' | 'end') => {
        e.preventDefault();
        e.stopPropagation();

        const baseStep = 0.1;
        const step = e.shiftKey ? 1 : e.altKey ? 0.01 : baseStep;
        const direction = e.deltaY < 0 ? 1 : -1;
        const delta = direction * step;

        if (kind === 'start') {
            setEditTimestamp((prev) => adjustTimestamp(prev, delta));
        } else {
            setEditEndTimestamp((prev) => adjustTimestamp(prev, delta));
        }
    }, []);

    useEffect(() => {
        if (!editRowRef.current) return;

        const inputs = editRowRef.current.querySelectorAll('.transcript-editor__timestamp-input');
        if (!inputs.length) return;

        const listener = (e: Event) => {
            const wheelEvent = e as globalThis.WheelEvent;
            const target = wheelEvent.currentTarget as HTMLElement;
            const kind = target?.dataset?.kind as 'start' | 'end' | undefined;
            if (!kind) return;
            handleTimestampWheel(wheelEvent, kind);
        };

        inputs.forEach((input) => {
            input.addEventListener('wheel', listener, { passive: false });
        });

        return () => {
            inputs.forEach((input) => {
                input.removeEventListener('wheel', listener);
            });
        };
    }, [editingId, handleTimestampWheel]);

    // Cancel editing
    const handleCancelEdit = useCallback(() => {
        setEditingId(null);
        setEditText('');
        setEditTimestamp('');
        setEditEndTimestamp('');
    }, []);

    // Handle key press in edit mode
    const handleKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>, lineId: string) => {
        if (e.key === 'Enter') {
            if (e.ctrlKey) {
                // Ctrl+Enter -> Save
                handleSaveEdit(lineId);
            } else {
                // Enter -> Split
                e.preventDefault();
                const target = e.target as HTMLInputElement;
                handleSplit(lineId, target.selectionStart || 0);
            }
        } else if (e.key === 'Escape') {
            handleCancelEdit();
        }
    }, [handleSaveEdit, handleSplit, handleCancelEdit]);

    if (!lines.length) {
        return (
            <div className="transcript-editor transcript-editor--empty">
                <p className="transcript-editor__placeholder">
                    No transcript available. Load a video and generate transcription to see the text here.
                </p>
            </div>
        );
    }

    return (
        <div className="transcript-editor">
            {/* ... header ... */}
            <div className="transcript-editor__header">
                <div className="transcript-editor__header-left">
                    <h3>Transcript</h3>
                    <span className="transcript-editor__word-count">
                        {lines.length} lines
                    </span>
                </div>
                <div className="transcript-editor__actions">
                    <button
                        className="transcript-editor__text-btn"
                        onClick={onSplitAllLinesToWords}
                        title="Put every word on its own line"
                    >
                        1 Word
                    </button>
                    <button
                        className="transcript-editor__action-btn"
                        onClick={onUndo}
                        disabled={!canUndo}
                        title="Undo (Ctrl+Z)"
                    >
                        ↩️
                    </button>
                    <button
                        className="transcript-editor__action-btn"
                        onClick={onRedo}
                        disabled={!canRedo}
                        title="Redo"
                    >
                        ↪️
                    </button>
                </div>
            </div>

            <div className="transcript-editor__content">
                {lines.map((line, index) => {
                    const active = isLineActive(line);
                    const past = isLinePast(line);
                    const isEditing = editingId === line.id;

                    return (
                        <div key={line.id} className="transcript-editor__line-container">
                            <div
                                className={`transcript-editor__line ${active ? 'transcript-editor__line--active' : ''} ${past ? 'transcript-editor__line--past' : ''}`}
                                onClick={(e) => !isEditing && handleStartEdit(line, e)}
                            >
                                {isEditing ? (
                                    <div
                                        className="transcript-editor__edit-row"
                                        ref={editRowRef}
                                        onBlurCapture={(e) => handleEditRowBlur(line.id, e)}
                                    >
                                        <input
                                            type="text"
                                            className="transcript-editor__timestamp-input"
                                            data-kind="start"
                                            value={editTimestamp}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setEditTimestamp(e.target.value)}
                                            onKeyDown={(e) => handleKeyDown(e, line.id)}
                                            placeholder="0:00.00"
                                            onClick={(e) => e.stopPropagation()}
                                        />
                                        <span className="transcript-editor__separator">-</span>
                                        <input
                                            type="text"
                                            className="transcript-editor__timestamp-input"
                                            data-kind="end"
                                            value={editEndTimestamp}
                                            onChange={(e: ChangeEvent<HTMLInputElement>) => setEditEndTimestamp(e.target.value)}
                                            onKeyDown={(e) => handleKeyDown(e, line.id)}
                                            placeholder="End"
                                            onClick={(e) => e.stopPropagation()}
                                        />
                                        <HighlightInput
                                            value={editText}
                                            onChange={setEditText}
                                            onKeyDown={(e) => handleKeyDown(e, line.id)}
                                            initialCursorPos={initialCursorPos}
                                        />
                                        <button
                                            className="transcript-editor__delete-btn"
                                            onMouseDown={(e) => handleDelete(line.id, e)}
                                            title="Delete Line"
                                        >
                                            🗑️
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <span className="transcript-editor__timestamp">
                                            {formatTimestamp(line.startTime)}
                                        </span>
                                        <span className="transcript-editor__text">
                                            {line.text}
                                        </span>
                                        <button
                                            className="transcript-editor__delete-btn transcript-editor__delete-btn--hover"
                                            onMouseDown={(e) => handleDelete(line.id, e)}
                                            title="Delete Line"
                                        >
                                            🗑️
                                        </button>
                                    </>
                                )}
                            </div>

                            {/* Merge Button (Gap) */}
                            {index < lines.length - 1 && (
                                <div
                                    className="transcript-editor__gap"
                                    onClick={(e) => handleMerge(index, e)}
                                    title="Merge with next line"
                                >
                                    <span className="transcript-editor__merge-icon">↓</span>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/**
 * Helper to get word range at cursor position
 */
const getWordRangeAtPosition = (text: string, position: number): WordRange | null => {
    // If empty text or invalid position
    if (!text || position < 0 || position > text.length) {
        return null;
    }

    // Find whitespace bounds around position
    // We look for spaces, tabs to delimit words

    let start = position;
    let end = position;

    // Expand start left until we hit a space or beginning
    while (start > 0 && /\S/.test(text[start - 1])) {
        start--;
    }

    // Expand end right until we hit a space or end
    while (end < text.length && /\S/.test(text[end])) {
        end++;
    }

    // If start === end, we are in whitespace (or empty string)
    if (start === end) {
        return null;
    }

    return { start, end };
};

/**
 * HighlightInput component props.
 */
interface HighlightInputProps {
    value: string;
    onChange: (value: string) => void;
    onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
    initialCursorPos?: number;
}

/**
 * Input component with background highlighting
 */
const HighlightInput = ({ value, onChange, onKeyDown, initialCursorPos = 0 }: HighlightInputProps): React.ReactElement => {
    const [cursorPos, setCursorPos] = useState(initialCursorPos);
    const inputRef = useRef<HTMLInputElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const hasInitialized = useRef(false);

    // Set initial cursor position when component mounts
    useEffect(() => {
        if (!hasInitialized.current && inputRef.current) {
            hasInitialized.current = true;
            const pos = Math.min(initialCursorPos, value.length);
            inputRef.current.setSelectionRange(pos, pos);
            setCursorPos(pos);
        }
    }, [initialCursorPos, value.length]);

    const handleInputSelect = (e: React.SyntheticEvent<HTMLInputElement>): void => {
        const target = e.target as HTMLInputElement;
        setCursorPos(target.selectionStart || 0);
    };

    const handleInputChange = (e: ChangeEvent<HTMLInputElement>): void => {
        onChange(e.target.value);
        setCursorPos(e.target.selectionStart || 0);
    };

    const handleScroll = (e: React.UIEvent<HTMLInputElement>): void => {
        if (backdropRef.current) {
            const target = e.target as HTMLInputElement;
            backdropRef.current.scrollTop = target.scrollTop;
            backdropRef.current.scrollLeft = target.scrollLeft;
        }
    };

    const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === 'Delete') {
            const target = e.target as HTMLInputElement;
            const range = getWordRangeAtPosition(value, target.selectionStart || 0);
            if (range) {
                e.preventDefault();
                // Remove the word
                const newValue = value.slice(0, range.start) + value.slice(range.end);

                onChange(newValue);

                // Defer cursor update to after render loop
                requestAnimationFrame(() => {
                    if (inputRef.current) {
                        inputRef.current.setSelectionRange(range.start, range.start);
                        setCursorPos(range.start);
                    }
                });
                return;
            }
        }

        onKeyDown?.(e);
    };

    // Render highlighted text for backdrop
    const renderBackdrop = (): React.ReactNode => {
        const range = getWordRangeAtPosition(value, cursorPos);

        if (!range) {
            return <span>{value}</span>;
        }

        const before = value.substring(0, range.start);
        const active = value.substring(range.start, range.end);
        const after = value.substring(range.end);

        return (
            <>
                <span>{before}</span>
                <span className="transcript-editor__word-highlight">{active}</span>
                <span>{after}</span>
            </>
        );
    };

    return (
        <div className="transcript-editor__input-wrapper">
            <div className="transcript-editor__input-backdrop" ref={backdropRef}>
                {renderBackdrop()}
            </div>
            <input
                ref={inputRef}
                type="text"
                className="transcript-editor__text-input"
                value={value}
                onChange={handleInputChange}
                onSelect={handleInputSelect}
                onKeyDown={handleInputKeyDown}
                onScroll={handleScroll}
                autoFocus
                onClick={(e) => e.stopPropagation()}
                spellCheck={false}
            />
        </div>
    );
};

export default TranscriptEditor;
