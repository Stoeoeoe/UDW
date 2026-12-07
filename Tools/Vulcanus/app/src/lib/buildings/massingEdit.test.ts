import { describe, expect, it } from 'vitest';
import type { BuildingMassing } from '../../types/building';
import { farmhouse } from './farmhouse.fixture';
import { labelAnchor, massingAt, roofLabel, withNewBlock, withNewWindow, withoutMassingItem } from './massingEdit';

const massing: BuildingMassing = {
  blocks: [
    { id: 'hall', x: 0, y: 0, width: 6, depth: 4, storeys: 1, roof: { kind: 'gable', ridge: 'x', rise: 1 } },
    { id: 'tower', x: 2, y: 1, width: 2, depth: 2, storeys: 2, roof: { kind: 'hip', rise: 1 } },
  ],
  holes: [{ id: 'court', x: 4, y: 1, width: 1, depth: 1 }],
  entrance: { id: 'entrance', x: 1, y: 3, side: 'south' },
  windows: [{ id: 'side', x: 5, y: 2, side: 'east', size: 'small', bottom: 1 }],
};

describe('massing selection', () => {
  it('picks an opening near its wall edge, then a hole, then the smallest block', () => {
    expect(massingAt(massing, { x: 1.5, y: 3.9 })).toEqual({ kind: 'entrance' });
    expect(massingAt(massing, { x: 1.5, y: 3.5 })).toEqual({ kind: 'block', id: 'hall' });
    expect(massingAt(massing, { x: 5.9, y: 2.5 })).toEqual({ kind: 'window', id: 'side' });
    expect(massingAt(massing, { x: 5.1, y: 2.5 })).toEqual({ kind: 'block', id: 'hall' });
    expect(massingAt(massing, { x: 4.5, y: 1.5 })).toEqual({ kind: 'hole', id: 'court' });
    expect(massingAt(massing, { x: 2.5, y: 1.5 })).toEqual({ kind: 'block', id: 'tower' });
    expect(massingAt(massing, { x: 7.5, y: 1.5 })).toBeNull();
  });

  it('labels a crossed block in its largest part outside the smaller block', () => {
    const cross: BuildingMassing = { ...massing, blocks: [
      { id: 'nave', x: 2, y: 0, width: 7, depth: 8, storeys: 1, roof: { kind: 'gable', ridge: 'y', rise: 1 } },
      { id: 'transept', x: 0, y: 3, width: 11, depth: 3, storeys: 1, roof: { kind: 'gable', ridge: 'x', rise: 1 } },
    ] };
    expect(labelAnchor(cross, cross.blocks[0])).toEqual({ x: 5.5, y: 1.5, width: 7 });
    expect(labelAnchor(cross, cross.blocks[1])).toEqual({ x: 5.5, y: 4.5, width: 11 });
  });

  it('names each roof by its shape and direction', () => {
    expect(massing.blocks.map(({ roof }) => roofLabel(roof))).toEqual(['gable east–west', 'hip']);
    expect(roofLabel({ kind: 'shed', side: 'east', rise: 1 })).toBe('shed falling east');
  });
});

describe('massing edits', () => {
  it('adds a block beside the shell and a window on a free front tile, each with a new ID', () => {
    const building = farmhouse();
    const block = withNewBlock({ ...building, width: 9 });
    expect(block.id).toBe('block-2');
    expect(block.building.massing!.blocks[1]).toMatchObject({ x: 6, y: 0, width: 3, depth: 4 });
    const window = withNewWindow(building)!;
    expect(window.id).toBe('window-2');
    expect(window.building.massing!.windows![1]).toMatchObject({ x: 0, y: 3, side: 'south' });
  });

  it('removes blocks, holes and windows but keeps the last block', () => {
    const building = { ...farmhouse(), massing };
    expect(withoutMassingItem(building, 'block', 'tower')!.massing!.blocks.map(({ id }) => id)).toEqual(['hall']);
    expect(withoutMassingItem(building, 'hole', 'court')!.massing!.holes).toEqual([]);
    expect(withoutMassingItem(building, 'window', 'side')!.massing!.windows).toEqual([]);
    expect(withoutMassingItem(farmhouse(), 'block', 'main')).toBeUndefined();
  });
});
