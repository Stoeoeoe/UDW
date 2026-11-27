import { expect, test } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchApp } from './helpers.js';

test('edits sandbanks, previews cliff coasts, and exports a forested island', async ({}, testInfo) => {
  const projectDir = await mkdtemp(path.join(tmpdir(), 'vulcan-sandbank-'));
  const exportPath = testInfo.outputPath('Sandbank.visland');
  await mkdir(path.dirname(exportPath), { recursive: true });
  const { app, window } = await launchApp();
  window.setDefaultTimeout(8000);
  try {
    await app.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.projectDir] });
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.exportPath });
      },
      { projectDir, exportPath },
    );
    await window.getByRole('heading', { name: 'New Project' }).click();
    await window.getByLabel('Project Name').fill('Island Workshop');
    await window.getByLabel('Project ID').fill('island-workshop');
    await window.getByRole('button', { name: 'Create Project' }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Islands', exact: true }).click();
    await window.getByRole('button', { name: 'Create Islands', exact: true }).click();
    const creation = window.getByRole('dialog').filter({ hasText: 'New Island' });
    await expect(creation).toBeVisible();
    await creation.locator('input[name="name"]').fill('South Shoal');
    await creation.getByRole('button', { name: 'Create Island', exact: true }).click();

    const preview = window.getByLabel('Sandbank map. Pink marks the arrival point.');
    const pixels = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    const seedInput = window.getByLabel('Seed', { exact: true });
    const generateButton = window.getByRole('button', { name: 'Generate Terrain', exact: true });
    await seedInput.fill('-1');
    await generateButton.click();
    await expect(seedInput).toHaveValue('-1');
    const rolledSeed = (await window.getByText(/^Applied seed \d+$/).innerText())
      .split(' ')
      .at(-1)!;
    const rolledTerrain = await pixels();
    await seedInput.fill(rolledSeed);
    await generateButton.click();
    expect(await pixels()).toBe(rolledTerrain);

    await seedInput.fill('42');
    await generateButton.click();
    await expect(window.getByText('Applied seed 42')).toBeVisible();
    const generated = await pixels();
    await generateButton.click();
    expect(await pixels()).toBe(generated);

    // Move the arrival south and extend the shore to reach it.
    const marker = await preview.evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const context = canvas.getContext('2d')!;
      const pixels = context.getImageData(0, 0, width, height).data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 120 && pixels[i] > 2 * pixels[i + 1] && pixels[i + 2] > pixels[i + 1]) {
          return { x: (i / 4) % width, row: Math.floor(i / 4 / width), width, height };
        }
      }
      throw new Error('Arrival marker is missing from the preview.');
    });
    const bounds = (await preview.boundingBox())!;
    const shore = {
      x: ((marker.x + 0.5) * bounds.width) / marker.width,
      y: ((marker.row + 1.5) * bounds.height) / marker.height,
    };
    const exportButton = window.getByRole('button', { name: 'Export Island', exact: true });
    await window.getByRole('button', { name: 'Move arrival' }).click();
    await preview.click({ position: shore });
    await expect(exportButton).toBeDisabled();
    await expect(window.getByRole('alert')).toHaveText('Place the arrival point on sand.');

    await window.getByRole('button', { name: 'Paint sand' }).click();
    await preview.click({ position: shore });
    await expect(exportButton).toBeEnabled();
    const edited = await pixels();
    expect(edited).not.toBe(generated);

    await window.getByRole('button', { name: 'Height Map', exact: true }).click();
    const heightImage = window.getByRole('img', { name: 'Island height map' });
    await expect
      .poll(() => heightImage.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(48);
    const previewSource = await heightImage.getAttribute('src');

    await window.getByRole('button', { name: 'Save', exact: true }).click();
    const resourcePath = path.join(projectDir, 'islands', 'south_shoal.visland');
    await expect
      .poll(async () => JSON.parse(await readFile(resourcePath, 'utf8')).recipe.seed)
      .toBe(42);
    const saved = JSON.parse(await readFile(resourcePath, 'utf8'));
    expect(saved.id).toBe('base:south_shoal');
    expect(saved.name).toBe('South Shoal');
    expect(previewSource).toBe(`data:image/png;base64,${saved.heightMapPng}`);

    await exportButton.click();
    await expect(exportButton).toBeEnabled();
    const source = JSON.parse(await readFile(exportPath, 'utf8'));
    expect(source.recipe.seed).toBe(42);
    expect(source.arrival).toEqual({ x: marker.x, y: marker.height - 2 - marker.row });

    await window.getByRole('button', { name: 'Terrain', exact: true }).click();
    await window.getByRole('button', { name: 'Generate Terrain', exact: true }).click();
    expect(await pixels()).toBe(generated);
    await window.locator('input[type=file][accept=".visland"]').setInputFiles(exportPath);
    await expect.poll(pixels).toBe(edited);

    await app.evaluate(
      ({ dialog }, filename) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
      },
      path.join(projectDir, 'island-workshop.vproj'),
    );
    window.once('dialog', (dialog) => void dialog.accept());
    await window.getByRole('button', { name: 'File', exact: true }).click();
    await window.getByRole('menuitem', { name: 'Close Project', exact: true }).click();
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await expect(window.getByRole('group', { name: 'Islands section' })).toBeVisible();
    await expect.poll(pixels).toBe(edited);

    await window.getByLabel('Archetype', { exact: true }).selectOption('base:fly_in');
    await generateButton.click();
    await expect(window.getByRole('button', { name: 'Paint ridge', exact: true })).toBeVisible();
    await window.getByRole('button', { name: 'Camera Preview', exact: true }).click();
    const cameraPreview = window.getByLabel('Fixed-camera island preview');
    await expect
      .poll(() => cameraPreview.evaluate((canvas: HTMLCanvasElement) => canvas.height))
      .toBe(39);
    await window.getByRole('button', { name: 'Height Map', exact: true }).click();
    const shades = await heightImage.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      return Array.from(new Set(pixels.filter((_, index) => index % 4 === 0))).sort(
        (a, b) => a - b,
      );
    });
    expect(shades).toEqual([0, 170, 255]);

    const flyInPath = testInfo.outputPath('FlyIn.visland');
    await app.evaluate(({ dialog }, filename) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
    }, flyInPath);
    await exportButton.click();
    await expect(exportButton).toBeEnabled();
    const flyIn = JSON.parse(await readFile(flyInPath, 'utf8'));
    expect(flyIn.archetype).toBe('base:fly_in');
    expect(flyIn.recipe.seed).toBe(42);

    await window.getByRole('button', { name: 'Terrain', exact: true }).click();
    const flyInMap = window.getByLabel('Island map. Pink marks the arrival point.');
    const flyInBounds = (await flyInMap.boundingBox())!;
    await window.getByRole('button', { name: 'Paint ridge', exact: true }).click();
    await flyInMap.click({
      position: {
        x: ((flyIn.arrival.x + 0.5) * flyInBounds.width) / 48,
        y: ((36 - flyIn.arrival.y + 0.5) * flyInBounds.height) / 36,
      },
    });
    await expect(
      window.getByText('A ridge hides part of the landing shelf from the PixelWorld camera.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(exportButton).toBeDisabled();
    await window.getByLabel('Archetype', { exact: true }).selectOption('base:forested_island');
    await generateButton.click();
    await expect(window.getByRole('button', { name: 'Plant tree', exact: true })).toBeVisible();
    await window.getByRole('button', { name: 'Camera Preview', exact: true }).click();
    await expect
      .poll(() => cameraPreview.evaluate((canvas: HTMLCanvasElement) => canvas.height))
      .toBe(42);
    const forestPath = testInfo.outputPath('Forested.visland');
    await app.evaluate(({ dialog }, filename) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
    }, forestPath);
    await exportButton.click();
    await expect(exportButton).toBeEnabled();
    const forest = JSON.parse(await readFile(forestPath, 'utf8'));
    expect(forest.archetype).toBe('base:forested_island');
    expect(forest.recipe.seed).toBe(42);
    expect(forest.trees.length).toBeGreaterThan(0);

    await window.getByRole('button', { name: 'Terrain', exact: true }).click();
    const forestBounds = (await flyInMap.boundingBox())!;
    const landing = {
      x: ((forest.arrival.x + 0.5) * forestBounds.width) / 48,
      y: ((35 - forest.arrival.y + 0.5) * forestBounds.height) / 36,
    };
    await window.getByRole('button', { name: 'Plant tree', exact: true }).click();
    await flyInMap.click({ position: landing });
    await expect(
      window.getByText('Keep the arrival cell clear of trees.', { exact: true }),
    ).toBeVisible();
    await expect(exportButton).toBeDisabled();
    await window.getByRole('button', { name: 'Remove tree', exact: true }).click();
    await flyInMap.click({ position: landing });
    await expect(exportButton).toBeEnabled();
    window.once('dialog', (dialog) => void dialog.accept());
    await window.getByRole('button', { name: 'File', exact: true }).click();
    await window.getByRole('menuitem', { name: 'Close Project', exact: true }).click();
    await expect(window.getByRole('heading', { name: 'Open Project', exact: true })).toBeVisible();
  } finally {
    await app.close();
    await rm(projectDir, { recursive: true, force: true });
  }
});
