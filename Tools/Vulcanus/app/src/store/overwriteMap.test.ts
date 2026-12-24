import { describe, it, expect, vi } from 'vitest';
import { enableMapSet } from 'immer';

enableMapSet();

import { useEditorStore } from './useEditorStore';
import type { Map as GameMap } from '../types/schema';

vi.mock('../lib/fileSystem', () => ({
  fileSystem: {
    saveJson: vi.fn(async () => undefined),
    resolvePath: vi.fn((_folder: string, key: string) => `maps/${key}.vmap`),
  },
}));

const testIsland = (name: string): GameMap => ({
  version: 1,
  id: 'test:test_island',
  name,
  width: 2,
  height: 2,
  baseTilesetId: 'test:tiles',
  tilesetRefs: ['test:tiles'],
  layers: [],
  entities: [],
});

describe('overwriting a generated map', () => {
  it('saves the quick test map again under its ID instead of failing as a duplicate', async () => {
    const { fileSystem } = await import('../lib/fileSystem');
    useEditorStore.getState().closeProject();
    useEditorStore.setState({ project: { idPrefix: 'test' } as never, maps: [] });

    await useEditorStore.getState().overwriteMap(testIsland('First'));
    await useEditorStore.getState().overwriteMap(testIsland('Second'));

    expect(useEditorStore.getState().maps.map(({ id, name }) => [id, name])).toEqual([
      ['test:test_island', 'Second'],
    ]);
    expect(vi.mocked(fileSystem.saveJson)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fileSystem.saveJson).mock.calls[1][2]).toMatchObject({ id: 'test:test_island', name: 'Second' });
  });
});
