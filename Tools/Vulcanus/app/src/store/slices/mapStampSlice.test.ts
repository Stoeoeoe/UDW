import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enableMapSet } from 'immer';
import { useEditorStore } from '../useEditorStore';
import { testMap } from '../../lib/buildings/mapPlacement.fixture';
import { stampAt, stampSource, stampTiles } from '../../lib/mapStamps';
import type { Layer, Tileset } from '../../types/schema';

enableMapSet();

vi.mock('../../lib/recentProjects', () => ({
  recentProjects: { add: vi.fn(), get: vi.fn(() => []), remove: vi.fn() },
}));

const stampLayer = (): Layer => ({
  id: 'stamps',
  name: 'Stamps',
  kind: 'stamp',
  visible: true,
  locked: false,
  opacity: 1,
  zOrder: 5,
  stamps: [],
});

const tileset = { id: 'test:flowers', columns: 8 } as Tileset;
const placed = () => useEditorStore.getState().currentMap!.layers[0].stamps!;

describe('stamps on the current map', () => {
  beforeEach(() => {
    const map = testMap('test:meadow', [stampLayer()]);
    useEditorStore.setState({ maps: [map], currentMap: map, activeVariationId: null, selectedStampInstanceId: null });
  });

  it('places the rectangle around the selected tiles', () => {
    // Tiles 10 and 19 sit at (2, 1) and (3, 2) in an eight-column tileset.
    const source = stampSource(tileset, [19, 10])!;
    expect(source).toEqual({ tilesetId: 'test:flowers', tileX: 2, tileY: 1, width: 2, height: 2 });
    expect(stampTiles(source, tileset.columns).map((tile) => tile.tileIndex)).toEqual([10, 11, 18, 19]);
  });

  it('places, selects, moves and removes a stamp', () => {
    const { placeStamp, moveStamp, removeStamp } = useEditorStore.getState();
    placeStamp('stamps', stampSource(tileset, [10, 19])!, 4, 6);
    const [stamp] = placed();
    expect(stamp).toMatchObject({ tilesetId: 'test:flowers', x: 4, y: 6, width: 2, height: 2 });
    expect(useEditorStore.getState().selectedStampInstanceId).toBe(stamp.id);
    expect(stampAt(useEditorStore.getState().currentMap!.layers[0], { x: 5, y: 7 })?.id).toBe(stamp.id);
    expect(stampAt(useEditorStore.getState().currentMap!.layers[0], { x: 6, y: 7 })).toBeUndefined();

    moveStamp('stamps', stamp.id, 10, 12);
    expect(placed()[0]).toMatchObject({ x: 10, y: 12 });

    removeStamp('stamps', stamp.id);
    expect(placed()).toEqual([]);
    expect(useEditorStore.getState().selectedStampInstanceId).toBeNull();
  });

  it('leaves a locked layer and variations alone', () => {
    useEditorStore.setState((state) => {
      state.activeVariationId = 'winter';
    });
    useEditorStore.getState().placeStamp('stamps', stampSource(tileset, [0])!, 1, 1);
    expect(placed()).toEqual([]);
  });
});
