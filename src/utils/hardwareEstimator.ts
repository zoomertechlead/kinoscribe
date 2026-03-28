/**
 * Utility to estimate model loading time based on WebGPU adapter info.
 */

import type { LoadTimeEstimate } from '../types/transcription';

// WebGPU type declarations (not in standard TypeScript lib)
declare global {
    interface Navigator {
        gpu?: GPU;
    }
    interface GPU {
        requestAdapter(): Promise<GPUAdapter | null>;
    }
    interface GPUAdapter {
        info?: GPUAdapterInfo;
        requestAdapterInfo?: () => Promise<GPUAdapterInfo>;
    }
    interface GPUAdapterInfo {
        vendor?: string;
        architecture?: string;
        description?: string;
        device?: string;
    }
}

/**
 * GPU performance tier.
 */
type GPUTier = 'fast' | 'medium' | 'slow';

/**
 * Estimate entry with duration and description.
 */
interface EstimateEntry {
    duration: number;
    description: string;
}

/**
 * GPU vendor identifier.
 */
type GPUVendor = 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown';

// Heuristic data for different GPU tiers (rough estimates for 0.6B model)
const ESTIMATES: Record<GPUTier, EstimateEntry> = {
    fast: { duration: 10, description: 'High-end GPU' },    // RTX 3080/4090, M1/M2/M3 Max/Ultra
    medium: { duration: 20, description: 'Mid-range GPU' }, // RTX 2060, M1/M2/M3 Pro
    slow: { duration: 45, description: 'Integrated/Older GPU' } // Intel Iris, Older AMD, M1/M2/M3 Base
};

/**
 * Normalizes vendor strings
 */
const getVendor = (vendor: string): GPUVendor => {
    if (!vendor) return 'unknown';
    const v = vendor.toLowerCase();
    if (v.includes('nvidia')) return 'nvidia';
    if (v.includes('amd') || v.includes('ati')) return 'amd';
    if (v.includes('intel')) return 'intel';
    if (v.includes('apple')) return 'apple';
    return 'unknown';
};

/**
 * Estimates load time based on WebGPU adapter info.
 * @returns Promise with duration, tier, and deviceName
 */
export async function estimateLoadTime(): Promise<LoadTimeEstimate> {
    try {
        if (!navigator.gpu) {
            return { ...ESTIMATES.slow, deviceName: 'WebGPU Unsupported' };
        }

        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) {
            return { ...ESTIMATES.slow, deviceName: 'No GPU Adapter' };
        }

        // Try to get info from adapter.info (new standard) or requestAdapterInfo (deprecated)
        interface AdapterInfo {
            vendor?: string;
            architecture?: string;
            description?: string;
            device?: string;
        }

        let info: AdapterInfo = {};
        if (adapter.info) {
            info = adapter.info as AdapterInfo;
        } else if ('requestAdapterInfo' in adapter) {
            try {
                info = await (adapter as unknown as { requestAdapterInfo: () => Promise<AdapterInfo> }).requestAdapterInfo();
            } catch (e) {
                console.warn('Failed to call requestAdapterInfo', e);
            }
        }

        const vendor = getVendor(info.vendor || '');
        const description = (info.description || '').toLowerCase(); // Note: browser might mask this

        // Construct a display name
        let deviceName = info.device || description || 'Generic GPU';
        if (vendor !== 'unknown' && !deviceName.toLowerCase().includes(vendor)) {
            deviceName = `${vendor.charAt(0).toUpperCase() + vendor.slice(1)} ${deviceName}`;
        }

        // Check for system RAM (rough heuristic)
        // navigator.deviceMemory returns approximate RAM in GB (capped at 8)
        let ramPenalty = 0;
        let ramInfo = '';

        if ('deviceMemory' in navigator) {
            const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
            if (deviceMemory && deviceMemory <= 8) {
                ramPenalty = 20; // significant penalty for 8GB or less
                ramInfo = ' (Low RAM)';
            }
        }

        const applyPenalty = (estimate: EstimateEntry): LoadTimeEstimate => ({
            duration: estimate.duration + ramPenalty,
            tier: estimate.description,
            deviceName: deviceName + ramInfo
        });

        // Apple Silicon
        if (vendor === 'apple') {
            if (deviceName.includes('max') || deviceName.includes('ultra')) {
                return applyPenalty(ESTIMATES.fast);
            }
            if (deviceName.includes('pro')) {
                return applyPenalty(ESTIMATES.medium);
            }
            return applyPenalty(ESTIMATES.medium); // Base models are decent
        }

        // NVIDIA
        if (vendor === 'nvidia') {
            // Very rough check for high-end cards if description is available
            if (description.includes('4090') || description.includes('4080') ||
                description.includes('3090') || description.includes('3080') ||
                description.includes('4070') || description.includes('3070')) {
                return applyPenalty(ESTIMATES.fast);
            }
            if (description.includes('titan') || description.includes('2080') || description.includes('2070')) {
                return applyPenalty(ESTIMATES.fast);
            }
            // Assume most dedicated NVIDIA GPUs are at least medium
            return applyPenalty(ESTIMATES.medium);
        }

        // AMD
        if (vendor === 'amd') {
            return applyPenalty(ESTIMATES.medium);
        }

        // Intel (Integrated usually)
        if (vendor === 'intel') {
            return applyPenalty(ESTIMATES.slow);
        }

        // Default to slow to be safe
        return applyPenalty(ESTIMATES.slow);

    } catch (err) {
        console.error('Failed to estimate load time:', err);
        return { ...ESTIMATES.slow, deviceName: 'Unknown Device' };
    }
}
