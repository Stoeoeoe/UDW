import { expect, test } from '@playwright/test';
import { copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

test("makes the kit's props objects and furnishes a room with them by the kit's rules", async ({}, info) => {
  test.setTimeout(240_000);
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  const project = info.outputPath('project');
  for (const folder of ['assets/kits', 'Architecture/Mediterranean'])
    await mkdir(path.join(project, folder), { recursive: true });
  const house = 'Architecture/Mediterranean/terrace-house-wing.building.json';
  await copyFile(path.join(source, 'vulcan.vproj'), path.join(project, 'vulcan.vproj'));
  // The test sets up its own room kinds.
  const kitFile = 'Architecture/Mediterranean/mediterranean.kit.json';
  const kit = JSON.parse(await readFile(path.join(source, kitFile), 'utf8'));
  delete kit.roomKinds;
  await writeFile(path.join(project, kitFile), JSON.stringify(kit, null, 2));
  const building = JSON.parse(await readFile(path.join(source, house), 'utf8'));
  for (const floor of building.floors) for (const room of floor.rooms) delete room.kind;
  await writeFile(path.join(project, house), JSON.stringify(building, null, 2));
  await cp(path.join(source, 'assets/kits/mediterranean'), path.join(project, 'assets/kits/mediterranean'), {
    recursive: true,
  });
  await cp(path.join(source, 'Architecture'), path.join(project, 'Architecture'), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(project, 'assets/kits/mediterranean/manifest.json'), 'utf8'));
  const kitProps = manifest.sprites.filter(({ placement, category }: { placement: string; category: string }) =>
    placement === 'billboard' && (category === 'furniture' || category === 'clutter'));

  const { app, window } = await launchApp([
    `--user-data-dir=${info.outputPath('profile')}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Kits', exact: true }).click();
    await window.getByText('Mediterranean', { exact: true }).first().dblclick();
    await window.getByRole('button', { name: 'Make prop objects', exact: true }).click();
    await expect(window.getByText(`Made ${kitProps.length} prop objects.`)).toBeVisible({ timeout: 60_000 });

    const objectFiles = async () => (await readdir(path.join(project, 'objects')).catch(() => []))
      .filter((name) => name.endsWith('.object.json'));
    await expect.poll(async () => (await objectFiles()).length).toBe(kitProps.length);
    const objects = await Promise.all((await objectFiles()).map(async (name) =>
      JSON.parse(await readFile(path.join(project, 'objects', name), 'utf8'))));
    const table = objects.find(({ id }) => id === 'base:mediterranean_table');
    expect(table).toMatchObject({ name: 'Table', tilesetId: 'base:mediterranean_props', tags: ['table', 'furniture'] });
    // The 32 Ã— 24 table takes two tiles across and two down.
    expect(new Set(table.tiles.map(({ x }: { x: number }) => x))).toEqual(new Set([0, 1]));
    expect(Math.max(...table.tiles.map(({ y }: { y: number }) => y))).toBe(1);

    // A bedroom gets a bed and a jar or two.
    await window.getByRole('button', { name: 'Rooms', exact: true }).click();
    await window.getByRole('button', { name: 'Add room kind', exact: true }).click();
    const kindName = window.getByLabel('Room kind', { exact: true });
    await kindName.fill('Bedroom');
    await kindName.press('Enter');
    const addRule = window.getByRole('button', { name: 'Add rule', exact: true });
    await addRule.click();
    const tagged = window.getByLabel('Objects tagged', { exact: true });
    await tagged.first().fill('bed');
    await tagged.first().press('Enter');
    await addRule.click();
    await tagged.nth(1).fill('clay_jar');
    await tagged.nth(1).press('Enter');
    const most = window.getByLabel('Most', { exact: true }).nth(1);
    await most.fill('2');
    await most.press('Enter');

    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Buildings', exact: true }).click();
    await window.getByText('Terrace House with Storage Wing', { exact: true }).first().dblclick();
    const plan = window.getByLabel('Building plan');
    // The 10 tile wide plan, with three tiles of margin around it.
    const tile = await plan.evaluate((canvas: HTMLCanvasElement) => canvas.width / 16);
    await plan.click({ position: { x: 4.5 * tile, y: 4.5 * tile } });
    await window.getByLabel('Kind', { exact: true }).selectOption({ label: 'Bedroom' });
    await window.getByRole('button', { name: 'Bake interior', exact: true }).click();
    await expect(window.getByText('Baked the interior into base:terrace-house-wing_interior.')).toBeVisible({ timeout: 60_000 });
    const interior = JSON.parse(await readFile(path.join(project, 'maps/terrace-house-wing_interior.vmap'), 'utf8'));
    const props = interior.layers.find(({ id }: { id: string }) => id === 'baked-floor_1-props');
    expect(props).toMatchObject({ kind: 'object', floor: 'floor_1' });
    const placed = props.objectInstances.map(({ objectId }: { objectId: string }) => objectId);
    expect(placed).toContain('base:mediterranean_bed');
    expect(placed.filter((id: string) => id === 'base:mediterranean_clay_jar').length).toBeGreaterThanOrEqual(1);
    if (process.env.PROPS_OUT) {
      await copyFile(path.join(project, 'assets/props/mediterranean_props.png'), path.join(process.env.PROPS_OUT, 'props.png'));
      await window.getByRole('button', { name: 'Choose editor' }).click();
      await window.getByRole('button', { name: 'Locations', exact: true }).click();
      await window.getByText('Terrace House with Storage Wing interior', { exact: true }).first().dblclick();
      await window.waitForTimeout(3000);
      await window.screenshot({ path: path.join(process.env.PROPS_OUT, 'furnished.png') });
    }
  } finally {
    await app.close();
  }
});
