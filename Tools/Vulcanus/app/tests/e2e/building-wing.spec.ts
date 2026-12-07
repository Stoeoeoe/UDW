import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('previews and edits the Terrace House storage wing', async ({}, info) => {
  test.setTimeout(90_000);
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const project = info.outputPath('project');
  for (const folder of ['assets/kits', 'buildings', 'kits'])
    await mkdir(path.join(project, folder), { recursive: true });
  const house = 'buildings/terrace-house-wing.building.json';
  for (const filename of ['vulcan.vproj', 'kits/mediterranean.kit.json', house])
    await copyFile(path.join(source, filename), path.join(project, filename));
  await cp(path.join(source, 'assets/kits/mediterranean'), path.join(project, 'assets/kits/mediterranean'), {
    recursive: true,
  });
  const { app, window } = await launchApp([
    `--user-data-dir=${info.outputPath('profile')}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Buildings', exact: true }).click();
    await window.getByText('Terrace House with Storage Wing', { exact: true }).first().dblclick();
    await expect(window.getByText('Exterior · 4 × 2 tiles + 2 × 1 wing')).toBeVisible();
    const game = window.getByLabel('Game camera preview');
    await expect.poll(() => game.evaluate((canvas: HTMLCanvasElement) => {
      const rgba = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      return rgba.some((value, index) => index % 4 === 3 && value === 255);
    })).toBe(true);
    await game.screenshot({ path: info.outputPath('wing-game.png') });
    await window.getByRole('button', { name: '3D orbit', exact: true }).click();
    const orbit = window.getByLabel('3D orbit preview');
    const outside = await orbit.screenshot({ path: info.outputPath('wing-orbit.png') });
    await window.getByRole('button', { name: 'Hide roof', exact: true }).click();
    await expect(window.getByText('Interior · 6 × 5 tiles + 4 × 3 wing')).toBeVisible();
    expect(await orbit.screenshot({ path: info.outputPath('wing-cutaway.png') })).not.toEqual(outside);
    const name = window.getByLabel('Wing room', { exact: true });
    await name.fill('Pantry');
    await name.press('Enter');
    await window.keyboard.press('Control+s');
    await expect.poll(async () => JSON.parse(await readFile(path.join(project, house), 'utf8')).wing.room)
      .toBe('Pantry');
  } finally {
    await app.close();
  }
});
