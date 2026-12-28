import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = resolve(import.meta.dirname, 'spike');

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
  plugins: [appShell()],
  test: { root: import.meta.dirname, include: ['tests/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
