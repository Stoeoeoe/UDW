import { execSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Ensures Electron e2e tests have a renderer and the current window startup code.
 */
export default async function globalSetup() {
  const distIndex = path.join(appDir, 'dist', 'index.html');
  const distMain = path.join(appDir, 'dist-electron', 'main.js');
  const mainSource = path.join(appDir, 'electron', 'main.ts');

  if (
    !existsSync(distIndex) ||
    !existsSync(distMain) ||
    statSync(distMain).mtimeMs < statSync(mainSource).mtimeMs
  ) {
    console.log('\n[e2e] Electron build missing or older than main.ts – building app…');
    execSync('npx vite build', {
      cwd: appDir,
      stdio: 'inherit',
    });
    console.log('[e2e] Build complete.\n');
  } else {
    console.log('[e2e] Found Electron and renderer builds – skipping build.');
  }
}
