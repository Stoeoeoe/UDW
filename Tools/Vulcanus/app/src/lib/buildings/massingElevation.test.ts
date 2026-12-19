import { describe, expect, it } from 'vitest';
import type { BuildingBlock, CompoundWall } from '../../types/building';
import { elevationAt, elevationOutline, wallElevationAt, wallElevationSpan, withDraggedHeight } from './massingElevation';

const hall: BuildingBlock = { id: 'hall', x: 0, y: 0, width: 6, depth: 4, storeys: 1, roof: { kind: 'gable', ridge: 'x', rise: 1 } };
const porch: BuildingBlock = { id: 'porch', x: 1, y: 4, width: 4, depth: 2, storeys: 1, roof: { kind: 'hip', rise: 1 } };
const lean: BuildingBlock = { id: 'lean', x: 6, y: 0, width: 2, depth: 4, storeys: 1, roof: { kind: 'shed', side: 'east', rise: 1 } };
const planDepth = 6;
const heads = new Map([['hall', 3], ['porch', 2], ['lean', 2]]);
const tops = (block: BuildingBlock, view: 'front' | 'side', head: number) =>
  elevationOutline(block, view, planDepth, head).slice(1, -1).map(({ x, y }) => [x, y]);

describe('massing elevation', () => {
  it('outlines each roof as seen from the front and the side', () => {
    // An east–west ridge shows the roof's long side from the front and its gable end from the side.
    expect(tops(hall, 'front', 3).every(([, y]) => y === 4)).toBe(true);
    expect(tops(hall, 'side', 3)).toEqual([[2, 3], [4, 4], [6, 3]]);
    expect(tops(porch, 'front', 2)).toEqual([[1, 2], [2, 3], [3, 3], [4, 3], [5, 2]]);
    // The shed falls east, to the right of the front view; from the side its top is level.
    expect(tops(lean, 'front', 2)).toEqual([[6, 3], [7, 2.5], [8, 2]]);
    expect(tops(lean, 'side', 2).every(([, y]) => y === 3)).toBe(true);
  });

  it('grabs the roof peak, the wall head or the block under a point', () => {
    const blocks = [hall, porch, lean];
    expect(elevationAt(blocks, heads, 'front', planDepth, { x: 3, y: 4.1 })).toEqual({ id: 'hall', handle: 'roof' });
    // The porch stands in front of the hall, so its peak wins where both reach.
    expect(elevationAt(blocks, heads, 'front', planDepth, { x: 3, y: 3.05 })).toEqual({ id: 'porch', handle: 'roof' });
    expect(elevationAt(blocks, heads, 'front', planDepth, { x: 0.5, y: 3.05 })).toEqual({ id: 'hall', handle: 'wall' });
    expect(elevationAt(blocks, heads, 'front', planDepth, { x: 3, y: 3.05 }, 'hall')).toEqual({ id: 'hall', handle: 'wall' });
    expect(elevationAt(blocks, heads, 'front', planDepth, { x: 0.5, y: 1 })).toEqual({ id: 'hall', handle: null });
    expect(elevationAt(blocks, heads, 'front', planDepth, { x: 9, y: 1 })).toBeNull();
  });

  it('drags wall heads and roof rises in quarter tiles, never below a quarter', () => {
    expect(withDraggedHeight(hall, 'wall', 3, 0.6).height).toBe(3.5);
    expect(withDraggedHeight(hall, 'roof', 3, -0.9).roof).toEqual({ kind: 'gable', ridge: 'x', rise: 0.25 });
    expect(withDraggedHeight({ ...hall, roof: { kind: 'flat' } }, 'roof', 3, 1).roof).toEqual({ kind: 'flat' });
  });

  it('stands free-standing walls across both views, their tops grabbed before their bodies', () => {
    const yard: CompoundWall = { id: 'yard', closed: true,
      points: [{ x: 0, y: 1 }, { x: 7, y: 1 }, { x: 7, y: 5 }, { x: 0, y: 5 }] };
    expect(wallElevationSpan(yard, 'front', planDepth)).toEqual({ from: 0, length: 8, near: 6 });
    expect(wallElevationSpan(yard, 'side', planDepth)).toEqual({ from: 0, length: 5, near: 8 });
    const heights = new Map([['yard', 1.5]]);
    expect(wallElevationAt([yard], heights, 'front', planDepth, { x: 3, y: 1.45 })).toEqual({ id: 'yard', top: true });
    expect(wallElevationAt([yard], heights, 'front', planDepth, { x: 3, y: 0.5 })).toEqual({ id: 'yard', top: false });
    expect(wallElevationAt([yard], heights, 'front', planDepth, { x: 3, y: 2 })).toBeNull();
  });
});
