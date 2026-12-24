import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appDir, launchApp } from './helpers.js';

const blenderRoot = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
const blender = existsSync(blenderRoot)
  ? readdirSync(blenderRoot).map((folder) => path.join(blenderRoot, folder, 'blender.exe')).filter(existsSync).at(-1)
  : undefined;

// Halves the timber beam's height and saves, as an author would in Blender.
const thinnerBeam = `
import bpy
beam = bpy.data.objects['timber_beam']
beam.scale.z *= 0.5
bpy.ops.wm.save_mainfile()
`;

test("exports a kit's pieces when its Blender file is saved", async () => {
  test.skip(!blender, 'Blender is not installed.');
  test.setTimeout(180_000);
  const project = test.info().outputPath('project');
  const source = path.resolve(appDir, '../../../Assets/Vulcan/0204project');
  await mkdir(path.join(project, 'assets/kits'), { recursive: true });
  for (const folder of ['Architecture', 'materials', 'assets/kits/mediterranean'])
    await cp(path.join(source, folder), path.join(project, folder), { recursive: true });
  await copyFile(path.join(source, 'vulcan.vproj'), path.join(project, 'vulcan.vproj'));
  const manifestPath = path.join(project, 'assets/kits/mediterranean/manifest.json');
  const beamHeight = async () => {
    const { geometry } = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      geometry: { id: string; sizeTiles: number[] }[];
    };
    return geometry.find(({ id }) => id === 'timber_beam')!.sizeTiles[1];
  };
  const before = await beamHeight();

  const { app, window } = await launchApp([
    `--user-data-dir=${test.info().outputPath('profile')}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]);
  try {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
    }, path.join(project, 'vulcan.vproj'));
    await window.getByRole('heading', { name: 'Open Project', exact: true }).click();
    await window.getByRole('button', { name: 'Choose editor' }).click();
    await window.getByRole('button', { name: 'Kits', exact: true }).click();
    await window.getByText('Mediterranean', { exact: true }).first().dblclick();
    await expect(window.getByRole('button', { name: 'Open in Blender' })).toBeVisible({ timeout: 60_000 });

    const script = test.info().outputPath('thinner-beam.py');
    await writeFile(script, thinnerBeam);
    execFileSync(blender!, ['-b', path.join(project, 'assets/kits/mediterranean/blender~/pieces.blend'),
      '--factory-startup', '--python-exit-code', '1', '--python', script]);

    await expect(window.getByText('Exported 45 pieces from Blender.')).toBeVisible({ timeout: 90_000 });
    expect(await beamHeight()).toBeCloseTo(before / 2, 5);
    await expect(window.getByRole('alert')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
