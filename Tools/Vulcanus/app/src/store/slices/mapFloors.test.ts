import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enableMapSet } from 'immer';
import { useEditorStore } from '../useEditorStore';
import { testMap } from '../../lib/buildings/mapPlacement.fixture';
import type { Anchor } from '../../types/schema';

enableMapSet();

vi.mock('../../lib/recentProjects', () => ({
  recentProjects: { add: vi.fn(), get: vi.fn(() => []), remove: vi.fn() },
}));

const anchor = (id: string, floor?: string): Anchor => ({ id, name: id, position: [0, 0], tags: [], floor });
const shownAnchors = () => useEditorStore.getState().shownMap!.spatialPrimitives!.anchors!.map(({ id }) => id);

describe('the floor the map editor shows', () => {
  beforeEach(() => {
    const map = {
      ...testMap('test:house'),
      metadata: { locationType: 'Indoor' as const },
      floors: [
        { id: 'ground', name: 'Ground floor' },
        { id: 'upper', name: 'Upper floor' },
      ],
      spatialPrimitives: { anchors: [anchor('front_door', 'ground'), anchor('landing', 'upper'), anchor('hall')] },
    };
    useEditorStore.setState({ maps: [map], currentMap: map, shownFloor: 'ground' });
  });

  it('shows one floor and puts new things on it', () => {
    expect(shownAnchors()).toEqual(['front_door', 'hall']);

    useEditorStore.getState().setShownFloor('upper');
    expect(shownAnchors()).toEqual(['landing', 'hall']);

    useEditorStore.getState().addAnchor(anchor('bed'));
    expect(useEditorStore.getState().currentMap!.spatialPrimitives!.anchors!.at(-1)!.floor).toBe('upper');
    expect(shownAnchors()).toEqual(['landing', 'hall', 'bed']);
  });

  it('falls back to the first floor when the shown one is removed', () => {
    useEditorStore.getState().setShownFloor('upper');
    const { currentMap, updateCurrentMap } = useEditorStore.getState();
    updateCurrentMap({ floors: currentMap!.floors!.slice(0, 1) });
    expect(useEditorStore.getState().shownFloor).toBe('ground');
    expect(shownAnchors()).toEqual(['front_door', 'hall']);
  });
});
