// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findProjectFiles, moveProjectFiles, readProjectDocuments } from './projectFiles';

describe('files anywhere in a project', () => {
  let project: string;
  const write = async (file: string, text = '{}') => {
    await fs.mkdir(path.dirname(path.join(project, file)), { recursive: true });
    await fs.writeFile(path.join(project, file), text);
  };
  const all = async () => (await fs.readdir(project, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(project, path.join(entry.parentPath, entry.name)).replace(/\\/g, '/')).sort();
  beforeEach(async () => {
    project = await fs.mkdtemp(path.join(os.tmpdir(), 'vulcanus-files-'));
  });
  afterEach(async () => {
    await fs.rm(project, { recursive: true, force: true });
  });

  it('finds a type in every folder but bakes and the folders Unity skips', async () => {
    for (const file of ['b.shop.json', 'Market/a.shop.json', 'Market/a.shop.json.meta', 'Market/x.vitm',
      'maps/baked/c.shop.json', 'art~/d.shop.json', '.git/e.shop.json']) await write(file);
    expect(await findProjectFiles(project, '.shop.json')).toEqual(['Market/a.shop.json', 'b.shop.json']);
  });

  it('names the file that is not valid JSON', async () => {
    await write('Market/a.shop.json', '{');
    await expect(readProjectDocuments(project, '.shop.json')).rejects.toThrow('Market/a.shop.json is not valid JSON');
  });

  it('moves files with their .meta, and back again', async () => {
    await write('shops/a.shop.json');
    await write('shops/a.shop.json.meta', 'guid: 1');
    const before = await all();
    await moveProjectFiles(project, [{ from: 'shops/a.shop.json', to: 'Market/Stalls/a.shop.json' }]);
    expect(await all()).toEqual(['Market/Stalls/a.shop.json', 'Market/Stalls/a.shop.json.meta']);
    await moveProjectFiles(project, [{ from: 'Market/Stalls/a.shop.json', to: 'shops/a.shop.json' }]);
    expect(await all()).toEqual(before);
  });

  it('moves a folder with everything in it', async () => {
    await write('Market/a.shop.json');
    await write('Market.meta', 'guid: 2');
    await moveProjectFiles(project, [{ from: 'Market', to: 'Village/Market' }]);
    expect(await all()).toEqual(['Village/Market.meta', 'Village/Market/a.shop.json']);
  });

  it('refuses to overwrite, to leave the project, and to move a missing file, changing nothing', async () => {
    for (const file of ['a.shop.json', 'b.shop.json', 'Market/a.shop.json']) await write(file, file);
    const before = await all();
    const first = { from: 'b.shop.json', to: 'Market/b.shop.json' };
    await expect(moveProjectFiles(project, [first, { from: 'a.shop.json', to: 'Market/a.shop.json' }])).rejects.toThrow('already exists');
    await expect(moveProjectFiles(project, [first, { from: 'a.shop.json', to: '../a.shop.json' }])).rejects.toThrow('outside the project');
    await expect(moveProjectFiles(project, [first, { from: 'c.shop.json', to: 'Market/c.shop.json' }])).rejects.toThrow('does not exist');
    await expect(moveProjectFiles(project, [first, { from: 'a.shop.json', to: 'Market/b.shop.json' }])).rejects.toThrow('already exists');
    expect(await all()).toEqual(before);
    await moveProjectFiles(project, [{ from: 'c.i18n.json', to: 'Market/c.i18n.json', optional: true }]);
    expect(await all()).toEqual(before);
  });

  it('takes earlier moves back when a later one fails', async () => {
    await write('a.shop.json');
    await write('b.shop.json');
    await write('blocked');
    const before = await all();
    await expect(moveProjectFiles(project, [
      { from: 'a.shop.json', to: 'Market/a.shop.json' }, { from: 'b.shop.json', to: 'blocked/b.shop.json' },
    ])).rejects.toThrow();
    expect(await all()).toEqual(before);
  });
});
