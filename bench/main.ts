/**
 * Browser ASR benchmark: Cohere Transcribe 2 Nano (ONNX) vs NVIDIA Parakeet TDT (parakeet.js).
 * Both run on the same onnxruntime-web build and thread count, on the same audio.
 * Results are exposed on window.__bench for the Playwright driver (bench/run.mjs).
 */
import * as ortNs from 'onnxruntime-web';
import { ParakeetModel } from 'parakeet.js';
import { CohereTranscribeModel } from './cohere';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ort: any = (ortNs as any).default ?? ortNs;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const w = window as any;

interface Item { id: string; set: string; lang: string; ref: string; dur: number }

const q = new URLSearchParams(location.search);
const modelName = q.get('model') ?? 'cohere-nano';
const threads = Number(q.get('threads') ?? navigator.hardwareConcurrency ?? 4);
const sets = q.get('sets')?.split(',');
const limit = Number(q.get('limit') ?? 1e9);
const includeLong = q.get('long') === '1';
const ep = q.get('ep') ?? 'wasm';

const logEl = document.getElementById('log')!;
const log = (s: string) => { logEl.textContent += s + '\n'; console.log(s); };

const PARAKEET_LANGS: Record<string, string[]> = {
    'parakeet-v2': ['en'],
    'parakeet-v3': ['en', 'es', 'de', 'fr', 'it', 'pt', 'nl', 'pl', 'el'],
};

/** Same energy-minimum chunking for every model (≤30 s), so long-form compares like with like. */
function chunk(audio: Float32Array, max = 30 * 16000, search = 5 * 16000, ew = 1600) {
    const out: Float32Array[] = [];
    let s = 0;
    while (audio.length - s > max) {
        const hi = s + max, lo = hi - search;
        let best = hi, bestE = Infinity;
        for (let p = lo; p + ew <= hi; p += ew / 4) {
            let e = 0;
            for (let i = p; i < p + ew; i++) e += audio[i] * audio[i];
            if (e < bestE) { bestE = e; best = p + (ew >> 1); }
        }
        out.push(audio.subarray(s, best));
        s = best;
    }
    out.push(audio.subarray(s));
    return out;
}

async function main() {
    ort.env.wasm.wasmPaths = location.origin + '/ort/';
    ort.env.wasm.numThreads = threads;
    log(`ORT ${ort.env.versions?.common ?? '?'} | crossOriginIsolated=${crossOriginIsolated} | threads=${threads} | ep=${ep} | model=${modelName}`);

    const manifest = await fetch('/data/manifest.json').then((r) => r.json());
    let items: Item[] = manifest.items;
    if (sets) items = items.filter((i) => sets.includes(i.set));
    const bySet = new Map<string, Item[]>();
    for (const it of items) bySet.set(it.set, [...(bySet.get(it.set) ?? []), it]);
    items = [...bySet.values()].flatMap((v) => v.slice(0, limit));
    if (includeLong) items = [...items, ...manifest.longform];
    if (PARAKEET_LANGS[modelName]) items = items.filter((i) => PARAKEET_LANGS[modelName].includes(i.lang));

    const heapBefore = (performance as any).memory?.usedJSHeapSize;
    const tLoad = performance.now();
    let run: (audio: Float32Array, lang: string) => Promise<{ text: string; detail: unknown }>;

    if (modelName.startsWith('cohere')) {
        const model = await CohereTranscribeModel.load({
            baseUrl: `/models/${modelName}`,
            executionProviders: [ep],
            onProgress: log,
        });
        run = async (audio, lang) => {
            const r = await model.transcribe(audio, { language: lang });
            return { text: r.text, detail: r.timing };
        };
    } else {
        const base = `/models/${modelName}`;
        const model = await ParakeetModel.fromUrls({
            encoderUrl: `${base}/encoder-model.int8.onnx`,
            decoderUrl: `${base}/decoder_joint-model.int8.onnx`,
            tokenizerUrl: `${base}/vocab.txt`,
            backend: ep === 'webgpu' ? 'webgpu-hybrid' : 'wasm',
            wasmPaths: location.origin + '/ort/',
            cpuThreads: threads,
        });
        run = async (audio) => {
            const r = await model.transcribe(audio, 16000, { returnTimestamps: true });
            return { text: r.utterance_text, detail: { metrics: r.metrics, words: r.words?.length } };
        };
    }
    const loadMs = performance.now() - tLoad;
    log(`loaded in ${(loadMs / 1000).toFixed(1)} s`);

    // warm-up (first run allocates arenas / JITs kernels)
    await run(new Float32Array(16000 * 3), 'en');

    const results: unknown[] = [];
    for (const it of items) {
        const buf = await fetch(`/data/${it.id}.f32`).then((r) => r.arrayBuffer());
        const audio = new Float32Array(buf);
        const t0 = performance.now();
        const texts: string[] = [];
        const details: unknown[] = [];
        for (const c of chunk(audio)) {
            const r = await run(c, it.lang);
            texts.push(r.text);
            details.push(r.detail);
        }
        const ms = performance.now() - t0;
        const hyp = texts.join(' ').replace(/\s+/g, ' ').trim();
        results.push({ ...it, hyp, ms, rtfx: (it.dur * 1000) / ms, details });
        log(`${it.id} ${(it.dur).toFixed(1)}s -> ${ms.toFixed(0)} ms (RTFx ${((it.dur * 1000) / ms).toFixed(1)}) | ${hyp.slice(0, 100)}`);
    }
    w.__bench = {
        model: modelName, ort: ort.env.versions?.common, threads, ep, loadMs, heapBefore,
        heapAfter: (performance as any).memory?.usedJSHeapSize, userAgent: navigator.userAgent, results,
    };
    log('DONE');
}

main().catch((e) => {
    log('ERROR ' + (e?.stack || e));
    w.__bench = { error: String(e?.stack || e) };
});
