import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('edits two library materials through the workspace: drafts, history, Save, Save All and discard', async () => {
  test.setTimeout(180_000);
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  await mkdir(path.join(project, 'assets/kits'), { recursive: true });
  for (const folder of ['Architecture', 'assets/kits/mediterranean'])
    await cp(path.join(source, folder), path.join(project, folder), { recursive: true });
  await copyFile(path.join(source, 'vulcan.vproj'), path.join(project, 'vulcan.vproj'));
  const saved = async (file: string) =>
    JSON.parse(await readFile(path.join(project, 'Architecture/Shared materials', file), 'utf8')) as { name: string };

  const { app, window } = await launchApp([
    `--user-data-dir=${test.info().outputPath('profile')}`,
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ]);
  // Accepts the discard prompt; the app may already be closing when a late prompt arrives.
  window.on('dialog', (dialog) => void dialog.accept().catch(() => {}));
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    const open = async (name: string) => {
      await window.getByRole('button', { name: 'Choose editor' }).click();
      await window.getByRole('button', { name: 'Materials', exact: true }).click();
      await window.getByText(name, { exact: true }).first().dblclick();
      await expect(window.getByRole('heading', { name: 'Material' }).first()).toBeVisible();
    };
    const nameField = () => window.getByRole('textbox', { name: 'Name' });

    await open('Timber');
    await expect(window.getByLabel('Repeated tile')).toBeVisible();
    await expect(window.getByLabel('Whole image with border')).toBeVisible();
    await nameField().fill('Oak timber');

    await open('Plaster cream');
    await nameField().fill('Cream plaster');

    // Switching back keeps the first draft; history belongs to that material. Tabs keep the name they opened with.
    await window.getByRole('tab', { name: /^Timber/ }).click();
    await expect(nameField()).toHaveValue('Oak timber');
    await window.keyboard.press('Control+z');
    await expect(nameField()).toHaveValue('Timber');
    await window.keyboard.press('Control+y');
    await expect(nameField()).toHaveValue('Oak timber');

    await window.keyboard.press('Control+s');
    await expect.poll(async () => (await saved('timber.material.json')).name).toBe('Oak timber');
    expect((await saved('plaster_cream.material.json')).name).toBe('Plaster cream');
    await expect(window.getByRole('img', { name: 'Unsaved changes: Cream plaster' }).first()).toBeVisible();

    await window.getByRole('button', { name: 'Save All' }).click();
    await expect.poll(async () => (await saved('plaster_cream.material.json')).name).toBe('Cream plaster');

    // Closing a dirty material discards its draft and leaves the file alone.
    await nameField().fill('Pine timber');
    await window.getByRole('tab', { name: /^Plaster cream/ }).click();
    await window.getByRole('tab', { name: /^Timber/ }).click();
    await expect(nameField()).toHaveValue('Pine timber');
    await window.getByRole('button', { name: 'Close Timber' }).click();
    await open('Oak timber');
    await expect(nameField()).toHaveValue('Oak timber');
    expect((await saved('timber.material.json')).name).toBe('Oak timber');

    // The house sample lays the material in the kit's game camera.
    const preview = window.getByLabel('Game camera preview');
    await expect
      .poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.width > 1 && canvas.toDataURL().length > 1000))
      .toBe(true);
  } finally {
    await app.close();
  }
});
