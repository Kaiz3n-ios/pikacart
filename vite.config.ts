import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'resolve-social-meta-urls',
        transformIndexHtml(html: string): string {
          const rawUrl = (
            process.env.URL ||
            process.env.DEPLOY_PRIME_URL ||
            process.env.APP_URL ||
            ''
          ).trim();
          const isValidOrigin =
            /^https?:\/\//i.test(rawUrl) && !rawUrl.includes('MY_APP_URL');
          if (!isValidOrigin) {
            return html;
          }
          const origin = rawUrl.replace(/\/+$/, '');
          const absoluteImg = `${origin}/dishes/kenyan-tomato-chicken-stew.jpg`;
          const injectedHeadTags = `    <link rel="canonical" href="${origin}/" />\n    <meta property="og:url" content="${origin}/" />\n`;
          return html
            .replaceAll('/dishes/kenyan-tomato-chicken-stew.jpg', absoluteImg)
            .replace(
              '    <!-- Open Graph (WhatsApp, Facebook, LinkedIn, Telegram) -->\n',
              `    <!-- Open Graph (WhatsApp, Facebook, LinkedIn, Telegram) -->\n${injectedHeadTags}`
            );
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
      minify: 'esbuild' as const,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
