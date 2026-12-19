import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';
import { buildingColorFilter } from '../../src/lib/buildings/buildingArt.js';

test('edits the terrace house massing and generates a variant from its saved plan', async () => {
  test.setTimeout(120_000);
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  for (const folder of ['assets/kits', 'buildings', 'kits'])
    await mkdir(path.join(project, folder), { recursive: true });
  await cp(
    path.join(source, 'assets/kits/mediterranean'),
    path.join(project, 'assets/kits/mediterranean'),
    { recursive: true },
  );
  await cp(path.join(source, 'materials'), path.join(project, 'materials'), { recursive: true });
  const buildingPath = 'buildings/terrace-house.building.json';
  const kitPath = 'kits/mediterranean.kit.json';
  for (const filename of ['vulcan.vproj', kitPath, buildingPath])
    await copyFile(path.join(source, filename), path.join(project, filename));
  const originalKit = JSON.parse(await readFile(path.join(project, kitPath), 'utf8'));

  const readSavedHouse = async () => {
    const contents = await readFile(path.join(project, buildingPath), 'utf8');
    try {
      return JSON.parse(contents);
    } catch (error) {
      // The editor can still be writing when a poll reads the file.
      if (!(error instanceof SyntaxError)) throw error;
      return undefined;
    }
  };
  const launch = (profile: string) =>
    launchApp([
      `--user-data-dir=${test.info().outputPath(profile)}`,
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ]);
  const openHouse = async ({ app, window }: Awaited<ReturnType<typeof launchApp>>) => {
    await app.evaluate(
      ({ dialog }, filename) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
      },
      path.join(project, 'vulcan.vproj'),
    );
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Buildings', exact: true }).click();
    await window.getByText('Terrace House', { exact: true }).first().dblclick();
    const preview = window.getByLabel('Game camera preview');
    return () =>
      preview.evaluate((element: HTMLCanvasElement) => {
        const image = element
          .getContext('2d')!
          .getImageData(0, 0, element.width || 1, element.height || 1);
        return image.data.some((_, index) => index % 4 === 3 && image.data[index] !== 0)
          ? element.toDataURL()
          : '';
      });
  };

  const editor = await launch('editing-profile');
  const { window } = editor;
  let savedPreview = '';
  try {
    const readPreview = await openHouse(editor);
    await expect.poll(readPreview).not.toBe('');
    await expect(window.getByText('Exterior · 4 × 2 tiles')).toBeVisible();
    const ridgeWidth = await window.getByLabel('Game camera preview').evaluate(
      (canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const pixels = new Uint32Array(
          canvas.getContext('2d')!.getImageData(0, 0, width, height).data.buffer,
        );
        for (let y = 0; y < height; y++) {
          const opaque = pixels
            .subarray(y * width, (y + 1) * width)
            .filter((pixel) => (pixel >>> 24) === 255);
          if (opaque.length) return opaque.length;
        }
        return 0;
      },
    );
    expect(ridgeWidth).toBeGreaterThan(0);
    expect(ridgeWidth).toBeLessThan(16);
    // The compact shell should have a visible margin on both sides in the game projection.
    await expect
      .poll(() =>
        window.getByLabel('Game camera preview').evaluate((canvas: HTMLCanvasElement) => {
          const { width, height } = canvas;
          const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
          let left = width;
          let right = -1;
          let bottom = -1;
          let shadowBottom = -1;
          for (let i = 3; i < pixels.length; i += 4) {
            if (!pixels[i]) continue;
            const x = ((i - 3) / 4) % width;
            const y = Math.floor((i - 3) / 4 / width);
            if (pixels[i] < 255) {
              shadowBottom = Math.max(shadowBottom, y);
              continue;
            }
            left = Math.min(left, x);
            right = Math.max(right, x);
            bottom = Math.max(bottom, y);
          }
          return left >= 12 && Math.abs(left - (width - 1 - right)) <= 2 && shadowBottom > bottom;
        }),
      )
      .toBe(true);
    // A 32-texel plaster repeat spans 32 native art pixels along a plain row of the front wall.
    const hasNativeRepeat = await window.getByLabel('Game camera preview').evaluate(
      (canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
        const pixels = new Uint32Array(data.buffer);
        for (let y = 0; y < height; y++) {
          const row = pixels.subarray(y * width, (y + 1) * width);
          for (let left = 0; left + 48 <= width; left++) {
            const run = row.subarray(left, left + 16);
            if (new Set(run).size < 3 || run.includes(0)) continue;
            if (
              run.every((pixel, x) => pixel === row[left + x + 32]) &&
              run.some((pixel, x) => pixel !== row[left + x + 31])
            )
              return true;
          }
        }
        return false;
      },
    );
    expect(hasNativeRepeat).toBe(true);
    const before = await readPreview();
    const referenceDoor = await readFile(
      path.join(project, 'assets/kits/mediterranean/details/door_arch.png'),
    );
    const nativeDoor = await window.getByLabel('Game camera preview').evaluate(
      async (canvas: HTMLCanvasElement, { source, filter }) => {
        const bitmap = await createImageBitmap(await (await fetch(source)).blob());
        const reference = document.createElement('canvas');
        reference.width = bitmap.width;
        reference.height = bitmap.height;
        const context = reference.getContext('2d')!;
        context.filter = filter;
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const door = context.getImageData(0, 0, reference.width, reference.height).data;
        const rendered = canvas
          .getContext('2d')!
          .getImageData(0, 0, canvas.width, canvas.height).data;
        const match = (index: number, x: number, y: number) => {
          const pixel = index / 4;
          const row = y + Math.floor(pixel / reference.width);
          const column = x + (pixel % reference.width);
          const offset = 4 * (row * canvas.width + column);
          return [0, 1, 2].every(
            (channel) => Math.abs(door[index + channel] - rendered[offset + channel]) <= 1,
          );
        };
        // The recess shades the door's top and side edges, so compare its unshaded middle.
        const inset = 6;
        const opaque = Array.from(door.keys()).filter((index) => {
          const column = (index / 4) % reference.width;
          const row = Math.floor(index / 4 / reference.width);
          return index % 4 === 0 && door[index + 3] === 255 &&
            column >= inset && column < reference.width - inset && row >= inset;
        });
        for (let y = 0; y <= canvas.height - reference.height; y++)
          for (let x = 0; x <= canvas.width - reference.width; x++)
            if (opaque.every((index) => match(index, x, y))) return true;
        return false;
      },
      {
        source: `data:image/png;base64,${referenceDoor.toString('base64')}`,
        filter: buildingColorFilter(originalKit.appearance.grade),
      },
    );
    expect(nativeDoor).toBe(true);
    await window.getByRole('button', { name: '3D orbit', exact: true }).click();
    const orbit = window.getByLabel('3D orbit preview');
    const initialAngle = await orbit.screenshot();
    const box = (await orbit.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x - Math.min(box.width / 3, 180), y + box.height / 8, { steps: 5 });
    await window.mouse.up();
    expect(await orbit.screenshot()).not.toEqual(initialAngle);
    const withRoof = await orbit.screenshot();
    await window.getByRole('button', { name: 'Hide roof', exact: true }).click();
    await expect(window.getByText('Interior · 6 × 5 tiles')).toBeVisible();
    expect(await orbit.screenshot()).not.toEqual(withRoof);
    await window.getByRole('button', { name: 'Game camera', exact: true }).click();
    await expect.poll(readPreview).toBe(before);
    // The exterior follows the massing: move its entrance and pin another window.
    await window.getByRole('button', { name: 'Exterior', exact: true }).click();
    const massing = window.getByLabel('Building massing');
    // The 4 tile wide massing, with three tiles of margin around it.
    const massingTile = await massing.evaluate((canvas: HTMLCanvasElement) => canvas.width / 10);
    await massing.click({ position: { x: 5.5 * massingTile, y: 4.9 * massingTile } });
    const entranceX = window.getByLabel('X', { exact: true });
    await entranceX.fill('3');
    await entranceX.press('Enter');
    await expect
      .poll(async () => {
        const after = await readPreview();
        return after !== '' && after !== before;
      })
      .toBe(true);
    const movedDoor = await readPreview();
    await window.getByRole('button', { name: 'Window (N)', exact: true }).click();
    await massing.click({ position: { x: 3.1 * massingTile, y: 3.5 * massingTile } });
    await expect
      .poll(async () => {
        const preview = await readPreview();
        return preview !== '' && preview !== movedDoor;
      })
      .toBe(true);
    // The front elevation raises the gable: drag its ridge up one tile.
    const withWindow = await readPreview();
    const elevation = window.getByLabel('Building elevation');
    const [elevationTile, groundY] = await elevation.evaluate((canvas: HTMLCanvasElement) =>
      [canvas.width / 10, canvas.height - canvas.width / 10]);
    await elevation.hover({ position: { x: 5 * elevationTile, y: groundY - 0.5 * elevationTile } });
    const hint = await window.getByText(/^main: wall [\d.]+, roof rise [\d.]+/).textContent();
    const [, head, rise] = /wall ([\d.]+), roof rise ([\d.]+)/.exec(hint!)!.map(Number);
    const elevationBox = (await elevation.boundingBox())!;
    const ridgeY = elevationBox.y + groundY - (head + rise) * elevationTile;
    await window.mouse.move(elevationBox.x + 5 * elevationTile, ridgeY);
    await window.mouse.down();
    await window.mouse.move(elevationBox.x + 5 * elevationTile, ridgeY - elevationTile, { steps: 4 });
    await window.mouse.up();
    await expect
      .poll(async () => {
        const preview = await readPreview();
        return preview !== '' && preview !== withWindow;
      })
      .toBe(true);
    savedPreview = await readPreview();
    await window.keyboard.press('Control+s');
    await expect
      .poll(async () => (await readSavedHouse())?.massing.blocks[0].roof.rise)
      .toBe(rise + 1);
    await expect
      .poll(async () => (await readSavedHouse())?.massing)
      .toMatchObject({
        entrance: { id: 'entrance', x: 3, y: 1, side: 'south' },
        windows: [
          { id: 'front-window', x: 1, y: 1, side: 'south', size: 'small' },
          { id: 'window-2', x: 0, y: 0, side: 'west', size: 'medium' },
        ],
      });
  } finally {
    await editor.app.close();
  }
  const reopened = await launch('reopen-profile');
  let twoStoreyHeight = 0;
  try {
    const readPreview = await openHouse(reopened);
    await expect.poll(readPreview).toBe(savedPreview);
    const { window } = reopened;
    const gamePreview = window.getByLabel('Game camera preview');
    const previewHeight = () => gamePreview.evaluate((canvas: HTMLCanvasElement) => canvas.height);
    const singleStoreyHeight = await previewHeight();
    await window.getByRole('button', { name: 'Add floor', exact: true }).click();
    await window.getByRole('button', { name: 'Exterior', exact: true }).click();
    const massing = window.getByLabel('Building massing');
    const massingTile = await massing.evaluate((canvas: HTMLCanvasElement) => canvas.width / 10);
    await massing.click({ position: { x: 4 * massingTile, y: 3.5 * massingTile } });
    const storeys = window.getByLabel('Storeys', { exact: true });
    await storeys.fill('2');
    await storeys.press('Enter');
    await expect.poll(previewHeight).toBeGreaterThan(singleStoreyHeight);
    twoStoreyHeight = await previewHeight();
    // Variants vary the block width within this range.
    const range = window.getByLabel('Archetype width range', { exact: true });
    await range.fill('3–5');
    await range.press('Enter');
    await window.getByRole('button', { name: 'Interior', exact: true }).click();
    await window.getByRole('button', { name: 'Ground floor', exact: true }).click();
    await window.getByRole('button', { name: 'Stairs up (S)', exact: true }).click();
    const plan = window.getByLabel('Building plan');
    // The 6 tile wide plan, with three tiles of margin around it.
    const tile = await plan.evaluate((canvas: HTMLCanvasElement) => canvas.width / 12);
    await plan.click({ position: { x: 5.5 * tile, y: 6.5 * tile } });
    await window.keyboard.press('Control+s');
    await expect
      .poll(async () => (await readSavedHouse())?.floors[0].stairsUp)
      .toEqual({ x: 2, y: 3 });
    await window.getByRole('button', { name: '3D orbit', exact: true }).click();
    const orbit = window.getByLabel('3D orbit preview');
    await window.getByRole('button', { name: 'Cutaway', exact: true }).click();
    const groundFloor = await orbit.screenshot();
    await window.getByRole('button', { name: 'Floor 2', exact: true }).click();
    expect(await orbit.screenshot()).not.toEqual(groundFloor);
  } finally {
    await reopened.app.close();
  }

  const finished = await launch('finished-profile');
  try {
    const readPreview = await openHouse(finished);
    await expect.poll(readPreview).not.toBe('');
    expect(
      await finished.window.getByLabel('Game camera preview').evaluate(
        (canvas: HTMLCanvasElement) => canvas.height,
      ),
    ).toBe(twoStoreyHeight);
    await expect(finished.window.getByRole('button', { name: 'Floor 2', exact: true })).toBeVisible();

    const source = await readSavedHouse();
    await finished.window.getByRole('button', { name: 'Create Buildings', exact: true }).click();
    await finished.window.getByLabel('Name', { exact: true }).fill('Terrace Variant');
    await finished.window.getByLabel('House archetype').selectOption('base:terrace-house');
    await finished.window.getByLabel('Seed', { exact: true }).fill('42');
    await finished.window.getByRole('button', { name: 'Create Building', exact: true }).click();
    await expect(finished.window.getByRole('heading', { name: 'New Building' })).toHaveCount(0);
    await expect.poll(readPreview).not.toBe('');
    const variant = JSON.parse(
      await readFile(path.join(project, 'buildings/terrace_variant.building.json'), 'utf8'),
    );
    expect(variant).toMatchObject({ id: 'base:terrace_variant' });
    expect(variant.floors).toEqual(source.floors);
    expect(variant.massing.entrance).toEqual(source.massing.entrance);
    expect(variant.massing.blocks[0].width).not.toBe(source.massing.blocks[0].width);
    expect(await readSavedHouse()).toEqual(source);

    const { window } = finished;
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Kits', exact: true }).click();
    await window.getByText('Mediterranean', { exact: true }).first().dblclick();
    await expect(window.getByLabel('Preview house')).toHaveValue('base:terrace-house');
    await expect.poll(readPreview).not.toBe('');
    const originalKitPreview = await readPreview();
    await window.getByRole('button', { name: 'Adornments and weathering' }).click();
    await expect(window.getByRole('group', { name: 'Base moss' }).getByLabel('Placement'))
      .toHaveValue('weathered');
    const weather = window.getByRole('spinbutton', { name: 'Weathering strength' });
    await weather.fill('0');
    await weather.press('Enter');
    await expect.poll(async () => {
      const preview = await readPreview();
      return preview !== '' && preview !== originalKitPreview;
    }).toBe(true);
    await weather.fill(String(originalKit.appearance.adornments.weathering.strength));
    await weather.press('Enter');
    await expect.poll(readPreview).toBe(originalKitPreview);
    await window.getByRole('button', { name: 'Add wall detail' }).click();
    const addedRule = window.getByRole('group', { name: 'Wall detail' });
    await addedRule.getByLabel('Add sprite to pool').selectOption('wall_stain');
    await expect(addedRule.getByText('wall_stain', { exact: true })).toBeVisible();
    await addedRule.getByRole('button', { name: 'Remove rule' }).click();
    await expect.poll(readPreview).toBe(originalKitPreview);
    await window.getByRole('button', { name: 'Adornments and weathering' }).click();
    const sideShadow = window.getByRole('spinbutton', { name: 'Side and reveal shadow width (pixels)' });
    await sideShadow.fill('0');
    await sideShadow.press('Enter');
    await expect.poll(async () => {
      const preview = await readPreview();
      return preview !== '' && preview !== originalKitPreview;
    }).toBe(true);
    await sideShadow.fill(String(originalKit.appearance.shadows.sidePixels));
    await sideShadow.press('Enter');
    await expect.poll(readPreview).toBe(originalKitPreview);
    await window.getByRole('button', { name: 'Finish assets' }).click();
    const gableFill = window.getByLabel('Gable material');
    await gableFill.selectOption('');
    await expect.poll(async () => {
      const preview = await readPreview();
      return preview !== '' && preview !== originalKitPreview;
    }).toBe(true);
    await gableFill.selectOption(originalKit.appearance.pieces.gableFill);
    await expect.poll(readPreview).toBe(originalKitPreview);
    const beamShadow = window.getByRole('spinbutton', { name: 'Beam shadow depth (pixels)' });
    await beamShadow.fill('0');
    await beamShadow.press('Enter');
    await expect.poll(async () => {
      const preview = await readPreview();
      return preview !== '' && preview !== originalKitPreview;
    }).toBe(true);
    await window.keyboard.press('Control+s');
    await expect.poll(async () => {
      const text = await readFile(path.join(project, kitPath), 'utf8');
      try {
        return JSON.parse(text).appearance.shadows.beamPixels;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return undefined;
      }
    }).toBe(0);
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Buildings', exact: true }).click();
    await window.getByText('Terrace House', { exact: true }).first().dblclick();
    await expect.poll(async () => {
      const preview = await readPreview();
      return preview !== '' && preview !== originalKitPreview;
    }).toBe(true);
  } finally {
    await finished.app.close();
  }
});
