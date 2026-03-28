/**
 * Combined store state type that includes all slices.
 */

import type { TranscriptionState } from './transcription';
import type { SettingsState } from './settings';
import type { UIState } from './ui';
import type { ExportState } from './export';

/**
 * Complete store state combining all slices.
 */
export type StoreState = TranscriptionState & SettingsState & UIState & ExportState;
