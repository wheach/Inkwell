import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const host = process.env.TAURI_DEV_HOST;

/**
 * Strips legacy .woff and .ttf fallbacks from KaTeX CSS, keeping only modern .woff2.
 * All Tauri v2 WebViews (WebView2, WKWebView, WebKitGTK) natively support woff2,
 * saving ~1.1 MB of dead bundled font assets.
 */
function stripLegacyKatexFonts(): Plugin {
  return {
    name: 'inkwell-strip-legacy-katex-fonts',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('katex') && id.endsWith('.css')) {
        const cleaned = code.replace(
          /,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g,
          '',
        );
        return { code: cleaned, map: null };
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [stripLegacyKatexFonts(), react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
    rollupOptions: {
      output: {
        manualChunks: {
          prosemirror: [
            'prosemirror-model',
            'prosemirror-state',
            'prosemirror-view',
            'prosemirror-commands',
            'prosemirror-history',
            'prosemirror-keymap',
            'prosemirror-inputrules',
            'prosemirror-schema-list',
            'prosemirror-tables',
            'prosemirror-dropcursor',
            'prosemirror-gapcursor',
          ],
          katex: ['katex'],
          markdown: ['markdown-it'],
          highlight: ['highlight.js/lib/core'],
        },
      },
    },
  },
});
