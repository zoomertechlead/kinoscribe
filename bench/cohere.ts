/**
 * Minimal browser runtime for the community ONNX export of
 * CohereLabs/cohere-transcribe-2.0-nano (e.g. melser/cohere-transcribe-2.0-nano-onnx).
 *
 * Pipeline (see the export's FORMAT.md):
 *   16 kHz mono PCM -> log-mel (128 bins, JS) -> encoder.onnx -> cache_init.onnx
 *   -> cached greedy decoder.onnx -> BPE detokenize.
 *
 * The export omits the timestamp/alignment heads, so this returns text only.
 */
import * as ortNs from 'onnxruntime-web';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ort = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tensor = any;

export interface CohereManifest {
    sample_rate: number;
    feature_bins: number;
    fft_size: number;
    window_size: number;
    hop_size: number;
    dither: number;
    preemphasis: number;
    max_chunk_samples: number;
    boundary_search_samples: number;
    energy_window_samples: number;
    eos_token_id: number;
    max_length: number;
    prompts: Record<string, { verbatim: number[]; clean: number[] }>;
}

export interface CohereLoadOptions {
    baseUrl: string; // directory containing encoder/, decoder/, cache_init/, frontend.f32, ...
    executionProviders?: string[];
    numThreads?: number;
    onProgress?: (msg: string) => void;
}

export interface CohereTiming {
    featuresMs: number;
    encoderMs: number;
    cacheInitMs: number;
    decoderMs: number;
    tokens: number;
}

// ---------------------------------------------------------------- frontend

/** Seeded RNG so runs are reproducible (the reference uses MT19937; dither is 1e-5 so this only matters bit-wise). */
function mulberry32(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

class FFT {
    private n: number;
    private rev: Uint32Array;
    private cos: Float64Array;
    private sin: Float64Array;
    constructor(n: number) {
        this.n = n;
        const bits = Math.log2(n);
        this.rev = new Uint32Array(n);
        for (let i = 0; i < n; i++) {
            let r = 0;
            for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
            this.rev[i] = r;
        }
        this.cos = new Float64Array(n / 2);
        this.sin = new Float64Array(n / 2);
        for (let i = 0; i < n / 2; i++) {
            this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
            this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
        }
    }
    /** In-place complex FFT. */
    run(re: Float64Array, im: Float64Array) {
        const n = this.n;
        for (let i = 0; i < n; i++) {
            const j = this.rev[i];
            if (j > i) {
                let t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (let size = 2; size <= n; size <<= 1) {
            const half = size >> 1;
            const step = n / size;
            for (let start = 0; start < n; start += size) {
                for (let k = 0; k < half; k++) {
                    const wr = this.cos[k * step], wi = this.sin[k * step];
                    const a = start + k, b = a + half;
                    const xr = re[b] * wr - im[b] * wi;
                    const xi = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                }
            }
        }
    }
}

export class CohereFrontend {
    private window: Float32Array;
    private mel: Float32Array; // [bins, nFreq] row-major
    private fft: FFT;
    constructor(private m: CohereManifest, frontendF32: ArrayBuffer) {
        const f = new Float32Array(frontendF32);
        const nFreq = m.fft_size / 2 + 1;
        if (f.length !== m.window_size + m.feature_bins * nFreq) {
            throw new Error(`frontend.f32 has ${f.length} floats, expected ${m.window_size + m.feature_bins * nFreq}`);
        }
        this.window = f.subarray(0, m.window_size);
        this.mel = f.subarray(m.window_size);
        this.fft = new FFT(m.fft_size);
    }

    /** Returns features [1, frames, bins] and a bool mask [1, frames]. */
    compute(audio: Float32Array): { features: Float32Array; mask: Uint8Array; frames: number } {
        const { hop_size: hop, window_size: win, fft_size: nfft, feature_bins: bins } = this.m;
        const N = audio.length;
        const nFreq = nfft / 2 + 1;

        // dither + pre-emphasis
        const rnd = mulberry32(N);
        const x = new Float32Array(N);
        let prevRaw = 0;
        for (let i = 0; i < N; i += 2) {
            // Box-Muller, two normals per pair of uniforms
            const u1 = Math.max(rnd(), 1e-12), u2 = rnd();
            const r = Math.sqrt(-2 * Math.log(u1));
            const g0 = r * Math.cos(2 * Math.PI * u2), g1 = r * Math.sin(2 * Math.PI * u2);
            const s0 = audio[i] + this.m.dither * g0;
            x[i] = i === 0 ? s0 : s0 - this.m.preemphasis * prevRaw;
            prevRaw = s0;
            if (i + 1 < N) {
                const s1 = audio[i + 1] + this.m.dither * g1;
                x[i + 1] = s1 - this.m.preemphasis * prevRaw;
                prevRaw = s1;
            }
        }

        const valid = Math.floor(N / hop);
        const frames = valid + 1;
        const feats = new Float32Array(frames * bins);
        const re = new Float64Array(nfft), im = new Float64Array(nfft);
        const power = new Float64Array(nFreq);
        const padL = (nfft - win) >> 1;
        const LOG_EPS = 2 ** -24;

        for (let t = 0; t < valid; t++) {
            re.fill(0); im.fill(0);
            const center = t * hop;
            for (let k = 0; k < win; k++) {
                const idx = center - (win >> 1) + k;
                if (idx >= 0 && idx < N) re[padL + k] = x[idx] * this.window[k];
            }
            this.fft.run(re, im);
            for (let f = 0; f < nFreq; f++) power[f] = re[f] * re[f] + im[f] * im[f];
            const row = t * bins;
            for (let b = 0; b < bins; b++) {
                let e = 0;
                const mrow = b * nFreq;
                for (let f = 0; f < nFreq; f++) e += this.mel[mrow + f] * power[f];
                feats[row + b] = Math.log(e + LOG_EPS);
            }
        }

        // per-bin normalization over valid frames (sample std)
        for (let b = 0; b < bins; b++) {
            let mean = 0;
            for (let t = 0; t < valid; t++) mean += feats[t * bins + b];
            mean /= Math.max(valid, 1);
            let v = 0;
            for (let t = 0; t < valid; t++) {
                const d = feats[t * bins + b] - mean;
                v += d * d;
            }
            const std = Math.sqrt(v / Math.max(valid - 1, 1));
            for (let t = 0; t < valid; t++) feats[t * bins + b] = (feats[t * bins + b] - mean) / (std + 1e-5);
        }
        // last (padding) frame stays zero
        const mask = new Uint8Array(frames);
        mask.fill(1, 0, valid);
        return { features: feats, mask, frames };
    }
}

// ---------------------------------------------------------------- tokenizer

export class CohereTokenizer {
    private pieces: string[] = [];
    private special = new Set<number>();
    private byteVal: Int16Array;
    constructor(tokenizerJson: { model: { vocab: Record<string, number> }; added_tokens: { id: number; special: boolean }[] }) {
        for (const [p, id] of Object.entries(tokenizerJson.model.vocab)) this.pieces[id] = p;
        for (const t of tokenizerJson.added_tokens) if (t.special) this.special.add(t.id);
        this.byteVal = new Int16Array(this.pieces.length).fill(-1);
        this.pieces.forEach((p, i) => {
            const m = /^<0x([0-9A-Fa-f]{2})>$/.exec(p);
            if (m) this.byteVal[i] = parseInt(m[1], 16);
        });
    }
    decode(ids: number[]): string {
        const bytes: number[] = [];
        const enc = new TextEncoder();
        for (const id of ids) {
            if (this.special.has(id)) continue;
            const bv = this.byteVal[id];
            if (bv >= 0) bytes.push(bv);
            else for (const b of enc.encode((this.pieces[id] ?? '').replace(/▁/g, ' '))) bytes.push(b);
        }
        return new TextDecoder().decode(new Uint8Array(bytes)).replace(/^ /, '').trim();
    }
}

// ---------------------------------------------------------------- model

export class CohereTranscribeModel {
    private constructor(
        private ort: Ort,
        public manifest: CohereManifest,
        private frontend: CohereFrontend,
        private tokenizer: CohereTokenizer,
        private encoder: Ort,
        private cacheInit: Ort,
        private decoder: Ort,
    ) {}

    static async load(opts: CohereLoadOptions): Promise<CohereTranscribeModel> {
        const ort: Ort = (ortNs as Ort).default ?? ortNs;
        const base = opts.baseUrl.replace(/\/$/, '');
        const log = opts.onProgress ?? (() => {});
        const fetchBuf = async (p: string) => {
            const r = await fetch(`${base}/${p}`);
            if (!r.ok) throw new Error(`fetch ${p}: ${r.status}`);
            return r.arrayBuffer();
        };
        const [manifest, tokJson, frontendBuf] = await Promise.all([
            fetch(`${base}/manifest.json`).then((r) => r.json()),
            fetch(`${base}/tokenizer.json`).then((r) => r.json()),
            fetchBuf('frontend.f32'),
        ]);
        const sessionOpts = {
            executionProviders: opts.executionProviders ?? ['wasm'],
            graphOptimizationLevel: 'all',
        };
        const mk = async (name: string) => {
            log(`loading ${name}`);
            const [graph, data] = await Promise.all([fetchBuf(`${name}/model.onnx`), fetchBuf(`${name}/model.onnx.data`)]);
            return ort.InferenceSession.create(new Uint8Array(graph), {
                ...sessionOpts,
                externalData: [{ path: 'model.onnx.data', data: new Uint8Array(data) }],
            });
        };
        // sequential: keeps peak memory lower
        const encoder = await mk('encoder');
        const cacheInit = await mk('cache_init');
        const decoder = await mk('decoder');
        return new CohereTranscribeModel(
            ort, manifest, new CohereFrontend(manifest, frontendBuf), new CohereTokenizer(tokJson), encoder, cacheInit, decoder,
        );
    }

    /** Split long audio at low-energy points so each chunk is <= max_chunk_samples (manifest's scheme). */
    chunk(audio: Float32Array): { start: number; audio: Float32Array }[] {
        const { max_chunk_samples: max, boundary_search_samples: search, energy_window_samples: ew } = this.manifest;
        const out: { start: number; audio: Float32Array }[] = [];
        let s = 0;
        while (audio.length - s > max) {
            const hi = s + max, lo = Math.max(s + 1, hi - search);
            let best = hi, bestE = Infinity;
            for (let p = lo; p + ew <= hi; p += ew / 4) {
                let e = 0;
                for (let i = p; i < p + ew; i++) e += audio[i] * audio[i];
                if (e < bestE) { bestE = e; best = p + (ew >> 1); }
            }
            out.push({ start: s, audio: audio.subarray(s, best) });
            s = best;
        }
        out.push({ start: s, audio: audio.subarray(s) });
        return out;
    }

    async transcribe(
        audio: Float32Array,
        { language = 'en', mode = 'verbatim' as 'verbatim' | 'clean' } = {},
    ): Promise<{ text: string; timing: CohereTiming }> {
        const timing: CohereTiming = { featuresMs: 0, encoderMs: 0, cacheInitMs: 0, decoderMs: 0, tokens: 0 };
        const texts: string[] = [];
        for (const c of this.chunk(audio)) {
            const r = await this.transcribeChunk(c.audio, language, mode, timing);
            if (r) texts.push(r);
        }
        return { text: texts.join(' '), timing };
    }

    private async transcribeChunk(audio: Float32Array, language: string, mode: 'verbatim' | 'clean', timing: CohereTiming) {
        const ort = this.ort;
        const m = this.manifest;
        let t0 = performance.now();
        const { features, mask, frames } = this.frontend.compute(audio);
        timing.featuresMs += performance.now() - t0;

        t0 = performance.now();
        const enc = await this.encoder.run({
            input_features: new ort.Tensor('float32', features, [1, frames, m.feature_bins]),
            'input.attention_mask': new ort.Tensor('bool', mask, [1, frames]),
        });
        timing.encoderMs += performance.now() - t0;
        const encMask: Tensor = enc['output.attention_mask'];

        t0 = performance.now();
        const cross = await this.cacheInit.run({
            'encoder_outputs.last_hidden_state': enc['last_hidden_state'],
            'encoder_outputs.attention_mask': encMask,
        });
        timing.cacheInitMs += performance.now() - t0;
        enc['last_hidden_state'].dispose?.();

        // feeds: cross caches are constant, self caches grow
        const feeds: Record<string, Tensor> = { 'encoder_outputs.attention_mask': encMask };
        for (const [k, v] of Object.entries(cross)) feeds['input.' + k] = v;
        for (const name of this.decoder.inputNames as string[]) {
            if (name.includes('self_attention_cache')) {
                // [1, kv_heads, 0, head_dim]; dims from the graph metadata when present, else the known 4x128
                feeds[name] = new ort.Tensor('float32', new Float32Array(0), [1, 4, 0, 128]);
            }
        }

        const prompt = (m.prompts[language] ?? m.prompts['auto'])[mode];
        const generated: number[] = [];
        let next = prompt[0];
        let step = 0;
        t0 = performance.now();
        while (step < m.max_length) {
            feeds['decoder_input_ids'] = new ort.Tensor('int64', BigInt64Array.from([BigInt(next)]), [1, 1]);
            const out = await this.decoder.run(feeds);
            for (const [k, v] of Object.entries(out)) {
                if (k.startsWith('output.cache.')) {
                    const inName = 'input.' + k.slice('output.'.length);
                    if (step > 0) feeds[inName].dispose?.();
                    feeds[inName] = v;
                }
            }
            step++;
            if (step < prompt.length) {
                next = prompt[step];
                (out['logits'] as Tensor).dispose?.();
                continue;
            }
            const logits = (out['logits'] as Tensor).data as Float32Array;
            let best = 0, bv = -Infinity;
            for (let i = 0; i < logits.length; i++) if (logits[i] > bv) { bv = logits[i]; best = i; }
            (out['logits'] as Tensor).dispose?.();
            if (best === m.eos_token_id) break;
            generated.push(best);
            next = best;
        }
        timing.decoderMs += performance.now() - t0;
        timing.tokens += generated.length;
        return this.tokenizer.decode(generated);
    }
}
