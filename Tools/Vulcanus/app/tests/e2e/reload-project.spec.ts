import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('File > Reload Project rereads the selected manifest and discards edits only on confirmation', async () => {
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const project = test.info().outputPath('project');
  await mkdir(path.join(project, 'items'), { recursive: true });
  const manifestPath = path.join(project, 'selected.vproj');
  const itemPath = path.join(project, 'items', 'seed.vitm');
  const manifest = JSON.parse(await readFile(path.join(source, 'vulcan.vproj'), 'utf8'));
  const item = { id: 'base:seed', name: 'Seed packet', category: '', description: '', icon: '', maxStackSize: 99 };
  await writeFile(manifestPath, JSON.stringify(manifest));
  await writeFile(itemPath, JSON.stringify(item));
  const { app, window } = await launchApp(['--disable-gpu']);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, manifestPath);
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Open command palette' }).click();
    await window.getByPlaceholder('Search resources...').fill('Seed packet');
    await window.getByPlaceholder('Search resources...').press('ArrowDown');
    await window.getByPlaceholder('Search resources...').press('Enter');
    await window.locator('input[value="Seed packet"]').fill('Unsaved draft');
    await expect(window.getByRole('button', { name: 'Save All', exact: true })).toBeEnabled();
    await writeFile(manifestPath, JSON.stringify({ ...manifest, name: 'Reloaded village' }));
    await writeFile(itemPath, JSON.stringify({ ...item, name: 'Seeds from disk' }));
    const reload = async (accept: boolean) => {
      await window.evaluate((answer) => { window.confirm = () => answer; }, accept);
      await window.getByRole('button', { name: 'File', exact: true }).click();
      await window.getByRole('menuitem', { name: 'Reload Project' }).click();
    };
    await reload(false);
    await expect(window.locator('input[value="Unsaved draft"]')).toBeVisible();
    await reload(true);
    await expect(window.getByText('Reloaded village', { exact: true }).first()).toBeVisible();
    await expect(window.locator('input[value="Seeds from disk"]')).toBeVisible();
    await expect(window.getByRole('button', { name: 'Save All', exact: true })).toBeDisabled();
  } finally {
    await app.close();
  }
});
