import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test('renders the terrace house and reopens a moved entrance with its original ID', async () => {
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  for (const folder of ['assets/kits', 'buildings', 'kits'])
    await mkdir(path.join(project, folder), { recursive: true });
  await cp(
    path.join(source, 'assets/kits/mediterranean'),
    path.join(project, 'assets/kits/mediterranean'),
    { recursive: true },
  );
  const buildingPath = 'buildings/terrace-house.building.json';
  for (const filename of ['vulcan.vproj', 'kits/mediterranean.kit.json', buildingPath])
    await copyFile(path.join(source, filename), path.join(project, filename));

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
    // The 6-tile shell should have a visible margin on both sides in the game projection.
    await expect
      .poll(() =>
        window.getByLabel('Game camera preview').evaluate((canvas: HTMLCanvasElement) => {
          const { width, height } = canvas;
          const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
          let left = width;
          let right = -1;
          for (let i = 3; i < pixels.length; i += 4) {
            if (!pixels[i]) continue;
            const x = ((i - 3) / 4) % width;
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
          return left >= 12 && width - 1 - right >= 12 && Math.abs(left - (width - 1 - right)) <= 2;
        }),
      )
      .toBe(true);
    const before = await readPreview();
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
    expect(await orbit.screenshot()).not.toEqual(withRoof);
    await window.getByRole('button', { name: 'Game camera', exact: true }).click();
    await expect.poll(readPreview).toBe(before);
    await window.getByRole('button', { name: 'Door (D)', exact: true }).click();
    const plan = window.getByLabel('Building plan');
    const tile = await plan.evaluate((element: HTMLCanvasElement) => element.width / 6);
    await plan.click({ position: { x: tile * 2.5, y: tile * 4.5 } });
    await expect
      .poll(async () => {
        const after = await readPreview();
        return after !== '' && after !== before;
      })
      .toBe(true);
    const movedDoor = await readPreview();
    await window.getByRole('button', { name: 'Window (N)', exact: true }).click();
    await plan.click({ position: { x: tile * 4.5, y: tile * 4.5 } });
    await expect
      .poll(async () => {
        const preview = await readPreview();
        return preview !== '' && preview !== movedDoor;
      })
      .toBe(true);
    savedPreview = await readPreview();
    await window.keyboard.press('Control+s');
    await expect
      .poll(
        async () =>
          JSON.parse(await readFile(path.join(project, buildingPath), 'utf8')).floors[0].openings,
      )
      .toEqual([
        { id: 'entrance', kind: 'door', x: 2, y: 4 },
        { id: 'window-1', kind: 'window', size: 'medium', x: 4, y: 4 },
      ]);
  } finally {
    await editor.app.close();
  }
  const reopened = await launch('reopen-profile');
  try {
    const readPreview = await openHouse(reopened);
    await expect.poll(readPreview).toBe(savedPreview);
  } finally {
    await reopened.app.close();
  }
});
