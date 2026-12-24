import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { findProjectFiles } from '../electron/projectFiles.ts';
import { noWorkers } from './no-workers.mjs';
import { chromium } from '@playwright/test';

const { values } = parseArgs({ options: Object.fromEntries(Object.entries({
  project: '../../../Assets/Vulcan/0204project', houses: 'chapel,fishers-cottage',
  materials: 'authored,base:roof_thatch', seeds: 'authored,1', out: 'building-audit-results/latest',
  channel: process.platform === 'win32' ? 'msedge' : 'chromium',
}).map(([name, value]) => [name, { type: 'string', default: value }])) });
const root = path.resolve(values.project);
const out = path.resolve(values.out);
const list = (value) => {
  const items = value.split(',').map((item) => item.trim());
  if (!items.every((item) => /^[a-zA-Z0-9_-]+$/.test(item))) throw new Error('Expected comma-separated IDs.');
  return [...new Set(items)];
};
const houses = list(values.houses), materials = list(values.materials), seeds = list(values.seeds);
const buildingPaths = Object.fromEntries((await findProjectFiles(root, '.building.json'))
  .map((file) => [path.posix.basename(file, '.building.json'), file]));
const kitPaths = {};
for (const file of await findProjectFiles(root, '.kit.json')) {
  const kit = JSON.parse(await readFile(path.join(root, file), 'utf8'));
  kitPaths[kit.id] = file;
}
const materialPaths = await findProjectFiles(root, '.material.json');
const bundle = await build({
  entryPoints: ['scripts/building-audit-browser.js'], bundle: true, plugins: [noWorkers], write: false,
  format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' },
  alias: { fengari: path.resolve('node_modules/fengari-web/dist/fengari-web.bundle.js') },
  loader: { '.png': 'dataurl', '.svg': 'dataurl', '.css': 'empty' },
});
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: values.channel, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://audit.local') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Building audit</title>' });
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname.slice('/project'.length)));
    if (!url.pathname.startsWith('/project/') || !file.startsWith(root + path.sep)) return route.abort();
    try { await route.fulfill({ body: await readFile(file) }); }
    catch { await route.fulfill({ status: 404, body: 'Missing asset' }); }
  });
  await page.goto('http://audit.local/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const cases = [];
  for (const house of houses) for (const material of materials) for (const seed of seeds) {
    const spec = { house, material, seed };
    const name = 'case-' + (cases.length + 1);
    try {
      const { png, overlay, metrics, buildingId } = await page.evaluate(
        (input) => window.auditBuilding(input), { ...spec, buildingPaths, kitPaths, materialPaths });
      const bytes = Buffer.from(png, 'base64');
      await writeFile(path.join(out, name + '.png'), bytes);
      await writeFile(path.join(out, name + '-edges.png'), Buffer.from(overlay, 'base64'));
      const failures = [];
      for (const [side, { sampled, dark, longestGap }] of Object.entries(metrics.edges)) {
        if (!sampled || dark / sampled < 0.8) failures.push(side + ' wall-post edge coverage below 80%');
        if (longestGap >= 8) failures.push(side + ' wall-post outline missing for ' + longestGap + ' consecutive pixels');
      }
      cases.push({ ...spec, buildingId, image: name + '.png', overlay: name + '-edges.png',
        sha256: createHash('sha256').update(bytes).digest('hex'), metrics, failures });
    } catch (error) {
      cases.push({ ...spec, failures: [error.message] });
    }
    const { metrics } = cases.at(-1);
    const strength = metrics ? 'outline drop: silhouette ' + metrics.silhouette.meanDrop.toFixed(1)
      + ', posts ' + metrics.postOutlineDrop.toFixed(1) + ' | colours ' + metrics.colors + ' | ' : '';
    console.log(house, material, seed, strength + (cases.at(-1).failures.join(', ') || 'pass'));
  }
  await writeFile(path.join(out, 'report.json'), JSON.stringify({ browser: browser.version(), cases }, null, 2) + '\n');
  console.log(path.join(out, 'report.json'));
  if (cases.some((result) => result.failures.length)) process.exitCode = 1;
} finally {
  await browser.close();
}
