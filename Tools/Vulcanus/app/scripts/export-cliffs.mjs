/**
 * Writes maps' cliffs for Unity as saving them in the editor does (`cliffExport`), in a headless browser:
 * `node scripts/export-cliffs.mjs <projectDir> [<map file>...]`, all maps of the project where none are named.
 */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { findProjectFiles } from '../electron/projectFiles.ts';
import { noWorkers } from './no-workers.mjs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = path.resolve(process.argv[2]);
const named = process.argv.slice(3);
const all = await findProjectFiles(project, '.vmap');
const maps = named.length ? all.filter((file) => named.includes(path.posix.basename(file))) : all;
const bundle = await build({
  entryPoints: ['scripts/export-cliffs-browser.js'],
  bundle: true, plugins: [noWorkers],
  write: false,
  format: 'iife',
  absWorkingDir: app,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' },
  alias: { fengari: path.join(app, 'node_modules/fengari-web/dist/fengari-web.bundle.js') },
  loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
});

const inProject = (relative) => {
  const file = path.resolve(project, relative);
  if (!file.startsWith(project + path.sep)) throw new Error(`'${relative}' is outside the project.`);
  return file;
};

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium', headless: true });
try {
  const page = await browser.newPage();
  await page.exposeFunction('saveFile', async (relative, base64) => {
    const file = inProject(relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(base64, 'base64'));
  });
  await page.exposeFunction('deleteFile', (relative) => unlink(inProject(relative)));
  page.on('pageerror', (error) => console.error(error.message));
  await page.route('**/*', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Cliffs</title>' });
    try {
      await route.fulfill({ body: await readFile(inProject(decodeURIComponent(pathname.slice('/project/'.length)))) });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto('http://cliffs.local/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (const map of maps) {
    const started = Date.now();
    await page.evaluate((file) => window.exportMapCliffs(file), map);
    console.log(`${map}: ${Date.now() - started} ms`);
  }
} finally {
  await browser.close();
}
