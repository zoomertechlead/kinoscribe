# Results: Cohere Transcribe 2 Nano vs Parakeet TDT in the browser (2026-12-07)

Setup: headless Chromium, onnxruntime-web 1.31.1 WASM (SIMD, 4 threads), 4-vCPU cloud VM, no GPU.
Each model gets one clip at a time, the same ≤30 s chunks and one warm-up run. WER is corpus-level after the Whisper
normalizers. RTFx = seconds of audio / seconds of processing (higher is faster).
Eval set: 190 clips (33.4 min): 30 each from LibriSpeech test-other, Earnings-22 and AMI, and 25 each from FLEURS
en/es/de/fr. Plus one 5.3 min long-form clip (20 consecutive Earnings-22 segments of one call).

Models:
- `cohere-nano`: `melser/cohere-transcribe-2.0-nano-onnx` as published (4-bit `MatMulNBits` everywhere), 482 MB
- `cohere-nano-decfp32`: same encoder, decoder de-quantized to fp32 (same tokens as 4-bit), ~665 MB
- `cohere-nano-decint8`: same encoder, decoder re-quantized to int8 dynamic, ~496 MB
- `parakeet-v2` / `parakeet-v3`: `istupakov/parakeet-tdt-0.6b-v{2,3}-onnx` int8 encoder + decoder via parakeet.js (what the app ships), ~661 / ~670 MB

| | cohere-nano (4-bit) | cohere-nano decfp32 | cohere-nano decint8 | parakeet-v2 | parakeet-v3 |
|---|---:|---:|---:|---:|---:|
| **English short-form, pooled WER %** | 7.19 | 7.19 | **7.11** | 8.84 | 9.94 |
| **es/de/fr pooled WER %** | **5.06** | **5.06** | **5.06** | – | 8.91 |
| ami WER % | 6.79 | 6.79 | 6.79 | 7.55 | 11.32 |
| earnings22 WER % | 6.41 | 6.41 | 6.41 | 10.65 | 8.86 |
| librispeech-other WER % | 6.21 | 6.21 | 5.97 | 5.97 | 8.11 |
| fleurs-en WER % | 10.30 | 10.30 | 10.09 | 8.80 | 12.45 |
| fleurs-es WER % | 4.48 | 4.48 | 4.48 | – | 4.62 |
| fleurs-de WER % | 5.43 | 5.43 | 5.10 | – | 8.39 |
| fleurs-fr WER % | 5.33 | 5.33 | 5.62 | – | 13.91 |
| long-form (5.3 min) WER % | 12.50 | 12.50 | 12.32 | 12.86 | 13.59 |
| **short-form RTFx (all clips)** | 2.3 | 4.2 | 4.3 | **7.0** | 6.9 |
| long-form RTFx | 3.1 | 4.8 | 4.8 | **7.1** | 6.1 |
| session load (from local server) | 4.1 s | 5.3 s | 4.0 s | 5.0 s | 5.4 s |
| word timestamps | no (heads not exported) | no | no | yes | yes |

Time split over the 190 short clips (int8/fp32 Cohere vs Parakeet v3): encoder 309/306 s vs 269 s, decoder 130/155 s vs 17 s.
Cohere emits ~3.8 tokens per second of audio. A decoder step takes 14–17 ms in WASM (int8/fp32), ~60 ms with the
published 4-bit weights, and ~5 ms in native onnxruntime on the same CPU.

Notes:
- With the app's pinned onnxruntime-web (1.22.0-dev), Parakeet ran ~5× real time on the smoke clips, against ~7× on 1.31.1.
  Cohere's 4-bit decoder was equally slow on both versions.
- FLEURS-en's lower Parakeet v2 WER is a few clips (e.g. "pay"/"paid", "kilometers" vs reference "km") on a
  ~450-word set. Treat per-set differences under ~1.5 points as noise at this sample size.
- No GPU was available, so WebGPU is untested.
