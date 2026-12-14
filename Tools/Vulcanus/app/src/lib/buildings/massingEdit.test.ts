import { describe, expect, it } from 'vitest';
import type { BuildingMassing } from '../../types/building';
import { draggedRectangle } from './grid';
import { farmhouse } from './farmhouse.fixture';
import { stampFeature } from './features';
import {
  areaHandle,
  draggedArea,
  labelAnchor,
  massingAtOrigin,
  massingAt,
  roofLabel,
  wallEdgeAt,
  unlinkedDoors,
  withArea,
  withDoorAt,
  withDrawnArea,
  withOpeningAt,
  withoutMassingItem,
  withWindowAt,
} from './massingEdit';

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
    expect(labelAnchor(cross, cross.blocks[0])).toEqual({ x: 5.5, y: 1.5, width: 7, depth: 3 });
    expect(labelAnchor(cross, cross.blocks[1])).toEqual({ x: 5.5, y: 4.5, width: 11, depth: 3 });
  });

  it('names each roof by its shape and direction', () => {
    expect(massing.blocks.map(({ roof }) => roofLabel(roof))).toEqual(['gable east–west', 'hip']);
    expect(roofLabel({ kind: 'shed', side: 'east', rise: 1 })).toBe('shed falling east');
  });
});

describe('massing edits', () => {
  const [hall, tower] = massing.blocks;

  it('grabs the edges and corners of an area near them', () => {
    expect(areaHandle(hall, { x: 6.1, y: 4.1 })).toEqual({ east: true, south: true });
    expect(areaHandle(hall, { x: 3, y: 0.1 })).toEqual({ north: true });
    expect(areaHandle(hall, { x: 3, y: 2 })).toBeNull();
    expect(areaHandle(hall, { x: 7, y: 2 })).toBeNull();
  });

  it('moves and resizes areas by whole tiles, past the edges of the massing', () => {
    expect(draggedArea(tower, { x: 1.4, y: -0.6 })).toMatchObject({ x: 3, y: 0, width: 2, depth: 2 });
    expect(draggedArea(tower, { x: 10, y: 0 })).toMatchObject({ x: 12, y: 1 });
    expect(draggedArea(hall, { x: 5, y: 0 }, { east: true })).toMatchObject({ x: 0, width: 11 });
    expect(draggedArea(hall, { x: 10, y: -1 }, { west: true, north: true }))
      .toMatchObject({ x: 5, y: -1, width: 1, depth: 5 });
    expect(draggedRectangle({ x: 3.5, y: 2.5 }, { x: 1.2, y: 0.4 })).toEqual({ x: 1, y: 0, width: 3, depth: 3 });
    expect(draggedRectangle({ x: -1.5, y: 0.5 }, { x: 0.2, y: 0.5 })).toEqual({ x: -2, y: 0, width: 3, depth: 1 });
  });

  it('shifts the massing back to the origin with everything on it when a block or hole leaves it', () => {
    expect(massingAtOrigin(massing)).toBe(massing);
    const moved = withArea(massing, 'block', { ...hall, x: -2, y: -1 });
    const shifted = massingAtOrigin({ ...moved, holes: [{ id: 'hole-1', x: 3, y: 2, width: 1, depth: 1 }] });
    expect(shifted.blocks.map(({ x, y }) => [x, y])).toEqual([[0, 0], [tower.x + 2, tower.y + 1]]);
    expect(shifted.holes).toEqual([{ id: 'hole-1', x: 5, y: 3, width: 1, depth: 1 }]);
    expect(shifted.entrance).toMatchObject({ x: moved.entrance.x + 2, y: moved.entrance.y + 1 });
    expect(shifted.windows!.map(({ x, y }) => [x, y])).toEqual(moved.windows!.map(({ x, y }) => [x + 2, y + 1]));
  });

  it('finds the outer wall edge nearest a point', () => {
    expect(wallEdgeAt(massing, { x: 2.5, y: 4.2 })).toEqual({ x: 2, y: 3, side: 'south' });
    expect(wallEdgeAt(massing, { x: 6.3, y: 1.5 })).toEqual({ x: 5, y: 1, side: 'east' });
    expect(wallEdgeAt(massing, { x: 1.5, y: 2 })).toBeNull();
    // The two-storey tower's wall rises above the hall's roof in front of it.
    expect(wallEdgeAt(massing, { x: 2.5, y: 3.1 })).toEqual({ x: 2, y: 2, side: 'south' });
  });

  it('picks and moves windows in half-tile steps along a wall', () => {
    // The hall's front wall: tile centres, and the lines between tiles.
    expect(wallEdgeAt(massing, { x: 2.5, y: 4.1 }, true)).toEqual({ x: 2, y: 3, side: 'south' });
    expect(wallEdgeAt(massing, { x: 3.1, y: 4.1 }, true)).toEqual({ x: 2, y: 3, side: 'south', halfStep: true });
    // The last tile has no line to a next tile on the same wall.
    expect(wallEdgeAt(massing, { x: 5.9, y: 4.1 }, true)).toEqual({ x: 5, y: 3, side: 'south' });
    expect(wallEdgeAt(massing, { x: 3.1, y: 4.1 })).toEqual({ x: 3, y: 3, side: 'south' });
    const moved = withOpeningAt(massing, { kind: 'window', id: 'side' }, { x: 2, y: 3, side: 'south', halfStep: true });
    expect(massingAt(moved, { x: 2.6, y: 3.9 })).toEqual({ kind: 'window', id: 'side' });
    expect(massingAt(moved, { x: 3.4, y: 3.9 })).toEqual({ kind: 'window', id: 'side' });
    expect(withOpeningAt(moved, { kind: 'window', id: 'side' }, { x: 1, y: 3, side: 'south' }).windows![0].halfStep)
      .toBeUndefined();
  });

  it('carries the openings on a moved block along', () => {
    const moved = withArea(massing, 'block', { ...hall, x: 1 });
    expect(moved.entrance).toMatchObject({ x: 2, y: 3 });
    expect(moved.windows![0]).toMatchObject({ x: 6, y: 2 });
    expect(withArea(massing, 'block', { ...tower, x: 1 }).entrance).toEqual(massing.entrance);
  });

  it('carries the openings on a resized edge with it, and keeps the others within the new length', () => {
    const wider = withArea(massing, 'block', { ...hall, width: 7 });
    expect(wider.windows![0]).toMatchObject({ x: 6, y: 2, side: 'east' });
    expect(wider.entrance).toEqual(massing.entrance);
    expect(withArea(massing, 'block', { ...hall, depth: 5 }).entrance).toMatchObject({ x: 1, y: 4, side: 'south' });
    expect(withArea(massing, 'block', { ...hall, x: 2, width: 4 }).entrance).toMatchObject({ x: 2, y: 3, side: 'south' });
  });

  it('moves openings onto wall edges and adds drawn blocks, holes and windows with new IDs', () => {
    expect(withOpeningAt(massing, { kind: 'entrance' }, { x: 0, y: 1, side: 'west' }).entrance)
      .toEqual({ id: 'entrance', x: 0, y: 1, side: 'west' });
    const block = withDrawnArea(massing, 'block', { x: 6, y: 0, width: 2, depth: 2 });
    expect(block.id).toBe('block-3');
    expect(block.massing.blocks[2]).toEqual({ id: 'block-3', x: 6, y: 0, width: 2, depth: 2, storeys: 1, roof: hall.roof });
    expect(withDrawnArea(massing, 'hole', { x: 0, y: 0, width: 1, depth: 1 }).id).toBe('hole-2');
    const window = withWindowAt(massing, { x: 0, y: 1, side: 'west' });
    expect(window.massing.windows![1]).toEqual({ id: 'window-2', x: 0, y: 1, side: 'west', size: 'medium', bottom: 1 });
  });

  it('adds the outside end of a ground floor door that has none, and picks and removes it', () => {
    const building = farmhouse();
    const ground = building.floors[0];
    // The partition door between the two rooms leads nowhere outside.
    expect(unlinkedDoors(building)).toEqual([]);
    expect(withDoorAt(building, { x: 0, y: 1, side: 'west' })).toBeUndefined();
    const withBack = { ...building, floors: [{ ...ground, openings: [...ground.openings, { id: 'back', kind: 'door' as const, x: 0, y: 2 }] }] };
    const added = withDoorAt(withBack, { x: 0, y: 1, side: 'west' })!;
    expect(added.id).toBe('back');
    expect(added.massing.doors).toEqual([{ id: 'back', x: 0, y: 1, side: 'west' }]);
    expect(unlinkedDoors({ ...withBack, massing: added.massing })).toEqual([]);
    expect(massingAt(added.massing, { x: 0.1, y: 1.5 })).toEqual({ kind: 'door', id: 'back' });
    expect(withoutMassingItem({ ...withBack, massing: added.massing }, 'door', 'back')!.massing!.doors).toEqual([]);
  });

  it('removes blocks, holes and windows but keeps the last block', () => {
    const building = { ...farmhouse(), massing };
    expect(withoutMassingItem(building, 'block', 'tower')!.massing!.blocks.map(({ id }) => id)).toEqual(['hall']);
    expect(withoutMassingItem(building, 'hole', 'court')!.massing!.holes).toEqual([]);
    expect(withoutMassingItem(building, 'window', 'side')!.massing!.windows).toEqual([]);
    expect(withoutMassingItem(farmhouse(), 'block', 'main')).toBeUndefined();
  });
});

describe('feature blocks', () => {
  const module = { id: 'belfry', name: 'Belfry', width: 2, depth: 2, storeys: 2, height: 6,
    roof: { kind: 'gable' as const, ridge: 'y' as const, rise: 1 },
    windows: [{ id: 'front', x: 1, y: 1, side: 'south' as const, size: 'small' as const, bottom: 4 }] };
  const placed = stampFeature(farmhouse().massing!, module, { id: 'belfry', module: 'belfry', x: 1, y: 6 });
  const block = () => placed.blocks.find(({ feature }) => feature)!;

  it('moves the block with its windows and its record, and refuses to resize it', () => {
    const moved = withArea(placed, 'block', draggedArea(block(), { x: 2, y: 0 }));
    expect(moved.features).toEqual([{ id: 'belfry', module: 'belfry', x: 3, y: 6 }]);
    expect(moved.blocks.find(({ feature }) => feature)).toMatchObject({ x: 3, y: 6 });
    expect(moved.windows!.find(({ feature }) => feature)).toMatchObject({ x: 4, y: 7 });
    expect(withArea(placed, 'block', draggedArea(block(), { x: 1, y: 0 }, { east: true }))).toBe(placed);
  });

  it('shifts with the massing, and goes whole when its block is deleted', () => {
    // The feature stands one tile west of the origin, so the whole massing moves a tile east.
    const west = { ...placed, features: [{ ...placed.features![0], x: -1 }],
      blocks: placed.blocks.map((entry) => entry.feature ? { ...entry, x: -1 } : entry) };
    expect(massingAtOrigin(west).features![0].x).toBe(0);
    const building = { ...farmhouse(), massing: placed };
    const without = withoutMassingItem(building, 'block', 'belfry')!.massing!;
    expect(without.features).toEqual([]);
    expect(without.blocks.some(({ feature }) => feature)).toBe(false);
    expect(without.windows!.some(({ feature }) => feature)).toBe(false);
  });
});
