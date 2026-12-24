import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

const blenderRoot = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
const blender = existsSync(blenderRoot)
  ? readdirSync(blenderRoot).map((folder) => path.join(blenderRoot, folder, 'blender.exe')).filter(existsSync).at(-1)
  : undefined;

// Lists the library's material assets, the asset libraries in Blender's preferences and whether Vulcanus's add-on is
// enabled with its painting operator, as one JSON line.
const inspect = `
import bpy, json
print('INSPECT ' + json.dumps({
  'materials': {m.name: {'asset': bool(m.asset_data), 'description': m.asset_data and m.asset_data.description,
    'packed': bool(m.node_tree.nodes['Image Texture'].image.packed_file)} for m in bpy.data.materials},
  'libraries': [l.path for l in bpy.context.preferences.filepaths.asset_libraries],
  'addon': 'vulcanus_pieces' in bpy.context.preferences.addons,
  'painting': hasattr(bpy.types, 'OBJECT_OT_vulcanus_prepare_painting'),
}))
`;

test('writes the saved material library as a Blender asset library and registers it', async () => {
  test.skip(!blender, 'Blender is not installed.');
  test.setTimeout(180_000);
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  await mkdir(path.join(project, 'assets/kits'), { recursive: true });
  for (const folder of ['Architecture', 'materials', 'assets/kits/mediterranean'])
    await cp(path.join(source, folder), path.join(project, folder), { recursive: true });
  await copyFile(path.join(source, 'vulcan.vproj'), path.join(project, 'vulcan.vproj'));
  // Blender reads and writes its preferences and add-ons here instead of the user's own.
  const config = test.info().outputPath('blender-config');
  const scripts = test.info().outputPath('blender-scripts');
  await mkdir(config, { recursive: true });
  await mkdir(scripts, { recursive: true });
  process.env.BLENDER_USER_CONFIG = config;
  process.env.BLENDER_USER_SCRIPTS = scripts;

  const { app, window } = await launchApp([
    `--user-data-dir=${test.info().outputPath('profile')}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Materials', exact: true }).click();
    await window.getByText('Timber', { exact: true }).first().dblclick();
    await window.getByRole('button', { name: 'Update Blender library' }).click();
    await expect(window.getByText('Updated materials/blender~/materials.blend.')).toBeVisible({ timeout: 120_000 });
  } finally {
    await app.close();
  }

  const library = path.join(project, 'materials/blender~');
  const script = test.info().outputPath('inspect.py');
  await writeFile(script, inspect);
  const output = execFileSync(blender!, ['-b', path.join(library, 'materials.blend'), '--python-exit-code', '1',
    '--python', script], { env: { ...process.env, BLENDER_USER_CONFIG: config, BLENDER_USER_SCRIPTS: scripts }, encoding: 'utf8' });
  const { materials, libraries, addon, painting } = JSON.parse(output.split('\n').find((line) => line.startsWith('INSPECT '))!.slice(8));
  const files = (await readdir(path.join(project, 'Architecture'), { recursive: true })).filter((file) => file.endsWith('.material.json'));
  expect(Object.keys(materials)).toHaveLength(files.length);
  expect(materials['base:timber']).toEqual({ asset: true, description: 'Timber', packed: true });
  expect(libraries.map((entry: string) => path.resolve(entry))).toContain(path.resolve(library));
  expect({ addon, painting }).toEqual({ addon: true, painting: true });
  expect(existsSync(path.join(scripts, 'addons/vulcanus_pieces.py'))).toBe(true);
  const catalogs = await readFile(path.join(library, 'blender_assets.cats.txt'), 'utf8');
  for (const category of ['Roof', 'Wall', 'Floor', 'Structure', 'Ornament']) expect(catalogs).toContain(`:${category}:`);
});
