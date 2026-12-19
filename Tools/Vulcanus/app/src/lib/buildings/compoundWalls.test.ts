import { describe, expect, it } from 'vitest';
import type { BuildingMassing, CompoundWall } from '../../types/building';
import { compoundWallBlockedCells, compoundWallCells, compoundWallProblems } from './compoundWalls';

const yard: CompoundWall = {
  id: 'yard', closed: true, gates: [{ x: 3, y: 6 }],
  points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }],
};
const massing = (walls: CompoundWall[]): BuildingMassing => ({
  blocks: [{ id: 'main', x: 2, y: 2, width: 3, depth: 2, storeys: 1, roof: { kind: 'flat' } }],
  entrance: { id: 'entrance', x: 3, y: 3, side: 'south' },
  walls,
});
const inBlock = ({ x, y }: { x: number; y: number }) => x >= 2 && x < 5 && y >= 2 && y < 4;

describe('compound walls', () => {
  it('stand on every tile round a closed yard, and block all of them but the gate', () => {
    expect(compoundWallCells(yard)).toHaveLength(24);
    const blocked = compoundWallBlockedCells(massing([yard]));
    expect(blocked).toHaveLength(23);
    expect(blocked).not.toContainEqual({ x: 3, y: 6 });
    expect(compoundWallProblems(massing([yard]), inBlock)).toEqual([]);
  });

  it('run straight, clear of the blocks, with gates on their straight stretches', () => {
    const problems = (wall: Partial<CompoundWall>) => compoundWallProblems(massing([{ ...yard, ...wall }]), inBlock);
    expect(problems({ points: [{ x: 0, y: 0 }, { x: 3, y: 2 }] }))
      .toEqual(['Wall yard must run straight along rows and columns of tiles, between distinct points.']);
    expect(problems({ points: [{ x: 1, y: 3 }, { x: 6, y: 3 }], closed: false, gates: [] }))
      .toEqual(['Wall yard runs through a block.']);
    expect(problems({ gates: [{ x: 6, y: 6 }, { x: 3, y: 3 }] })).toEqual([
      'Gate (6, 6) of wall yard must be on a straight stretch of the wall.',
      'Gate (3, 3) of wall yard must be on a straight stretch of the wall.',
    ]);
    expect(compoundWallProblems(massing([yard, yard]), inBlock)).toEqual(['Wall IDs must be unique.']);
  });
});
