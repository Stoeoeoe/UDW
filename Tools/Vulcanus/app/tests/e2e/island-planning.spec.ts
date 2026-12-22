import { expect, test } from '@playwright/test';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('edits a styled segment in the Wilderness Road Network and restores a deleted pin', async () => {
  const projectDir = await mkdtemp(path.join(tmpdir(), 'vulcanus-road-segments-'));
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const { app, window } = await launchApp([
    `--user-data-dir=${path.join(projectDir, 'electron-profile')}`,
    '--disable-gpu',
  ]);
  try {
    const folders = ['island-elements', 'island-specifications', 'objects', 'entities', 'tilesets', 'assets'];
    await Promise.all(folders.map((folder) => mkdir(path.join(projectDir, folder))));
    const elements = await readdir(path.join(source, 'island-elements'));
    await Promise.all(
      [
        'vulcan.vproj',
        'island-specifications/wilderness-island.island-specification.json',
        'objects/tree.object.json',
        'objects/wildflower.object.json',
        'objects/loose-rock.object.json',
        'objects/giant-stone.object.json',
        'objects/loose-stone.object.json',
        'objects/wild-bush.object.json',
        'entities/foraging-spot.entity.json',
        'entities/suzanne.entity.json',
        'tilesets/villagetileset.vts',
        'tilesets/island-scenery.vts',
        'assets/VillageTileset.aseprite',
        'assets/IslandScenery.png',
        ...elements
          .filter((file) => file.endsWith('.json'))
          .map((file) => `island-elements/${file}`),
      ].map((file) => copyFile(path.join(source, file), path.join(projectDir, file))),
    );
    // The test edits a paved segment; the island itself only uses dirt tracks.
    const specificationPath = path.join(
      projectDir,
      'island-specifications/wilderness-island.island-specification.json',
    );
    const specification = JSON.parse(await readFile(specificationPath, 'utf8'));
    specification.intent.requests = specification.intent.requests.filter(
      ({ id }: { id: string }) => id !== 'single_building',
    );
    const toStone = specification.intent.requests
      .find(({ id }: { id: string }) => id === 'trail')
      .placement.roadNetwork.connections.find(({ to }: { to: string }) => to === 'huge_stone');
    Object.assign(toStone, { id: 'stone-road', style: 'base:stone-road' });
    await writeFile(specificationPath, JSON.stringify(specification, null, 2));
    await app.evaluate(
      ({ dialog }, filename) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
      },
      path.join(projectDir, 'vulcan.vproj'),
    );
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Island Archetypes', exact: true }).click();
    await window
      .getByRole('button', { name: 'Add Wilderness Island to favorites' })
      .locator('..')
      .getByText('Wilderness Island', { exact: true })
      .dblclick();
    const canvas = window.locator('.react-flow');
    const node = (id: string) => canvas.locator(`.react-flow__node[data-id="${id}"]`);
    const ridge = node('landform:inland-ridge');
    await ridge.getByText('Inland Ridge', { exact: true }).click();
    await expect(window.getByRole('spinbutton', { name: 'Preferred crest height' })).toHaveValue('10');
    await window.getByRole('button', { name: 'Generate preview', exact: true }).click();
    const preview = window.getByRole('img', { name: 'Candidate terrain, landing, trail and placements' });
    await expect(window.getByRole('combobox', { name: 'Geography view' })).toHaveValue('elevation');
    await expect(window.getByText(/of 5 scenery objects placed/)).toBeVisible();
    await expect(window.getByText('Inland Ridge reaches elevation 10 of its preferred 10.', { exact: true }).first()).toBeVisible();
    const elevation = await preview.evaluate((element: HTMLCanvasElement) => element.toDataURL());
    await window.getByText('Enabled', { exact: true }).click();
    await expect(ridge).toContainText('Ridge · disabled');
    const regenerate = window.getByRole('button', { name: 'Regenerate preview', exact: true });
    await regenerate.click();
    await expect.poll(() => preview.evaluate((element: HTMLCanvasElement) => element.toDataURL())).not.toBe(elevation);
    await window.getByText('Enabled', { exact: true }).click();
    await regenerate.click();
    await expect.poll(() => preview.evaluate((element: HTMLCanvasElement) => element.toDataURL())).toBe(elevation);
    await node('forage').click();
    const eastOffset = window.getByRole('spinbutton', { name: 'East offset (tiles)' }).first();
    await expect(eastOffset).toHaveValue('1.75');
    await eastOffset.fill('1.5');
    await expect(window.getByText('Preview is out of date. Regenerate to see your changes.')).toBeVisible();
    await window.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(eastOffset).toHaveValue('1.75');
    await node('trail').getByText('Road Network', { exact: true }).dblclick();
    await expect(node('forage')).toContainText('Forage Hub');
    const stone = node('segment:stone-road');
    await expect(stone).toHaveCount(0);
    const stoneWire = canvas.getByTestId('rf__edge-stone-road');
    await expect(stoneWire).toContainText('Stone Road');
    await stoneWire.press('Enter');
    await expect(window.getByRole('combobox', { name: 'Road style', exact: true })).toHaveValue(
      'base:stone-road',
    );
    await window.getByRole('button', { name: 'Quick layout' }).click();
    await window.getByRole('menuitem', { name: 'Direct from entrance' }).click();
    await expect(canvas.getByTestId('rf__edge-huge_stone/landing')).toHaveCount(1);
    await expect(canvas.getByTestId('rf__edge-landing-track')).toContainText('Game Trail');
    await expect(stoneWire).toHaveCount(0);
    await window.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(stoneWire).toHaveCount(1);
    await window.getByRole('button', { name: 'Quick layout' }).click();
    await window.getByRole('menuitem', { name: 'Visit stops in order' }).click();
    await expect(canvas.getByTestId('rf__edge-forage-2/huge_stone')).toHaveCount(1);
    await expect(stoneWire).toHaveCount(1);
    await window.getByRole('button', { name: 'Quick layout' }).click();
    await window.getByRole('menuitem', { name: 'Via Forage Hub' }).click();
    await expect(canvas.getByTestId('rf__edge-forage/forage-2')).toHaveCount(1);
    await expect(stoneWire).toHaveCount(1);
    await window.getByText('Show road nodes', { exact: true }).click();
    await stone.getByText('Stone Road', { exact: true }).click();
    await expect(window.getByRole('combobox', { name: 'Road style', exact: true })).toHaveValue(
      'base:stone-road',
    );
    await window.getByRole('spinbutton', { name: 'Road width', exact: true }).fill('3');
    await expect(stone).toContainText('3 tiles wide');
    await regenerate.click();
    await expect(
      window.getByText('Forage Hub → huge_stone: road connected.', { exact: true }),
    ).toBeVisible();
    const outbound = canvas.getByTestId('rf__edge-stone-road:to');
    await outbound.press('Enter');
    await outbound.press('Delete');
    await expect(outbound).toHaveCount(0);
    await expect(stone).toBeVisible();
    await window.keyboard.press('Control+z');
    await expect(outbound).toHaveCount(1);
    await window.getByRole('button', { name: 'Save archetype', exact: true }).click();
    await expect(
      window.getByRole('button', { name: 'Save archetype', exact: true }),
    ).toBeDisabled();
    const saved = JSON.parse(
      await readFile(
        path.join(projectDir, 'island-specifications/wilderness-island.island-specification.json'),
        'utf8',
      ),
    );
    expect(
      saved.intent.requests.find(({ id }) => id === 'trail').placement.roadNetwork.connections,
    ).toContainEqual(expect.objectContaining({ id: 'stone-road', width: 3, to: 'huge_stone' }));
    await canvas.locator('.react-flow__pane').click({ button: 'right', position: { x: 16, y: 16 } });
    await window
      .getByRole('dialog', { name: 'Choose graph node' })
      .getByRole('button', { name: 'Dirt Track', exact: true })
      .click();
    await expect(window.getByRole('combobox', { name: 'Road style', exact: true })).toHaveValue(
      'base:dirt-track',
    );
    await window.keyboard.press('Control+z');
    await expect(window.getByRole('button', { name: 'Save archetype', exact: true })).toBeDisabled();
  } finally {
    await app.close();
    await rm(projectDir, { recursive: true, force: true });
  }
});

test('creates intent resources, generates a batch and reloads a curated island candidate', async () => {
  test.setTimeout(60_000);
  const projectDir = await mkdtemp(path.join(tmpdir(), 'vulcanus-island-planning-'));
  const project = path.join(projectDir, 'vulcan.vproj');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const { app, window } = await launchApp([
    `--user-data-dir=${path.join(projectDir, 'electron-profile')}`,
    '--disable-gpu',
  ]);
  try {
    await Promise.all(
      ['objects', 'entities', 'tilesets', 'assets'].map((folder) =>
        mkdir(path.join(projectDir, folder)),
      ),
    );
    await Promise.all(
      [
        'vulcan.vproj',
        'objects/tree.object.json',
        'entities/foraging-spot.entity.json',
        'tilesets/villagetileset.vts',
        'assets/VillageTileset.aseprite',
      ].map((file) => copyFile(path.join(source, file), path.join(projectDir, file))),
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
    const archetypeLayout = window.locator('[data-editor-layout="canvas"]');
    const graphCanvas = archetypeLayout.locator('.react-flow');
    const featureNode = (id: string) => graphCanvas.locator(`.react-flow__node[data-id="${id}"]`);
    await expect(graphCanvas.locator('.react-flow__node')).toHaveCount(6);
    await expect(featureNode('landing')).toContainText('South beach landing');
    await expect(featureNode('forage')).toContainText('3–6');
    await expect(graphCanvas.getByText('Walk 0–18 tiles')).toBeVisible();
    await expect
      .poll(() =>
        graphCanvas.evaluate((element) => {
          const canvas = element.getBoundingClientRect();
          const layout = element.closest('[data-editor-layout="canvas"]')!.getBoundingClientRect();
          return (
            Math.abs(canvas.left - layout.left) <= 1 &&
            Math.abs(canvas.bottom - layout.bottom) <= 1 &&
            [...element.querySelectorAll('.react-flow__node')].every((node) => {
              const rect = node.getBoundingClientRect();
              return (
                rect.width > 0 &&
                rect.left >= canvas.left &&
                rect.top >= canvas.top &&
                rect.right <= canvas.right &&
                rect.bottom <= canvas.bottom
              );
            })
          );
        }),
      )
      .toBe(true);
    await expect(
      archetypeLayout
        .getByRole('banner', { name: 'Document header' })
        .getByRole('button', { name: 'Save archetype' }),
    ).toBeVisible();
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
    await expect(window.getByText('Shallows', { exact: true })).toBeVisible();
    const geographyView = window.getByRole('combobox', { name: 'Geography view' });
    await geographyView.selectOption('elevation');
    await expect
      .poll(() => draftPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .not.toBe(initialPreview);
    await geographyView.selectOption('surface');
    await expect
      .poll(() => draftPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .toBe(initialPreview);
    await featureNode('landing').getByText('South beach landing').click();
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
    await window.getByRole('button', { name: 'Add feature', exact: true }).click();
    const picker = window.getByRole('dialog', { name: 'Choose graph node' });
    await picker.getByRole('button', { name: 'Wild bush', exact: true }).click();
    await expect(featureNode('wilderness-bush')).toBeVisible();
    await expect(window.getByRole('combobox', { name: 'Distribution type' })).toBeVisible();
    const landPin = (await featureNode('landing')
      .getByLabel('South beach landing feature output')
      .boundingBox())!;
    const bushPin = (await featureNode('wilderness-bush')
      .getByLabel('Wild bush Reachable from input')
      .boundingBox())!;
    await window.mouse.move(landPin.x + landPin.width / 2, landPin.y + landPin.height / 2);
    await window.mouse.down();
    await window.mouse.move(bushPin.x + bushPin.width / 2, bushPin.y + bushPin.height / 2, {
      steps: 14,
    });
    await window.mouse.up();
    await expect(graphCanvas.getByText('Walkable', { exact: true })).toBeVisible();
    const bushConnection = graphCanvas.getByTestId(
      'rf__edge-wilderness-bush/rule/walk-from-landing',
    );
    await bushConnection.press('Enter');
    await bushConnection.press('Delete');
    await expect(bushConnection).toHaveCount(0);
    await expect(graphCanvas.getByText('Walk 0–18 tiles')).toBeVisible();
    await expect(featureNode('wilderness-bush')).toBeVisible();
    await featureNode('wilderness-bush').getByText('Wild bush', { exact: true }).click();
    await window.keyboard.press('Delete');
    await expect(featureNode('wilderness-bush')).toHaveCount(0);
    await save.click();
    await expect(save).toBeDisabled();
    await featureNode('landing').getByText('South beach landing').click();
    await window.keyboard.press('Backspace');
    await expect(featureNode('landing')).toHaveCount(0);
    await expect(graphCanvas.getByTestId('rf__edge-trail/from')).toHaveCount(0);
    await expect(graphCanvas.getByText('Walk 0–18 tiles')).toHaveCount(0);
    await expect(graphCanvas.getByTestId('rf__edge-trail/to')).toBeVisible();
    await window.keyboard.press('Control+z');
    await expect(featureNode('landing')).toBeVisible();
    await expect(graphCanvas.getByText('Walk 0–18 tiles')).toBeVisible();
    await window.keyboard.press('Control+y');
    await expect(featureNode('landing')).toHaveCount(0);
    await window.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(featureNode('landing')).toBeVisible();
    const trailStart = graphCanvas.getByTestId('rf__edge-trail/from');
    await trailStart.press('Enter');
    await window.getByRole('button', { name: 'Delete selection', exact: true }).click();
    await expect(trailStart).toHaveCount(0);
    await expect(graphCanvas.getByTestId('rf__edge-trail/to')).toBeVisible();
    await save.click();
    await expect(window.getByRole('alert')).toContainText('intent.requests[2].placement.from');
    await featureNode('trail').getByText('Dirt trail').click();
    await window.getByRole('combobox', { name: 'From request' }).selectOption('landing');
    await expect(trailStart).toBeVisible();
    await featureNode('trail').getByText('Dirt trail').dblclick();
    await expect(graphCanvas.getByTestId('rf__edge-forage/landing')).toHaveCount(1);
    await window.getByRole('button', { name: 'Add site anchor', exact: true }).click();
    const secondSpot = featureNode('forage-2');
    await expect(secondSpot).toBeVisible();
    const roadFrom = (await featureNode('forage')
      .getByLabel('Foraging spot road output')
      .boundingBox())!;
    const roadTo = (await secondSpot.getByLabel('Foraging spot 2 road input').boundingBox())!;
    await window.mouse.move(roadFrom.x + roadFrom.width / 2, roadFrom.y + roadFrom.height / 2);
    await window.mouse.down();
    await window.mouse.move(roadTo.x + roadTo.width / 2, roadTo.y + roadTo.height / 2, {
      steps: 16,
    });
    await window.mouse.up();
    const road = graphCanvas.getByTestId('rf__edge-forage/forage-2');
    await expect(road).toHaveCount(1);
    await previewSeed.fill('42');
    await regenerate.click();
    await expect(
      window.getByText('forage → forage-2: road connected.', { exact: true }),
    ).toBeVisible();
    const highlighted = await draftPreview.evaluate((canvas: HTMLCanvasElement) =>
      canvas.toDataURL(),
    );
    await featureNode('forage').getByText('Foraging spot', { exact: true }).click();
    await expect
      .poll(() => draftPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .not.toBe(highlighted);
    await road.press('Enter');
    await expect
      .poll(() => draftPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .toBe(highlighted);
    await save.click();
    await expect(save).toBeDisabled();
    const savedRoad = JSON.parse(await readFile(specificationFile, 'utf8')).intent.requests.find(
      ({ id }) => id === 'trail',
    ).placement.roadNetwork;
    expect(savedRoad.connections).toContainEqual({ from: 'forage', to: 'forage-2' });
    await road.press('Enter');
    await road.press('Delete');
    await expect(road).toHaveCount(0);
    await expect(secondSpot).toBeVisible();
    await window.keyboard.press('Control+z');
    await expect(road).toHaveCount(1);
    await window.keyboard.press('Control+y');
    await expect(road).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(road).toHaveCount(1);
    await featureNode('forage').getByText('Foraging spot', { exact: true }).click();
    await window.getByRole('button', { name: 'Delete selection', exact: true }).click();
    await expect(featureNode('forage')).toHaveCount(0);
    await expect(road).toHaveCount(0);
    await expect(secondSpot).toBeVisible();
    await window.keyboard.press('Control+z');
    await expect(featureNode('forage')).toBeVisible();
    await expect(road).toHaveCount(1);
    await window.keyboard.press('Control+z');
    await expect(road).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(secondSpot).toHaveCount(0);
    await window.getByRole('button', { name: 'Back to island composition', exact: true }).click();
    await window.getByRole('button', { name: 'Attributes', exact: true }).click();
    await resourceName.fill('Wilderness Coast');
    await save.click();
    await expect(save).toBeDisabled();
    await expect(
      window.getByRole('button', { name: 'Add Wilderness Coast to favorites' }),
    ).toBeVisible();
    const specification = JSON.parse(await readFile(specificationFile, 'utf8'));
    expect(specification).toMatchObject({ id: 'base:wilderness-island', name: 'Wilderness Coast' });
    expect(specification.intent.requests.map(({ id }) => id)).not.toContain('wilderness-bush');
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
    await window.getByRole('button', { name: 'Bake to Map', exact: true }).click();
    const bakeDialog = window.getByRole('dialog', { name: 'Bake island to map' });
    await expect(bakeDialog.getByLabel('Base tileset')).toHaveValue('base:villagetileset');
    await expect(bakeDialog.getByLabel('Dirt roads')).toHaveValue('dirt');
    await bakeDialog.getByRole('button', { name: 'Bake and open map', exact: true }).click();
    await expect(
      window.getByRole('heading', { name: 'Wilderness Coast Seed 42', exact: true }),
    ).toBeVisible();
    const baked = JSON.parse(
      await readFile(path.join(projectDir, 'maps', 'wilderness-coast-seed-42.vmap'), 'utf8'),
    );
    expect(baked).toMatchObject({ width: 48, height: 36, baseTilesetId: 'base:villagetileset' });
    expect(baked.layers.find(({ kind }) => kind === 'terrain').terrainPalette).toContain('dirt');
    expect(baked.layers.find(({ kind }) => kind === 'object').objectInstances[0].objectId).toBe(
      'base:tree',
    );
    expect(baked.entities.some(({ typeId }) => typeId === 'base:foraging-spot')).toBe(true);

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
    await featureNode('forage').getByText('Shore forage').click();
    await expect(window.getByRole('combobox', { name: 'Preferred ground' })).toHaveValue('grass');
    const forageRequest = window.getByRole('spinbutton', { name: 'Minimum' });
    for (const minimum of await forageRequest.all()) {
      await minimum.fill('5');
    }
    for (const maximum of await window.getByRole('spinbutton', { name: 'Maximum' }).all()) {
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
    await expect(window.getByRole('combobox', { name: 'Style', exact: true })).toHaveCount(0);
    await window.getByRole('button', { name: 'Revert edits', exact: true }).click();
    await featureNode('trail').getByText('Dirt trail', { exact: false }).click();
    await expect(window.getByRole('combobox', { name: 'Style', exact: true })).toHaveCount(3);
    await window.getByRole('button', { name: 'Generation settings', exact: true }).click();
    await expect(window.locator('.react-flow__node')).toHaveCount(10);
    const pane = graphCanvas.locator('.react-flow__pane');
    await pane.click({ button: 'right', position: { x: 90, y: 70 } });
    await picker.getByRole('button', { name: 'Noise field' }).click();
    await expect(window.locator('.react-flow__node')).toHaveCount(11);
    const viewport = graphCanvas.locator('.react-flow__viewport');
    const transform = await viewport.evaluate((element) => getComputedStyle(element).transform);
    await window.locator('.react-flow__node[data-id="geography"]').click({ timeout: 5000 });
    await expect(viewport).toHaveCSS('transform', transform);
    await window
      .getByRole('combobox', { name: 'Coast field', exact: true })
      .selectOption({ label: 'Noise field 2 · 6 tiles' });
    const dragPinToPane = async (name: string, x: number, y: number) => {
      const pin = (await graphCanvas.getByLabel(name, { exact: true }).boundingBox())!;
      const canvas = (await graphCanvas.boundingBox())!;
      await window.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
      await window.mouse.down();
      await window.mouse.move(canvas.x + x, canvas.y + y, { steps: 15 });
      await window.mouse.up();
      await expect(picker).toBeVisible();
    };
    await dragPinToPane('Plan connections Anchors input', 115, 155);
    await expect(picker.getByRole('button', { name: 'Texture field' })).toHaveCount(0);
    await picker.getByRole('button', { name: /^Plan site: .*forage/ }).click();
    await expect(window.getByRole('combobox', { name: 'Site request' })).toHaveValue('forage');
    await dragPinToPane('Plan site request Density field input', 335, 70);
    await expect(picker.getByRole('button', { name: 'Noise field' })).toBeVisible();
    const chooseTexture = window.waitForEvent('filechooser');
    await picker.getByRole('button', { name: 'Texture field' }).click();
    const png = await window.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 4;
      const context = canvas.getContext('2d')!;
      context.fillRect(0, 0, 4, 4);
      return canvas.toDataURL().split(',')[1];
    });
    await (
      await chooseTexture
    ).setFiles({
      name: 'forage-density.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
    await expect(graphCanvas.locator('.react-flow__node')).toHaveCount(13);
    const textureCard = graphCanvas.locator('.react-flow__node').filter({ hasText: 'forage-density.png' });
    const textureId = await textureCard.getAttribute('data-id');
    const densityWire = graphCanvas.locator('.react-flow__edge[data-testid$="/density"]');
    await expect(densityWire).toHaveCount(1);
    await densityWire.press('Enter');
    await densityWire.press('Delete');
    await expect(densityWire).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(densityWire).toHaveCount(1);
    await window.keyboard.press('Control+Shift+z');
    await expect(densityWire).toHaveCount(0);
    const textureNode = graphCanvas.locator(`.react-flow__node[data-id="${textureId}"]`);
    await textureNode.click();
    await window.keyboard.press('Delete');
    await expect(textureNode).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await expect(textureNode).toHaveCount(1);
    await window.keyboard.press('Control+Shift+z');
    await expect(textureNode).toHaveCount(0);
    await window.keyboard.press('Control+z');
    await window.keyboard.press('Control+z');
    await expect(densityWire).toHaveCount(1);
    await window.getByRole('button', { name: 'Back to island composition' }).click();
    await window.getByRole('button', { name: 'Edit trail mask' }).click();
    await window.getByRole('button', { name: 'Create trail graph' }).click();
    await expect(window.locator('.react-flow__node')).toHaveCount(5);
    await regenerate.click();
    const graphOutput = window.getByRole('combobox', { name: 'Graph preview output' });
    await expect(graphOutput).toHaveValue('map');
    const noiseMap = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await graphOutput.selectOption('routes');
    await expect(window.getByText(/Teal · \d+ walking routes/)).toBeVisible();
    await graphOutput.selectOption('mask');
    const maskPreview = window.getByRole('img', { name: 'Trail graph mask' });
    await expect(maskPreview).toBeVisible();
    const noiseMask = await maskPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await window.getByLabel('Texture mask file').setInputFiles({
      name: 'black-mask.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
    await expect(window.locator('.react-flow__node')).toHaveCount(6);
    await window.locator('.react-flow__node').filter({ hasText: 'Paint dirt' }).click();
    await window
      .getByRole('combobox', { name: 'Mask source' })
      .selectOption({ label: 'black-mask.png' });
    await regenerate.click();
    await expect
      .poll(() => maskPreview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .not.toBe(noiseMask);
    await graphOutput.selectOption('map');
    await expect
      .poll(() => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()))
      .not.toBe(noiseMap);
    await window.getByRole('button', { name: 'Save archetype' }).click();
    await expect(window.getByRole('button', { name: 'Save archetype' })).toBeDisabled();
    const savedIntent = JSON.parse(await readFile(specificationFile, 'utf8')).intent;
    expect(savedIntent.generationGraph.nodes).toHaveLength(13);
    const site = savedIntent.generationGraph.nodes.find(({ kind }) => kind === 'site');
    const texture = savedIntent.generationGraph.nodes.find(({ kind }) => kind === 'texture');
    expect(savedIntent.generationGraph.edges).toContainEqual({
      from: texture.id,
      to: site.id,
      input: 'density',
    });
    expect(savedIntent.generationGraph.edges).toContainEqual({
      from: site.id,
      to: 'connections',
      input: 'sites',
    });
    expect(
      savedIntent.generationGraph.edges.find(
        ({ input, to }) => input === 'field' && to === 'geography',
      ).from,
    ).not.toBe('coast');
    const savedGraph = savedIntent.trailGraph;
    const maskSource = savedGraph.edges.find(({ input }) => input === 'mask').from;
    expect(savedGraph.nodes.find(({ id }) => id === maskSource).mask.name).toBe('black-mask.png');
    await showElements();
    await openResource('Shore forage');
    await expect(resourceName).toHaveValue('Shore forage');
  } finally {
    if (process.env.VULCANUS_E2E_VISIBLE === '1') {
      window.once('dialog', (dialog) => void dialog.accept());
    }
    await app.close();
    await rm(projectDir, { recursive: true, force: true });
  }
});
