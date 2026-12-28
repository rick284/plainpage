import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = import.meta.dirname;

/** The parts of PDF.js that it fetches for itself, under names any server knows the type of. */
const PDF_PARTS: readonly (readonly [from: string, to: string])[] = [
  ['legacy/build/pdf.worker.min.mjs', 'worker.js'], ['legacy/build/pdf.renderer.min.mjs', 'renderer.js'], ['standard_fonts', 'fonts'], ['cmaps', 'cmaps'],
  ...['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js'].map((f) => [`wasm/${f}`, `codecs/${f}`] as const),
];
function pdfParts(): Plugin {
  const from = resolve(root, 'node_modules/pdfjs-dist');
  return {
    name: 'pdf-parts',
    writeBundle(options) {
      mkdirSync(resolve(options.dir!, 'pdf/codecs'), { recursive: true });
      for (const [file, to] of PDF_PARTS) cpSync(resolve(from, file), resolve(options.dir!, 'pdf', to), { recursive: true, filter: (path) => !/LICENSE/.test(path) });
    },
    configureServer(server) {
      server.middlewares.use('/pdf', (req, res, next) => {
        const name = (req.url ?? '').slice(1), part = PDF_PARTS.find(([, to]) => name === to || name.startsWith(`${to}/`));
        if (!part || name.includes('..')) return next();
        try { res.setHeader('content-type', name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream').end(readFileSync(resolve(from, part[0] + name.slice(part[1].length)))); } catch { next(); }
      });
    },
  };
}

/** Writes sw.js after the build, listing every built file, so the app shell opens with no network. */
function appShell(): Plugin {
  return {
    name: 'app-shell',
    apply: 'build',
    writeBundle(options) {
      const out = options.dir!;
      const files = readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && f.name !== 'sw.js')
        .map((f) => relative(out, resolve(f.parentPath, f.name)).replaceAll('\\', '/'))
        // Only for Chinese, Japanese and Korean PDFs that leave their fonts out. Fetched when wanted.
        .filter((f) => !f.startsWith('pdf/cmaps/'))
        .sort();
      const template = readFileSync(resolve(import.meta.dirname, 'src/sw.template.js'), 'utf8');
      const hash = createHash('sha256').update(template);
      for (const name of files) hash.update(name).update(readFileSync(resolve(out, name)));
      writeFileSync(resolve(out, 'sw.js'), template
        .replace('__VERSION__', JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace('__FILES__', JSON.stringify(files.map((f) => `/${f}`))));
    },
  };
}

export default defineConfig({
  root,
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2023',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: ['index', 'ink', 'google'].map((n) => resolve(root, `${n}.html`)),
    },
  },
  plugins: [pdfParts(), appShell()],
  test: { include: ['tests/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
