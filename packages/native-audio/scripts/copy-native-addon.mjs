import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');

const candidates = [
  path.join(pkgRoot, 'target', 'release', 'shicha_native_audio.dll'),
  path.join(pkgRoot, 'target', 'release', 'libshicha_native_audio.dylib'),
  path.join(pkgRoot, 'target', 'release', 'libshicha_native_audio.so'),
  path.join(pkgRoot, 'target', 'debug', 'shicha_native_audio.dll'),
  path.join(pkgRoot, 'target', 'debug', 'libshicha_native_audio.dylib'),
  path.join(pkgRoot, 'target', 'debug', 'libshicha_native_audio.so')
];

const found = candidates.find((p) => fs.existsSync(p));
if (!found) {
  console.error('Native library artifact not found in target/release or target/debug');
  process.exit(1);
}

const destDir = path.join(pkgRoot, 'native');
fs.mkdirSync(destDir, { recursive: true });
const destFile = path.join(destDir, 'shicha_native_audio.node');
fs.copyFileSync(found, destFile);
console.log(`Copied ${path.basename(found)} -> native/shicha_native_audio.node`);
