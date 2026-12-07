# ASR browser benchmark: Cohere Transcribe 2 Nano vs Parakeet TDT

A standalone page (not part of the app build) that runs speech-recognition models in the browser with
`onnxruntime-web`, on the same audio, threads and runtime, and records accuracy and speed.

| file | what it does |
| --- | --- |
| `cohere.ts` | Browser runtime for the ONNX export of `CohereLabs/cohere-transcribe-2.0-nano`: JS log-mel frontend, encoder → cross-attention cache → cached greedy decoder, BPE detokenizer. Text only: the export has no timestamp heads. |
| `main.ts` | Bench page. Loads `cohere-*` models with `cohere.ts` and `parakeet-*` models with `parakeet.js` (the app's own library), and runs every clip in `data/manifest.json`. |
| `run.mjs` | Playwright driver: opens the page per model in headless Chromium and saves `window.__bench` to JSON. |
| `score.py` | Corpus WER per set (Whisper English / basic normalizers, like the Open ASR Leaderboard) plus RTFx. |
| `vite.config.ts` | Dev server with COOP/COEP (for WASM threads). It serves the ORT wasm files at `/ort/`, and `BENCH_ASSETS` as the public dir. |

## Assets layout (`$BENCH_ASSETS`, not committed)

```
models/cohere-nano/          melser/cohere-transcribe-2.0-nano-onnx (encoder/, cache_init/, decoder/, frontend.f32, tokenizer.json, manifest.json)
models/cohere-nano-decint8/  same encoder + int8 re-quantized decoder (see below)
models/cohere-nano-decfp32/  same encoder + fp32 de-quantized decoder
models/parakeet-v2/          istupakov/parakeet-tdt-0.6b-v2-onnx (encoder-model.int8.onnx, decoder_joint-model.int8.onnx, vocab.txt)
models/parakeet-v3/          istupakov/parakeet-tdt-0.6b-v3-onnx (same files)
data/manifest.json           {items:[{id,set,lang,ref,dur}], longform:[...]}
data/<id>.f32                16 kHz mono float32 little-endian PCM
```

## Running

```bash
BENCH_ASSETS=/path/to/assets npx vite --config bench/vite.config.ts          # app's pinned ORT
ORT_DIR=/path/to/node_modules/onnxruntime-web BENCH_ASSETS=... npx vite --config bench/vite.config.ts --port 5200   # another ORT
BENCH_URL=http://localhost:5199/ node bench/run.mjs results "threads=4&long=1" cohere-nano parakeet-v3
python bench/score.py results            # needs: jiwer whisper-normalizer
```

Page query params: `model`, `threads`, `sets` (comma list), `limit` (clips per set), `long=1` (add the long-form clip), `ep=wasm|webgpu`.

All models get the same ≤30 s chunks, split at energy minima. Each model gets one 3 s warm-up run before timing.

## Tools

- `tools/make_dataset.py`: builds the eval set from these Hugging Face parquet shards (seeded sample):
  `google/fleurs` test (`en_us`, `es_419`, `de_de`, `fr_fr`), and from `hf-audio/open-asr-leaderboard`
  `librispeech/test.other`, `earnings22/test` (shard 0) and `ami_cleaned/test` (shard 0).
- `tools/requant_decoder.py`: rewrites the export's 4-bit `MatMulNBits` decoder as fp32 `MatMul`, then
  makes an int8 dynamic-quant copy. onnxruntime-web's WASM `MatMulNBits` is about 10× slower than native at batch 1,
  and the decoder runs once per token, so this is the biggest speed-up available for Cohere in the browser.
