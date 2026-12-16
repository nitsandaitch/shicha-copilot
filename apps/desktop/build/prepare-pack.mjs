import console from 'node:console';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '../..');

/**
 * אורז את תהליך ה-Main של Electron לקובץ ESM עצמאי אחד (`dist/main/main.js`)
 * הכולל את @shicha/shared, @shicha/native-audio (JS), ws ו-zod,
 * כדי למנוע בעיות pnpm workspace symlinks בתוך app.asar בעת בניית DMG/MSI/NSIS.
 */
async function preparePack() {
  const entry = path.join(desktopRoot, 'dist/main/main.js');
  await build({
    entryPoints: [entry],
    outfile: entry,
    allowOverwrite: true,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['electron'],
    alias: {
      '@shicha/native-audio': path.join(repoRoot, 'packages/native-audio/dist/index.js'),
      '@shicha/shared': path.join(repoRoot, 'packages/shared/dist/index.js')
    },
    banner: {
      js: "import { createRequire as __shichaCreateRequire } from 'node:module'; const require = __shichaCreateRequire(import.meta.url);"
    }
  });
  console.log('[prepare-pack] bundled apps/desktop/dist/main/main.js cleanly for packaging.');
}

await preparePack();
