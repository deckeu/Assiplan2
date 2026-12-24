import { defineConfig } from 'vite';
import { existsSync } from 'node:fs';
// Optional private clip: public/clip/cutout.webm (transparent) and full.webm. Without them the buggy is used.
const bundledClip = existsSync('public/clip/cutout.webm') && existsSync('public/clip/full.webm');
export default defineConfig({ base: './', build: { target: 'es2022' }, worker: { format: 'es' }, define: { __BUNDLED_CLIP__: bundledClip } });
