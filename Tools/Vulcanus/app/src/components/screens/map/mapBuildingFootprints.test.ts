import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../../../store/useEditorStore';
import { farmhouse } from '../../../lib/buildings/farmhouse.fixture';
import { buildingLayer } from '../../../lib/buildings/mapPlacement.fixture';
import { buildingLayerView } from './mapBuildingFootprints';

describe('building layer view', () => {
  beforeEach(() => {
    useEditorStore.setState({ buildings: [farmhouse(), { ...farmhouse(), id: 'test:shed' }] });
  });

  it('draws footprints at their map origins, back to front', () => {
    const view = buildingLayerView(
      buildingLayer([
        { id: 'front', buildingId: 'test:farmhouse', x: 4, y: 10 },
        { id: 'back', buildingId: 'test:shed', x: 2, y: 6 },
      ]),
      null,
      16,
    );
    expect(view.children.map((child) => [child.x, child.y])).toEqual([
      [2 * 16, 6 * 16],
      [4 * 16, 10 * 16],
    ]);
  });
});
