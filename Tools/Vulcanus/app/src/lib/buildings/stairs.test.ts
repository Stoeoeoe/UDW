import { describe, expect, it } from 'vitest';
import type { Grid } from './grid';
import { blockedStairCells, stairLanding } from './stairs';

/** A room of floor inside a ring of walls, `width` × `depth` cells in all. */
const room = (width: number, depth: number): Grid => ({
  width, depth, wall: Array.from({ length: depth }, (_, y) =>
    Array.from({ length: width }, (_, x) => x === 0 || y === 0 || x === width - 1 || y === depth - 1)),
});

describe('the stair landing', () => {
  it('arrives north of the top step, or beside it when the stairs are flush against the north wall', () => {
    expect(stairLanding(room(5, 6), { x: 2, y: 3 })).toEqual({ cell: { x: 2, y: 1 }, facing: [0, -1] });
    expect(stairLanding(room(5, 5), { x: 2, y: 2 })).toEqual({ cell: { x: 1, y: 1 }, facing: [-1, 0] });
    expect(stairLanding(room(5, 5), { x: 1, y: 2 })).toEqual({ cell: { x: 2, y: 1 }, facing: [1, 0] });
  });

  it('blocks stairs flush in a corridor one cell wide', () => {
    const corridor = room(3, 5);
    expect(stairLanding(corridor, { x: 1, y: 2 })).toBeUndefined();
    expect(blockedStairCells(corridor, corridor, { x: 1, y: 2 }).upper).toEqual([{ x: 1, y: 0 }]);
    expect(blockedStairCells(room(5, 5), room(5, 5), { x: 2, y: 2 })).toEqual({ lower: [], upper: [] });
  });
});
