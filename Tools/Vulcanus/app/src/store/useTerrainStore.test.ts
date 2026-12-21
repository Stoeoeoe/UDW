import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ROCK_TYPE } from '../lib/rockType.fixture';
import { useTerrainStore } from './useTerrainStore';

// The project's files, by folder and name, as the store reads and writes them.
const files = new Map<string, unknown>();
const key = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
vi.mock('../lib/fileSystem', () => ({
  fileSystem: {
    readJson: vi.fn(async (folder: string, name: string) => structuredClone(files.get(key(folder, name)) ?? null)),
    saveJson: vi.fn(async (folder: string, name: string, data: unknown) => {
      files.set(key(folder, name), structuredClone(data));
    }),
  },
}));

beforeEach(async () => {
  useTerrainStore.getState().reset();
  files.clear();
  files.set('terrain.terrainpalette', {
    id: 'test:terrain', edgeWidth: 2, edgeRoughness: 1,
    rockTypes: ['terrain/rock.rocktype.json'], surfaces: ['terrain/sand.terrain.json'],
  });
  files.set('terrain/sand.terrain.json', {
    id: 'test:sand', material: 'Sand', mapTerrainIds: ['sand'], tiles: 'assets/terrain/TestSand.png', farmable: false,
    edgePriority: 0, variations: [], scatter: [], transitions: [],
  });
  files.set('terrain/rock.rocktype.json', TEST_ROCK_TYPE);
  await useTerrainStore.getState().load();
});

const rock = (id = TEST_ROCK_TYPE.id) => useTerrainStore.getState().palette!.rockTypes!.find((type) => type.id === id)!;

describe('rock types in the terrain store', () => {
  it('lists the palette\'s rock types beside its surfaces', () => {
    expect(useTerrainStore.getState().rockTypes.map(({ id }) => id)).toEqual([TEST_ROCK_TYPE.id]);
    expect(useTerrainStore.getState().sourcePath(TEST_ROCK_TYPE.id)).toBe('terrain/rock.rocktype.json');
  });

  it('saves an edited rock type to its own file, undoes it, and leaves the other files alone', async () => {
    const store = useTerrainStore.getState();
    store.edit(TEST_ROCK_TYPE.id, (palette) => ({
      ...palette, rockTypes: palette.rockTypes!.map((type) => ({ ...type, layerHeight: 1.25 })),
    }));
    expect(rock().layerHeight).toBe(1.25);
    store.history('undo', TEST_ROCK_TYPE.id);
    expect(rock().layerHeight).toBe(TEST_ROCK_TYPE.layerHeight);
    store.history('redo', TEST_ROCK_TYPE.id);
    const manifest = structuredClone(files.get('terrain.terrainpalette'));
    await store.save(TEST_ROCK_TYPE.id);
    expect(files.get('terrain/rock.rocktype.json')).toEqual({ ...TEST_ROCK_TYPE, layerHeight: 1.25 });
    expect(files.get('terrain.terrainpalette')).toEqual(manifest);
  });

  it('refuses to save a rock type out of range', async () => {
    const store = useTerrainStore.getState();
    store.edit(TEST_ROCK_TYPE.id, (palette) => ({
      ...palette, rockTypes: palette.rockTypes!.map((type) => ({ ...type, ledge: 1.5 })),
    }));
    await expect(store.save(TEST_ROCK_TYPE.id)).rejects.toThrow('ledge 0–0.9');
    expect(files.get('terrain/rock.rocktype.json')).toEqual(TEST_ROCK_TYPE);
  });

  it('creates new rock types as copies, each in its own file listed by the palette', async () => {
    const store = useTerrainStore.getState();
    expect(await store.createRockType(TEST_ROCK_TYPE.id)).toBe('test:new-rock');
    expect(await store.createRockType(TEST_ROCK_TYPE.id)).toBe('test:new-rock-2');
    expect(files.get('terrain/new-rock.rocktype.json')).toEqual({ ...TEST_ROCK_TYPE, id: 'test:new-rock', name: 'New rock type' });
    expect(files.get('terrain.terrainpalette')).toMatchObject({
      rockTypes: ['terrain/rock.rocktype.json', 'terrain/new-rock.rocktype.json', 'terrain/new-rock-2.rocktype.json'],
      surfaces: ['terrain/sand.terrain.json'],
    });
    expect(useTerrainStore.getState().rockTypes.map(({ id }) => id)).toEqual([TEST_ROCK_TYPE.id, 'test:new-rock', 'test:new-rock-2']);
    expect(rock('test:new-rock-2').name).toBe('New rock type');
  });
});
