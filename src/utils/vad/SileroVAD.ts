// @ts-expect-error - onnxruntime-web types reference issue in this version
import * as ort from 'onnxruntime-web';

// NOTE: ORT wasm paths are NOT configured here to avoid conflicts with Parakeet's
// initialization. The main model loader (backend.js) handles wasm path configuration.
// SileroVAD will inherit those settings.

const SILERO_VAD_MODEL_URL = '/models/silero_vad_v6.onnx';
export const FRAME_SIZE = 512; // Silero uses 512 samples per frame (16kHz)
const CONTEXT_SIZE = 64; // Silero V6 requires 64 samples context

export class SileroVAD {
    private sampleRate: number;
    private modelUrl: string;
    private session: ort.InferenceSession | null;
    private stateTensor: ort.Tensor | null;
    private context: Float32Array | null;
    private srTensor: ort.Tensor | null;

    constructor(sampleRate: number, modelUrl: string = SILERO_VAD_MODEL_URL) {
        this.sampleRate = sampleRate;
        this.modelUrl = modelUrl;
        this.session = null;
        this.stateTensor = null;
        this.context = null;
        this.srTensor = null;
    }

    async init(): Promise<void> {
        console.log(`Initializing Silero VAD V6 (Sample Rate: ${this.sampleRate})...`);
        this.session = await ort.InferenceSession.create(this.modelUrl, {
            executionProviders: ['wasm'],
        });

        // Initialize state: [2, 1, 128] float32
        this.stateTensor = new ort.Tensor('float32', new Float32Array(2 * 1 * 128), [2, 1, 128]);

        // Initialize SR tensor: [1] int64
        this.srTensor = new ort.Tensor('int64', new BigInt64Array([BigInt(this.sampleRate)]), [1]);

        // Initialize Context: [64] float32
        this.context = new Float32Array(CONTEXT_SIZE); // Init with zeros
    }

    async process(audio: Float32Array, onProgress?: (progress: number) => void): Promise<Float32Array> {
        if (!this.session) {
            throw new Error("SileroVAD not initialized. Call init() first.");
        }

        const framesCount = Math.ceil(audio.length / FRAME_SIZE);
        const probs = new Float32Array(framesCount);

        console.log(`Processing ${framesCount} frames...`);

        for (let i = 0; i < framesCount; i++) {
            const offset = i * FRAME_SIZE;
            const end = Math.min(offset + FRAME_SIZE, audio.length);

            // Prepare frame data (padded if needed)
            const frameData = new Float32Array(FRAME_SIZE);
            frameData.set(audio.slice(offset, end));

            // Run inference on the single frame
            const prob = await this.runInference(frameData);
            probs[i] = prob;

            // Update context for next iteration: last 64 samples of current frame
            if (this.context) {
                this.context = frameData.slice(FRAME_SIZE - CONTEXT_SIZE);
            }

            // Yield to UI thread every ~100 frames and report progress
            if (i % 100 === 0) {
                await new Promise(r => setTimeout(r, 0));
                if (onProgress) {
                    onProgress(Math.floor((i / framesCount) * 100));
                }
            }
        }

        return probs;
    }

    private async runInference(frameData: Float32Array): Promise<number> {
        if (!this.session || !this.context || !this.stateTensor || !this.srTensor) {
            return 0;
        }

        // Construct input: Context + Frame
        const inputData = new Float32Array(CONTEXT_SIZE + FRAME_SIZE);
        inputData.set(this.context, 0);
        inputData.set(frameData, CONTEXT_SIZE);

        const inputTensor = new ort.Tensor('float32', inputData, [1, CONTEXT_SIZE + FRAME_SIZE]);

        const maxRetries = 3;
        let lastError: unknown;

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // Feeds: input, state, sr
                const feeds: Record<string, ort.Tensor> = {
                    input: inputTensor,
                    state: this.stateTensor,
                    sr: this.srTensor
                };

                const results = await this.session.run(feeds);

                // Outputs: output (prob), stateN
                const output = results.output; // [1, 1] usually

                // Update state for next frame
                this.stateTensor = results.stateN || results.state;

                const data = output.data as Float32Array;
                return data[0];

            } catch (err) {
                lastError = err;
                if (err instanceof Error && err.message.includes("missing")) throw err;
                await new Promise(r => setTimeout(r, 10));
            }
        }

        if (lastError) {
            console.error("VAD Frame Error", lastError);
        }
        // Return 0 probability on failure
        return 0;
    }

    dispose(): void {
        if (this.session) {
            try {
                // Check if release method exists (it should on InferenceSession)
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                if (typeof (this.session as any).release === 'function') {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    (this.session as any).release();
                }
            } catch (e) {
                console.warn("Failed to release VAD session", e);
            }
        }
        this.session = null;
        this.stateTensor = null;
        this.context = null;
    }
}
