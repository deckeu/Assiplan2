import { defineConfig } from 'vite';
import { existsSync, cpSync } from 'node:fs';
// Optional built-in clip: public/clip/cutout.webm (transparent), full.webm and upload.webm. Without them the buggy is used.
const bundledClip = existsSync('public/clip/cutout.webm') && existsSync('public/clip/full.webm') && existsSync('public/clip/upload.webm');
const SITE = 'https://deckeu.github.io/Assiplan2/';
const about = 'Free internet speed test. The faster your connection, the faster half a Golf drives.';
// `vite build --mode web` makes the website: search and sharing details, plus the files in web/.
const website = {
  name: 'website',
  transformIndexHtml: html => ({
    html: html.replace(/<title>.*<\/title>/, '<title>Assiplan2: internet speed test</title>'),
    tags: [
      { tag: 'meta', attrs: { name: 'description', content: about } },
      { tag: 'link', attrs: { rel: 'canonical', href: SITE } },
      { tag: 'meta', attrs: { property: 'og:title', content: 'Assiplan2: internet speed test' } },
      { tag: 'meta', attrs: { property: 'og:description', content: about } },
      { tag: 'meta', attrs: { property: 'og:url', content: SITE } },
      { tag: 'meta', attrs: { property: 'og:image', content: `${SITE}icon.png` } }
    ]
  }),
  closeBundle: () => cpSync('web', 'dist-web', { recursive: true })
};
export default defineConfig(({ mode }) => ({
  base: './',
  build: { target: 'es2022', outDir: mode === 'web' ? 'dist-web' : 'dist' },
  worker: { format: 'es' },
  define: { __BUNDLED_CLIP__: bundledClip, __WEBSITE__: mode === 'web' },
  plugins: mode === 'web' ? [website] : []
}));
