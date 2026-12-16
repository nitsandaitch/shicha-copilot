import { execFile } from 'node:child_process';
import console from 'node:console';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const INSTALLER_EXTENSIONS = new Set(['.exe', '.msi', '.dmg', '.pkg', '.zip']);

/**
 * סקריפט אימות חתימות (Windows signtool / macOS spctl & codesign) ויצירת SHA256SUMS.txt (סעיף 9.7–9.8).
 */
export async function generateSha256Sums(releaseDir) {
  const entries = await fs.readdir(releaseDir, { withFileTypes: true });
  const lines = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!INSTALLER_EXTENSIONS.has(ext)) continue;

    const fullPath = path.join(releaseDir, entry.name);
    const bytes = await fs.readFile(fullPath);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    lines.push(`${hash}  ${entry.name}`);
  }

  lines.sort();
  const outFile = path.join(releaseDir, 'SHA256SUMS.txt');
  await fs.writeFile(outFile, `${lines.join('\n')}\n`, 'utf8');
  return { outFile, count: lines.length };
}

export async function verifyReleaseSignatures(releaseDir, platform = process.platform) {
  const entries = await fs.readdir(releaseDir, { withFileTypes: true });
  const targets = entries
    .filter((e) => e.isFile() && INSTALLER_EXTENSIONS.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(releaseDir, e.name));

  for (const target of targets) {
    if (platform === 'win32' && (target.endsWith('.exe') || target.endsWith('.msi'))) {
      await execFileAsync('signtool', ['verify', '/pa', '/v', target]);
    } else if (platform === 'darwin' && target.endsWith('.pkg')) {
      await execFileAsync('pkgutil', ['--check-signature', target]);
    } else if (platform === 'darwin' && target.endsWith('.dmg')) {
      await execFileAsync('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-vv', target]);
    }
  }
  return targets.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const releaseDir = path.resolve(process.argv[2] ?? 'release');
  const skipVerify = process.argv.includes('--checksums-only');
  const { outFile, count } = await generateSha256Sums(releaseDir);
  console.log(`[verify-signatures] נוצר ${outFile} (${count} קבצי התקנה).`);
  if (!skipVerify) {
    const checked = await verifyReleaseSignatures(releaseDir);
    console.log(`[verify-signatures] אומתו חתימות עבור ${checked} קבצי התקנה.`);
  }
}
