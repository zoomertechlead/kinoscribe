// Vite config for the ASR benchmark page. Run from the repo root:
//   BENCH_ASSETS=/path/to/assets npx vite --config bench/vite.config.ts
// BENCH_ASSETS must contain models/<name>/... and data/manifest.json (see bench/README.md).
import { defineConfig } from 'vite';
import path from 'path';
import fs from 'fs';

const repo = path.resolve(__dirname, '..');
// ORT_DIR lets you benchmark another onnxruntime-web install (defaults to the app's pinned one)
const ortDir = process.env.ORT_DIR || path.join(repo, 'node_modules/onnxruntime-web');
const ortDist = path.join(ortDir, 'dist');

export default defineConfig({
    root: __dirname,
    publicDir: process.env.BENCH_ASSETS || path.join(__dirname, 'assets'),
    resolve: {
        alias: { 'onnxruntime-web': ortDir },
    },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    server: {
        port: 5199,
        headers: {
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
        },
        fs: { allow: [repo, ortDir] },
    },
    plugins: [
        {
            // serve the ORT wasm binaries of the installed onnxruntime-web at /ort/
            name: 'serve-ort-wasm',
            configureServer(server) {
                server.middlewares.use('/ort', (req, res, next) => {
                    const f = path.join(ortDist, path.basename((req.url || '').split('?')[0]));
                    if (!fs.existsSync(f)) return next();
                    res.setHeader('Content-Type', f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
                    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
                    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
                    fs.createReadStream(f).pipe(res);
                });
            },
        },
    ],
});
