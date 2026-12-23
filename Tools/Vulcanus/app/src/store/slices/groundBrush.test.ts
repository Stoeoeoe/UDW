import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enableMapSet } from 'immer';
import { useEditorStore } from '../useEditorStore';
import { testMap } from '../../lib/buildings/mapPlacement.fixture';
import { CELLS_PER_TILE, mainTerrainAt } from '../../lib/groundWeights';
import type { Layer } from '../../types/schema';

enableMapSet();

vi.mock('../../lib/recentProjects', () => ({
  recentProjects: { add: vi.fn(), get: vi.fn(() => []), remove: vi.fn() },
}));

const groundLayer = (): Layer => ({
  id: 'ground',
  name: 'Ground',
  kind: 'terrain',
  visible: true,
  locked: false,
  opacity: 1,
  zOrder: 0,
  terrainData: Array.from({ length: 32 }, () => new Array<string | null>(32).fill('test:grass')),
});

const layer = () => useEditorStore.getState().currentMap!.layers[0];

describe('soft ground brush on the current map', () => {
  beforeEach(() => {
    const map = testMap('test:meadow', [groundLayer()]);
    useEditorStore.setState({ maps: [map], currentMap: map, activeVariationId: null });
  });

  it('turns a layer still holding terrain data into weights and blends around the dab', () => {
    const centre = { x: 10 * CELLS_PER_TILE + 2, y: 10 * CELLS_PER_TILE + 2 };
    const changed = useEditorStore.getState().brushGround('ground', centre, 6, 'test:sand', 1);

    const ground = layer().groundWeights!;
    expect(layer().terrainData).toBeUndefined();
    expect(changed.has(10 * 32 + 10)).toBe(true);
    expect(mainTerrainAt(ground, 32, 10, 10)).toBe('test:sand');
    expect(mainTerrainAt(ground, 32, 0, 0)).toBe('test:grass');
  });

  it('keeps the weights of terrains a dab does not change', () => {
    const { brushGround } = useEditorStore.getState();
    brushGround('ground', { x: 10, y: 10 }, 6, 'test:sand', 1);
    brushGround('ground', { x: 100, y: 100 }, 6, 'test:dirt', 1);
    const [grass, sand, dirt] = layer().groundWeights!.materials.map(({ weights }) => weights);
    brushGround('ground', { x: 100, y: 60 }, 6, 'test:dirt', 1);
    const after = layer().groundWeights!.materials.map(({ weights }) => weights);
    expect(after[0]).not.toBe(grass);
    expect(after[1]).toBe(sand);
    expect(after[2]).not.toBe(dirt);
  });

  it('leaves a locked layer alone', () => {
    useEditorStore.setState((state) => {
      state.currentMap!.layers[0].locked = true;
    });
    const changed = useEditorStore.getState().brushGround('ground', { x: 40, y: 40 }, 6, 'test:sand', 1);

    expect(changed.size).toBe(0);
    expect(layer().groundWeights).toBeUndefined();
  });
});
