import { create } from 'zustand';
import { createTranscriptionSlice } from './createTranscriptionSlice';
import { createSettingsSlice } from './createSettingsSlice';
import { createUISlice } from './createUISlice';
import { createExportSlice } from './createExportSlice';
import type { StoreState } from '../types/store';

export const useStore = create<StoreState>()((...a) => ({
    ...createTranscriptionSlice(...a),
    ...createSettingsSlice(...a),
    ...createUISlice(...a),
    ...createExportSlice(...a),
}));
