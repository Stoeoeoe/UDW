// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setKitManifestEntry, setPieceStretch, updateKitManifest } from './kitManifest';

describe('setting how a kit piece stretches', () => {
  let project: string;
  const manifestPath = 'kit/manifest.json';
  const read = async () => fs.readFile(path.join(project, manifestPath), 'utf8');
  beforeEach(async () => {
    project = await fs.mkdtemp(path.join(os.tmpdir(), 'vulcanus-manifest-'));
    await fs.mkdir(path.join(project, 'kit'));
    const manifest = { version: 1, geometry: [
      { id: 'test_frame', boxes: [{ material: 'test:stone', min: [-0.5, 0, 0], max: [0.5, 2, 0.125] }] },
      { id: 'test_wall', material: 'test:plaster' },
    ] };
    await fs.writeFile(path.join(project, manifestPath), JSON.stringify(manifest, null, 2).replace(/\n/g, '\r\n') + '\r\n');
  });
  afterEach(async () => {
    await fs.rm(project, { recursive: true, force: true });
  });

  it('writes the spans onto the piece in the line endings the manifest had, and drops them again', async () => {
    await setPieceStretch(project, manifestPath, 'test_frame', { x: [-4, 4], y: [2, 30] });
    const text = await read();
    expect(text.split('\n').every((line) => line === '' || line.endsWith('\r'))).toBe(true);
    expect(JSON.parse(text).geometry[0].stretch).toEqual({ x: [-4, 4], y: [2, 30] });
    await setPieceStretch(project, manifestPath, 'test_frame', { y: [2, 30] });
    expect(JSON.parse(await read()).geometry[0].stretch).toEqual({ y: [2, 30] });
    await setPieceStretch(project, manifestPath, 'test_frame', {});
    expect(JSON.parse(await read()).geometry[0]).not.toHaveProperty('stretch');
  });

  it('refuses a piece not made of boxes and a span running backwards, writing nothing', async () => {
    const before = await read();
    await expect(setPieceStretch(project, manifestPath, 'test_wall', { x: [-4, 4] })).rejects.toThrow(
      'kit/manifest.json has no piece test_wall made of boxes.');
    await expect(setPieceStretch(project, manifestPath, 'test_frame', { x: [4, -4] })).rejects.toThrow(
      'A stretch span runs from low to high, across (x) or up (y).');
    expect(await read()).toBe(before);
  });

  it('preserves sprite and profile edits when Blender updates the same manifest', async () => {
    const file = path.join(project, manifestPath);
    await fs.mkdir(path.join(project, 'kit', 'details'));
    await fs.copyFile(path.resolve(__dirname,
      '../../../../Assets/Vulcan/0204project/assets/kits/atlantean/details/vent_arch.png'),
    path.join(project, 'kit', 'details', 'vent_arch.png'));
    const sprite = { id: 'vent_arch', category: 'ornament', file: 'details/vent_arch.png', placement: 'wall',
      pixels: [16, 16], anchorPixels: [8, 16], sizeTiles: [1, 1], filter: 'nearest' };
    const profile = { id: 'ridge', points: [[-1, 0], [0, 1], [1, 0]] };
    await Promise.all([
      setKitManifestEntry(project, manifestPath, 'sprites', sprite.id, sprite, true),
      setKitManifestEntry(project, manifestPath, 'profileOverrides', profile.id, profile, true),
      updateKitManifest(file, (manifest) => { manifest.profiles = [{ ...profile, points: [[-1, 0], [1, 0]] }]; }),
    ]);
    expect(JSON.parse(await read())).toMatchObject({ sprites: [sprite], profileOverrides: [profile],
      profiles: [{ id: 'ridge', points: [[-1, 0], [1, 0]] }] });
    await setKitManifestEntry(project, manifestPath, 'profileOverrides', profile.id, null, false);
    expect(JSON.parse(await read())).toMatchObject({ profileOverrides: [], profiles: [{ id: 'ridge' }] });
  });
});
