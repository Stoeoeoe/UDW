import { expect, test } from '@playwright/test';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('creates intent resources, generates a batch and reloads a curated island candidate', async () => {
  const projectDir = await mkdtemp(path.join(tmpdir(), 'vulcanus-island-planning-'));
  const project = path.join(projectDir, 'vulcan.vproj');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const { app, window } = await launchApp([
    `--user-data-dir=${path.join(projectDir, 'electron-profile')}`,
    '--disable-gpu',
  ]);
  try {
    await Promise.all(
      ['objects', 'entities'].map((folder) => mkdir(path.join(projectDir, folder))),
    );
    await Promise.all(
      ['vulcan.vproj', 'objects/tree.object.json', 'entities/foraging-spot.entity.json'].map(
        (file) => copyFile(path.join(source, file), path.join(projectDir, file)),
      ),
    );
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, project);
    const chooseEditor = (name: string) => async () => {
      await window.getByRole('button', { name: 'Choose editor' }).click();
      await window.getByRole('button', { name, exact: true }).click();
    };
    const showElements = chooseEditor('Island Elements');
    const showPlanning = chooseEditor('Island Planning');
    const showArchetypes = chooseEditor('Island Archetypes');
    const openResource = (name: string) =>
      window
        .getByRole('button', { name: `Add ${name} to favorites` })
        .locator('..')
        .getByText(name, { exact: true })
        .dblclick();
    const openPlanning = async () => {
      await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
      if (await window.getByRole('tab', { name: 'Archetypes', exact: true }).isVisible()) return;
      await showPlanning();
    };
    const resourceName = window.getByRole('textbox', { name: 'Name', exact: true });
    await openPlanning();
    await window.getByRole('button', { name: 'Create wilderness example' }).click();
    await expect(resourceName).toHaveValue('Wilderness Island');
    await showArchetypes();
    await openResource('Wilderness Island');
    await expect(window.getByRole('button', { name: 'Generate', exact: true })).toHaveCount(0);
    await expect(window.locator('canvas')).toBeHidden();
    expect(await readdir(path.join(projectDir, 'island-elements'))).toHaveLength(6);
    expect(await readdir(path.join(projectDir, 'island-specifications'))).toHaveLength(1);
    const specificationFile = path.join(
      projectDir,
      'island-specifications',
      'wilderness-island.island-specification.json',
    );
    const draftPreview = window.getByRole('img', {
      name: 'Candidate terrain, landing, trail and placements',
    });
    await window.getByRole('button', { name: 'Generate preview', exact: true }).click();
    await expect(draftPreview).toBeVisible();
    const initialPreview = await draftPreview.evaluate((canvas: HTMLCanvasElement) =>
      canvas.toDataURL(),
    );
    await window.locator('summary').filter({ hasText: 'Beach landing · landing' }).click();
    const beachWidth = window.getByRole('spinbutton', { name: 'Beach width (tiles)' });
    const save = window.getByRole('button', { name: 'Save archetype' });
    await beachWidth.fill('0');
    await save.click();
    await expect(window.getByRole('alert')).toContainText('intent.requests[0].placement.width');
    await beachWidth.fill('4');
    await expect(
      window.getByText('Preview is out of date. Regenerate to see your changes.'),
    ).toBeVisible();
    await window.getByRole('button', { name: 'Regenerate preview', exact: true }).click();
    await expect
      .poll(() => draftPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .not.toBe(initialPreview);
    expect(
      JSON.parse(await readFile(specificationFile, 'utf8')).intent.requests[0].placement.width,
    ).toBe(3);
    const previewSeed = window.getByRole('spinbutton', { name: 'Preview seed' });
    const regenerate = window.getByRole('button', { name: 'Regenerate preview', exact: true });
    const stalePreview = window.getByText(
      'Preview is out of date. Regenerate to see your changes.',
    );
    await expect(previewSeed).toHaveValue('42');
    await previewSeed.fill('-1');
    await expect(stalePreview).toBeVisible();
    await regenerate.click();
    await expect(stalePreview).toBeHidden();
    await expect(previewSeed).toHaveValue('-1');
    const displayedSeed = await window.getByText(/^Seed \d+$/).innerText();
    const randomPreview = await draftPreview.evaluate((canvas: HTMLCanvasElement) =>
      canvas.toDataURL(),
    );
    await previewSeed.fill(displayedSeed.slice('Seed '.length));
    await regenerate.click();
    await expect(stalePreview).toBeHidden();
    expect(await draftPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).toBe(
      randomPreview,
    );
    await window.getByRole('button', { name: 'Add request', exact: true }).click();
    const newRequest = window.locator('details').filter({ hasText: 'New request' });
    await newRequest
      .getByRole('combobox', { name: 'Element definition' })
      .selectOption('base:wilderness-bush');
    await expect(window.getByRole('combobox', { name: 'Distribution type' })).toBeVisible();
    await window.getByRole('button', { name: /^Remove request \d+$/ }).click();
    await resourceName.fill('Wilderness Coast');
    await save.click();
    await expect(save).toBeDisabled();
    await expect(
      window.getByRole('button', { name: 'Add Wilderness Coast to favorites' }),
    ).toBeVisible();
    const specification = JSON.parse(await readFile(specificationFile, 'utf8'));
    expect(specification).toMatchObject({ id: 'base:wilderness-island', name: 'Wilderness Coast' });
    expect(specification.intent.requests.find(({ id }) => id === 'landing').placement.width).toBe(
      4,
    );

    await showElements();
    await openResource('Foraging spot');
    await expect(
      window.getByRole('combobox', { name: 'Project resource', exact: true }),
    ).toHaveValue('base:foraging-spot');
    await resourceName.fill('Shore forage');
    await window.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window.getByRole('button', { name: 'Save element definition' })).toBeDisabled();
    const savedElement = JSON.parse(
      await readFile(
        path.join(projectDir, 'island-elements', 'wilderness-forage.island-element.json'),
        'utf8',
      ),
    );
    expect(savedElement).toMatchObject({ id: 'base:wilderness-forage', name: 'Shore forage' });
    await window.getByRole('button', { name: 'Create Island Elements', exact: true }).click();
    const creation = window.getByRole('dialog').filter({ hasText: 'New Island Element' });
    await creation.locator('input[name="name"]').fill('Loose pebble');
    await creation.getByRole('button', { name: 'Create Island Element', exact: true }).click();
    await expect(resourceName).toHaveValue('Loose pebble');

    await showPlanning();
    await window.getByRole('tab', { name: 'Candidates' }).click();
    const firstSeed = window.getByRole('spinbutton', { name: 'First seed' });
    const generateBatch = window.getByRole('button', { name: 'Generate', exact: true });
    const candidateOptions = window
      .getByRole('combobox', { name: 'Candidate', exact: true })
      .getByRole('option', { name: /^Seed \d+/ });
    await firstSeed.fill('-1');
    await generateBatch.click();
    await expect(candidateOptions).toHaveCount(3);
    const seeds = (await candidateOptions.allTextContents())
      .map((option) => Number(option.match(/^Seed (\d+)/)![1]))
      .sort((a, b) => a - b);
    expect(seeds).toEqual([seeds[0], seeds[0] + 1, seeds[0] + 2]);
    await expect(firstSeed).toHaveValue('-1');
    await firstSeed.fill('42');
    await generateBatch.click();
    await expect(candidateOptions.filter({ hasText: /^Seed 42 ·/ })).toHaveCount(1);
    const preview = window.getByRole('img', {
      name: 'Candidate terrain, landing, trail and placements',
    });
    await expect(preview).toBeVisible();
    const previewSize = (await preview.boundingBox())!;
    expect(Math.round(previewSize.width)).toBeLessThanOrEqual(384);
    expect(Math.round(previewSize.height)).toBeLessThanOrEqual(288);
    expect(previewSize.width / previewSize.height).toBeCloseTo(4 / 3);
    const pixels = await preview.evaluate((canvas: HTMLCanvasElement) => ({
      width: canvas.width,
      height: canvas.height,
      png: canvas.toDataURL(),
    }));
    expect(pixels).toMatchObject({ width: 384, height: 288 });
    await expect(
      window.getByRole('combobox', { name: 'Candidate', exact: true }).getByRole('option'),
    ).toHaveCount(4);
    await window.getByRole('button', { name: 'Save candidate' }).click();
    await window.getByRole('button', { name: 'Curate candidate', exact: true }).click();
    await expect(window.getByRole('button', { name: 'Remove curation' })).toBeVisible();
    const directory = path.join(projectDir, 'island-candidates');
    const [filename] = await readdir(directory);
    const saved = JSON.parse(await readFile(path.join(directory, filename), 'utf8'));
    expect(saved.candidate).toMatchObject({ status: 'valid', curated: true });

    window.once('dialog', (dialog) => void dialog.accept());
    await window.getByRole('button', { name: 'File', exact: true }).click();
    await window.getByRole('menuitem', { name: 'Close Project', exact: true }).click();
    await openPlanning();
    await window.getByRole('tab', { name: 'Candidates' }).click();
    await window
      .getByRole('combobox', { name: 'Candidate', exact: true })
      .selectOption(`saved:${saved.id}`);
    await expect(window.getByRole('button', { name: 'Remove curation' })).toBeVisible();
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).toBe(
      pixels.png,
    );
    await showArchetypes();
    await openResource('Wilderness Coast');
    await expect(resourceName).toHaveValue('Wilderness Coast');
    const forageSummary = window.locator('summary').filter({ hasText: 'Shore forage · forage' });
    await forageSummary.click();
    const forageRequest = forageSummary.locator('..');
    for (const minimum of await forageRequest.getByRole('spinbutton', { name: 'Minimum' }).all()) {
      await minimum.fill('5');
    }
    for (const maximum of await forageRequest.getByRole('spinbutton', { name: 'Maximum' }).all()) {
      await maximum.fill('8');
    }
    await window.getByRole('button', { name: 'Generate preview', exact: true }).click();
    await expect(preview).toBeVisible();
    await window.locator('summary').filter({ hasText: 'Planner diagnostics' }).click();
    const forageCount = window.getByText(/^forage\/count · satisfied.*actual [5-8]\b/);
    await expect(forageCount).toBeVisible();
    const plannedCount = Number((await forageCount.innerText()).match(/actual (\d+)/)![1]);
    await expect(
      window.getByText(/^forage\/walk-from-beach · satisfied.*hops of 0–18/),
    ).toBeVisible();
    await expect(window.getByText(/Island path style ·/)).toHaveCount(0);
    const showWalkableRoutes = window.getByText('Show walkable routes', { exact: true });
    const routeToggle = window.getByRole('checkbox', { name: 'Show walkable routes' });
    await expect(routeToggle).not.toBeChecked();
    const generatedMap = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await showWalkableRoutes.click();
    await expect(routeToggle).toBeChecked();
    await expect(
      window.getByText(`Teal · ${plannedCount} walking routes`, { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .not.toBe(generatedMap);
    await showWalkableRoutes.click();
    await expect
      .poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .toBe(generatedMap);
    await expect(window.getByRole('combobox', { name: 'Style', exact: true })).toHaveCount(3);
    await expect(forageRequest.getByRole('combobox', { name: 'Style', exact: true })).toHaveCount(
      0,
    );
    await window.getByRole('button', { name: 'Revert edits', exact: true }).click();
    await showElements();
    await openResource('Shore forage');
    await expect(resourceName).toHaveValue('Shore forage');
  } finally {
    window.once('dialog', (dialog) => void dialog.accept());
    await app.close();
    await rm(projectDir, { recursive: true, force: true });
  }
});
