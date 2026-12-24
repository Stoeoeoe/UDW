import { expect, test } from '@playwright/test';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';
import type { Building } from '../../src/types/building';

test('edits the wing house plan and the courtyard walls in the building editor', async ({}, info) => {
  test.setTimeout(90_000);
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const project = info.outputPath('project');
  for (const folder of ['assets/kits', 'maps'])
    await mkdir(path.join(project, folder), { recursive: true });
  const house = 'Architecture/Mediterranean/terrace-house-wing.building.json';
  // A poll can catch the file while the save is still writing it.
  const savedHouse = async () => {
    try {
      return JSON.parse(await readFile(path.join(project, house), 'utf8'));
    } catch {
      return undefined;
    }
  };
  for (const filename of [
    'vulcan.vproj', 'Architecture/Mediterranean/mediterranean.kit.json', 'Architecture/Middle Eastern/middle-eastern.kit.json', house,
    'Architecture/Middle Eastern/courtyard-house.building.json', 'Architecture/Mediterranean/chapel.building.json',
  ])
    await cp(path.join(source, filename), path.join(project, filename));
  await cp(path.join(source, 'assets/kits/mediterranean'), path.join(project, 'assets/kits/mediterranean'), {
    recursive: true,
  });
  // A village with the wing house placed, so its baked doors lead in and out.
  await writeFile(path.join(project, 'maps/village.vmap'), JSON.stringify({
    id: 'base:village', name: 'Village', version: 1, width: 24, height: 16, baseTilesetId: '', tilesetRefs: [],
    entities: [], layers: [{
      id: 'buildings', name: 'Buildings', kind: 'building', visible: true, locked: false, opacity: 1, zOrder: 0,
      buildings: [{ id: 'wing', buildingId: 'base:terrace-house-wing', x: 4, y: 6 }],
    }],
  }));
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
    await expect(window.getByText('Exterior · 6 × 2 tiles')).toBeVisible();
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
    await expect(window.getByText('Interior · 10 × 5 tiles')).toBeVisible();
    expect(await orbit.screenshot({ path: info.outputPath('wing-cutaway.png') })).not.toEqual(outside);
    const plan = window.getByLabel('Building plan');
    // The 10 tile wide plan, with three tiles of margin around it.
    const tile = await plan.evaluate((canvas: HTMLCanvasElement) => canvas.width / 16);
    await plan.click({ position: { x: 10.5 * tile, y: 4.5 * tile } });
    const name = window.getByLabel('Name', { exact: true });
    await name.fill('Pantry');
    await name.press('Enter');
    await window.keyboard.press('Control+s');
    await expect.poll(async () => (await savedHouse())?.floors[0].rooms[1].name)
      .toBe('Pantry');

    // Baking creates the interior map from the plan and links the building to it.
    await window.getByRole('button', { name: 'Bake interior', exact: true }).click();
    await expect(window.getByText('Baked the interior into base:terrace-house-wing_interior.')).toBeVisible({ timeout: 30_000 });
    const interior = JSON.parse(await readFile(path.join(project, 'maps/terrace-house-wing_interior.vmap'), 'utf8'));
    expect(interior).toMatchObject({
      floors: [{ id: 'floor_1', name: 'Ground floor' }],
      tilesetRefs: ['base:terrace-house-wing_interior_tiles'],
      metadata: { locationType: 'Indoor' },
    });
    expect(interior.layers.filter(({ id }: { id: string }) => id.startsWith('baked-')).map(({ id }: { id: string }) => id))
      .toEqual(['baked-floor_1-floor', 'baked-floor_1-walls']);
    const exit = interior.locationLinks.find(({ tags }: { tags?: string[] }) => tags?.includes('baked'));
    expect(exit).toMatchObject({ targetMapId: 'base:village', linkType: 'open' });
    const village = JSON.parse(await readFile(path.join(project, 'maps/village.vmap'), 'utf8'));
    expect(village.spatialPrimitives.anchors.map(({ id }: { id: string }) => id)).toContain(exit.targetAnchorId);
    expect(village.locationLinks).toEqual([expect.objectContaining({
      targetMapId: 'base:terrace-house-wing_interior', targetAnchorId: 'baked-door-entrance-arrival',
    })]);
    await window.keyboard.press('Control+s');
    await expect.poll(async () => (await savedHouse())?.interiorMapId)
      .toBe('base:terrace-house-wing_interior');

    const windowCell = { x: 10.5 * tile, y: 5.5 * tile };
    await plan.click({ position: windowCell });
    await expect(window.getByLabel('Size', { exact: true })).toHaveValue('small');
    await window.getByRole('button', { name: 'Delete window', exact: true }).click();
    await window.getByRole('button', { name: 'Window (N)', exact: true }).click();
    await plan.click({ position: windowCell });
    await expect(window.getByLabel('Size', { exact: true })).toHaveValue('medium');
    await window.getByLabel('Size', { exact: true }).selectOption('small');
    await window.keyboard.press('Control+s');
    await expect.poll(async () => {
      const saved = await savedHouse();
      return saved?.floors[0].openings.find(({ x, y }: { x: number; y: number }) => x === 7 && y === 2);
    }).toMatchObject({ id: 'window-1', kind: 'window', size: 'small' });

    await window.getByText('Courtyard House', { exact: true }).first().dblclick();
    await expect(window.getByText('Exterior · 8 × 6 tiles', { exact: true })).toBeVisible();
    // The massing's hole opens the court outside, so the plan's courtyard is not redrawn here.
    await expect(window.getByRole('button', { name: 'Draw courtyard (Y)', exact: true })).toHaveCount(0);
    // The 12 tile wide plan, with three tiles of margin around it.
    const courtTile = await plan.evaluate((canvas: HTMLCanvasElement) => canvas.width / 18);
    const readCourtyard = async (): Promise<Building | null> => {
      const contents = await readFile(path.join(project, 'Architecture/Middle Eastern/courtyard-house.building.json'), 'utf8');
      try {
        return JSON.parse(contents);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return null;
      }
    };
    await window.getByRole('button', { name: 'Window (N)', exact: true }).click();
    await plan.click({ position: { x: 9.5 * courtTile, y: 6.5 * courtTile } });
    await window.getByLabel('Size', { exact: true }).selectOption('small');
    await window.keyboard.press('Control+s');
    await expect.poll(async () => (await readCourtyard())?.floors[0].openings)
      .toContainEqual({ id: 'window-1', kind: 'window', size: 'small', x: 6, y: 3 });
    await window.getByRole('button', { name: '3D orbit', exact: true }).click();
    const courtyardOrbit = window.getByLabel('3D orbit preview');
    const view = (await courtyardOrbit.boundingBox())!;
    const x = view.x + view.width / 2;
    const y = view.y + view.height / 2;
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x, y + view.height / 12, { steps: 6 });
    await window.mouse.up();
    await window.mouse.wheel(0, -650);
    await expect(window.getByText('Saved', { exact: true })).toHaveCount(0);
    await courtyardOrbit.screenshot({ path: info.outputPath('courtyard-orbit.png') });

    const shaderErrors: string[] = [];
    window.on('console', (message) => {
      if (message.type() === 'error' && /THREE\.WebGLProgram/.test(message.text())) shaderErrors.push(message.text());
    });
    await window.getByText('Chapel with Bell Tower', { exact: true }).first().dblclick();
    await expect(window.getByText('Exterior · 11 × 10 tiles', { exact: true })).toBeVisible();
    await window.getByRole('button', { name: 'Exterior', exact: true }).click();
    const chapelMassing = window.getByLabel('Building massing');
    // The 11 tile wide massing, with three tiles of margin around it.
    const massingTile = await chapelMassing.evaluate((canvas: HTMLCanvasElement) => canvas.width / 17);
    await chapelMassing.click({ position: { x: 3.5 * massingTile, y: 7.5 * massingTile } });
    await expect(window.getByLabel('Roof', { exact: true })).toHaveValue('gable-x');
    await chapelMassing.click({ position: { x: 8.5 * massingTile, y: 11.5 * massingTile } });
    await expect(window.getByLabel('Roof rise', { exact: true })).toHaveValue('1.25');
    await expect(window.getByLabel('Wall height', { exact: true })).toHaveValue('5.75');
    await chapelMassing.screenshot({ path: info.outputPath('chapel-massing.png') });
    await window.getByRole('button', { name: 'Interior', exact: true }).click();
    const chapel = window.getByLabel('Game camera preview');
    await expect.poll(() => chapel.evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some(
        (value, index) => index % 4 === 3 && value === 255,
      ),
    )).toBe(true);
    const png = await chapel.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL().split(',')[1]);
    await writeFile(info.outputPath('chapel-game.png'), Buffer.from(png, 'base64'));
    await window.getByRole('button', { name: '3D orbit', exact: true }).click();
    const chapelOrbit = window.getByLabel('3D orbit preview');
    await chapelOrbit.screenshot({ path: info.outputPath('chapel-orbit.png') });
    const chapelBounds = (await chapelOrbit.boundingBox())!;
    const halfTurn = chapelBounds.height / 2;
    const orbitX = chapelBounds.x + (chapelBounds.width - halfTurn) / 2;
    const orbitY = chapelBounds.y + chapelBounds.height / 2;
    // OrbitControls maps a drag of half the canvas height to a half turn.
    await window.mouse.move(orbitX, orbitY);
    await window.mouse.down();
    await window.mouse.move(orbitX + halfTurn, orbitY + chapelBounds.height / 14, { steps: 8 });
    await window.mouse.up();
    await chapelOrbit.screenshot({ path: info.outputPath('chapel-orbit-rear.png') });
    await window.getByRole('button', { name: 'Hide roof', exact: true }).click();
    await expect(window.getByText('Interior · 17 × 21 tiles', { exact: true })).toBeVisible();
    await window.getByLabel('3D orbit preview').screenshot({ path: info.outputPath('chapel-cross-cutaway.png') });
    await window.getByRole('button', { name: 'Paint footprint (F)', exact: true }).click();
    const chapelTile = await plan.evaluate((canvas: HTMLCanvasElement) => canvas.width / 23);
    await plan.click({ position: { x: 5.5 * chapelTile, y: 8.5 * chapelTile } });
    await window.keyboard.press('Control+s');
    await expect.poll(async () => {
      const saved: Building = JSON.parse(await readFile(path.join(project, 'Architecture/Mediterranean/chapel.building.json'), 'utf8'));
      return saved.floors[0].footprint;
    }).toContainEqual({ x: 2, y: 5, width: 1, depth: 1 });
    expect(shaderErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
