import { expect, test } from '@playwright/test';
import { cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('shows terrain artwork and saves tile and stamp frequencies from their previews', async () => {
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  await mkdir(path.join(project, 'assets'), { recursive: true });
  for (const file of ['vulcan.vproj', 'terrain.terrainpalette', 'Ground', 'Islands', 'assets/terrain']) {
    await cp(path.join(source, file), path.join(project, file), { recursive: true });
  }
  const { app, window } = await launchApp(['--disable-gpu']);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Terrain', exact: true }).click();
    const sandRow = window.getByRole('button', { name: 'Add Sand to favorites', exact: true }).locator('..');
    await sandRow.getByText('Sand', { exact: true }).click({ button: 'right' });
    await expect(window.getByText('Reveal in File Explorer', { exact: true })).toBeVisible();
    await window.keyboard.press('Escape');
    await sandRow.getByText('Sand', { exact: true }).dblclick();
    await expect(window.getByRole('button', { name: 'Close Sand' })).toBeVisible();
    await expect(window.getByRole('button', { name: 'Tile 1', exact: true })).toBeVisible();
    const tileWeight = window.getByRole('spinbutton', { name: 'Frequency weight' });
    const initialWeight = await tileWeight.inputValue();
    await tileWeight.fill('5');
    await expect(window.getByRole('button', { name: 'Save All', exact: true })).toBeEnabled();
    await window.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(tileWeight).toHaveValue(initialWeight);
    await expect(window.getByRole('button', { name: 'Save All', exact: true })).toBeDisabled();
    await window.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(tileWeight).toHaveValue('5');
    await window.getByText('Dirt', { exact: true }).first().dblclick();
    await expect(window.getByRole('button', { name: 'Close Dirt' })).toBeVisible();
    await window.getByRole('button', { name: 'Add Dirt to favorites', exact: true }).first().click();
    await expect(window.getByRole('region', { name: 'Favorites' }).getByText('Dirt', { exact: true })).toBeVisible();
    await expect(window.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    const dirtPath = path.join(project, 'Ground/dirt.terrain.json');
    const savedDirt = await readFile(dirtPath, 'utf8');
    await tileWeight.fill('7');
    await window.locator('[title="Sand"]').first().click();
    await expect(tileWeight).toHaveValue('5');
    await window.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window.getByText('Saved', { exact: true }).last()).toBeVisible();
    expect(await readFile(dirtPath, 'utf8')).toBe(savedDirt);
    await expect(window.getByRole('button', { name: 'Save All', exact: true })).toBeEnabled();
    await window.getByRole('tab', { name: 'Decorations' }).click();
    await window.getByRole('button', { name: 'Large mussel cluster' }).click();
    const mussels = window.getByLabel('Decoration name').filter({ visible: true });
    await expect(mussels.last()).toHaveValue('Large mussel cluster');
    await window.getByRole('spinbutton', { name: 'Frequency weight' }).last().fill('2');
    await expect(window.getByRole('button', { name: 'Save palette' })).toHaveCount(0);
    await window.locator('[title="Dirt"]').first().click();
    await window.getByRole('button', { name: 'Save All', exact: true }).click();
    await expect(window.getByRole('button', { name: 'Save All', exact: true })).toBeDisabled();
    const sand = JSON.parse(await readFile(path.join(project, 'Ground/sand.terrain.json'), 'utf8'));
    expect(sand.tileWeights[0]).toBe(5);
    expect(sand.scatter[1].rarity[2].weight).toBe(2);
    expect(JSON.parse(await readFile(dirtPath, 'utf8')).tileWeights[0]).toBe(7);
    await window.locator('[title="Sand"]').first().click();
    await window.getByRole('tab', { name: 'Decorations' }).click();
    await window.screenshot({ path: test.info().outputPath('terrain-decorations.png') });
    await window.getByRole('tab', { name: 'Audio' }).click();
    await expect(window.locator('audio[aria-label="walk clip"]')).toHaveAttribute('src', /^blob:/);

    await window.locator('[title="Dirt"]').first().click();
    await tileWeight.fill('9');
    window.once('dialog', (dialog) => void dialog.accept());
    await window.getByRole('button', { name: 'Close Dirt' }).click();
    await expect(window.getByRole('button', { name: 'Close Dirt' })).toHaveCount(0);
    await window.getByText('Dirt', { exact: true }).first().dblclick();
    await expect(tileWeight).toHaveValue('7');

    await window.getByRole('button', { name: 'Open command palette' }).first().click();
    await window.getByPlaceholder('Search resources...').fill('Grass');
    await window.getByPlaceholder('Search resources...').press('Enter');
    await expect(window.getByRole('button', { name: 'Close Grass' })).toBeVisible();
  } finally {
    await app.close();
  }
});
