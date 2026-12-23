import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('edits and bakes Coastal Scrub through the workspace', async () => {
  test.setTimeout(180_000);
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  await mkdir(path.join(project, 'assets/plants'), { recursive: true });
  for (const folder of ['plant-elements', 'plants'])
    await cp(path.join(source, folder), path.join(project, folder), { recursive: true });
  for (const file of ['vulcan.vproj', 'assets/plants/coastal-leaves.glb', 'assets/plants/young-cypress.glb'])
    await copyFile(path.join(source, file), path.join(project, file));
  const read = async (file: string) => JSON.parse(await readFile(path.join(project, file), 'utf8'));
  const plantFile = 'plants/coastal-scrub.plant.json';
  const cutterFile = 'plant-elements/scrub-notch.plant-element.json';

  const { app, window } = await launchApp(['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
  window.on('dialog', dialog => void dialog.accept().catch(() => {}));
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();

    const open = async (group: string, name: string) => {
      await window.getByRole('button', { name: 'Choose editor' }).click();
      await window.getByRole('button', { name: group, exact: true }).click();
      await window.getByText(name, { exact: true }).first().dblclick();
    };
    const seed = () => window.getByRole('spinbutton', { name: 'Seed', exact: true });
    const bake = window.getByRole('button', { name: 'Bake Object' });
    const save = window.getByRole('button', { name: 'Save', exact: true });
    await open('Plants', 'Coastal Scrub');
    await expect(bake).toBeEnabled();
    await expect(window.getByLabel('Plant 3D orbit')).toBeVisible();
    const preview = window.getByLabel('Plant game camera');
    const seed42 = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await seed().fill('43');
    await expect(bake).toBeDisabled();
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).toBe(seed42);
    await window.getByRole('button', { name: 'Build', exact: true }).click();
    await expect(bake).toBeEnabled();
    await expect.poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toBe(seed42);
    await window.getByRole('button', { name: 'Try next seed' }).click();
    await expect(seed()).toHaveValue('44');
    await window.keyboard.press('Control+z');
    await expect(seed()).toHaveValue('43');

    const graph = window.locator('.react-flow');
    const wire = graph.getByTestId('rf__edge-cut/Canopy');
    await wire.press('Enter');
    await wire.press('Delete');
    await expect(wire).toHaveCount(0);
    await expect(bake).toBeDisabled();
    await window.keyboard.press('Control+z');
    await expect(wire).toHaveCount(1);
    await window.keyboard.press('Control+y');
    await expect(wire).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(wire).toHaveCount(1);

    const node = graph.locator('[data-id="cutter"].react-flow__node');
    await node.click();
    await window.keyboard.press('Delete');
    await expect(node).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(node).toHaveCount(1);
    await window.keyboard.press('Control+y');
    await expect(node).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(bake).toBeEnabled();

    await open('Plant Elements', 'Scrub Notch');
    await window.getByRole('textbox', { name: 'Name', exact: true }).fill('Narrow Notch');
    await window.getByRole('tab', { name: /^Coastal Scrub/ }).click();
    await expect(seed()).toHaveValue('43');
    await save.click();
    await expect.poll(async () => (await read(plantFile)).seed).toBe(43);
    expect((await read(cutterFile)).name).toBe('Scrub Notch');
    await window.getByRole('button', { name: 'Save All', exact: true }).click();
    await expect.poll(async () => (await read(cutterFile)).name).toBe('Narrow Notch');

    await window.getByRole('tab', { name: /^Scrub Notch|^Narrow Notch/ }).click();
    await window.getByRole('textbox', { name: 'Name', exact: true }).fill('Discard this edit');
    await window.getByRole('button', { name: /^Close (Scrub Notch|Narrow Notch)/ }).click();
    await open('Plant Elements', 'Narrow Notch');
    await expect(window.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Narrow Notch');

    await window.getByRole('tab', { name: /^Coastal Scrub/ }).click();
    await bake.click();
    await expect(window.getByRole('status').filter({ hasText: 'Baked map object base:coastal-scrub.' }))
      .toBeVisible({ timeout: 30_000 });
    const object = await read('objects/coastal-scrub.object.json');
    const tileset = await read('tilesets/coastal-scrub-plant-art.vts');
    expect(object.tilesetId).toBe(tileset.id);
    expect(tileset.tiles[object.tiles.at(-1).tileIndex].collision.type).toBe('full');
    expect((await readFile(path.join(project, tileset.spriteSheet))).subarray(1, 4).toString()).toBe('PNG');

    await open('Plants', 'Young Cypress');
    const height = window.getByRole('spinbutton', { name: 'Sprite height (px)' });
    await expect(height).toHaveValue('27');
    const cypressStatus = window.getByRole('status').filter({ hasText: 'Baked map object base:young-cypress.' });
    await expect(window.getByText(/artwork · 1 × 2 tiles baked/)).toBeVisible();
    await bake.click();
    await expect(cypressStatus).toBeVisible({ timeout: 30_000 });

    const cypressObject = 'objects/young-cypress.object.json';
    const cypressTileset = 'tilesets/young-cypress-plant-art.vts';
    expect((await read(cypressObject)).windPixels).toBe(2);
    expect((await read(cypressTileset)).tileCount).toBe(2);

    await height.fill('14');
    await expect(window.getByText(/artwork · 1 × 1 tiles baked/)).toBeVisible();
    await bake.click();
    await expect(cypressStatus).toBeVisible({ timeout: 30_000 });
    expect((await read(cypressTileset)).tileCount).toBe(1);
    expect((await read(cypressTileset)).tiles[0].collision.type).toBe('full');
    expect((await read(cypressObject)).tiles).toHaveLength(1);

    const create = async (group: string, kind: string, name: string) => {
      await window.getByRole('button', { name: 'Choose editor' }).click();
      await window.getByRole('button', { name: group, exact: true }).click();
      await window.getByRole('button', { name: `Create ${group}`, exact: true }).click();
      const dialog = window.getByRole('dialog').filter({ hasText: `New ${kind}` });
      await dialog.locator('input[name="name"]').fill(name);
      await dialog.getByRole('button', { name: `Create ${kind}`, exact: true }).click();
      await expect(window.getByRole('tab', { name: new RegExp(`^${name}`) })).toBeVisible();
    };
    await create('Plant Elements', 'Plant Element', 'Test Canopy');
    await create('Plants', 'Plant', 'Test Shrub');
  } finally {
    await app.close();
  }
});
