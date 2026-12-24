import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

type Manifest = { geometry: { id: string; boxes?: { min: number[] }[]; stretch?: { x?: number[]; y?: number[] } }[] };

test("drags the end of a piece's stretch span and saves it into the shared manifest", async () => {
  test.setTimeout(120_000);
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  await mkdir(path.join(project, 'assets/kits'), { recursive: true });
  for (const folder of ['Architecture', 'materials', 'assets/kits/mediterranean'])
    await cp(path.join(source, folder), path.join(project, folder), { recursive: true });
  await copyFile(path.join(source, 'vulcan.vproj'), path.join(project, 'vulcan.vproj'));
  const manifestPath = path.join(project, 'assets/kits/mediterranean/manifest.json');
  const surround = async () => {
    try {
      return (JSON.parse(await readFile(manifestPath, 'utf8')) as Manifest).geometry
        .find(({ id }) => id === 'door_surround_stone')!;
    } catch (error) {
      // The editor can still be writing when a poll reads the file.
      if (!(error instanceof SyntaxError)) throw error;
      return undefined;
    }
  };
  const { boxes, stretch } = (await surround())!;
  expect(stretch?.x).toEqual([-8, 8]);

  const { app, window } = await launchApp([
    `--user-data-dir=${test.info().outputPath('profile')}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Kits', exact: true }).click();
    await window.getByText('Global', { exact: true }).first().dblclick();
    await window.getByLabel('Stretching piece').selectOption('door_surround_stone', { timeout: 60_000 });
    const front = window.getByLabel('door_surround_stone from the front');
    await front.scrollIntoViewIfNeeded();
    // The front view is 6 screen pixels per art pixel, starting 3 art pixels left of the piece or its spans.
    const left = Math.floor(Math.min(0, -8, ...boxes!.map(({ min }) => min[0] * 16))) - 3;
    const bounds = (await front.boundingBox())!;
    const at = (x: number) => bounds.x + (x - left) * 6;
    await window.mouse.move(at(8), bounds.y + bounds.height / 2);
    await window.mouse.down();
    await window.mouse.move(at(10.2), bounds.y + bounds.height / 2, { steps: 5 });
    await window.mouse.up();
    await expect.poll(async () => (await surround())?.stretch).toEqual({ x: [-8, 10], y: stretch!.y });
    // The manifest reloads, and the field shows the saved end.
    await expect(window.getByLabel('Stretch across to (pixels)')).toHaveValue('10');
    await front.screenshot({ path: test.info().outputPath('front.png') });
    await window.getByLabel('door_surround_stone stretched').screenshot({ path: test.info().outputPath('stretched.png') });
  } finally {
    await app.close();
  }
});
