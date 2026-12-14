import { describe, expect, it } from 'vitest';
import type { Grid } from './grid';
import { blockedStairCells, stairFlight, stairLanding } from './stairs';

/** A room of floor inside a ring of walls, `width` × `depth` cells in all. */
const room = (width: number, depth: number): Grid => ({
  width, depth, wall: Array.from({ length: depth }, (_, y) =>
    Array.from({ length: width }, (_, x) => x === 0 || y === 0 || x === width - 1 || y === depth - 1)),
});

describe('the stair flight', () => {
  it('covers its start and every floor cell north of it up to the wall', () => {
    expect(stairFlight(room(5, 6), { x: 2, y: 3 }).run).toEqual([{ x: 2, y: 3 }, { x: 2, y: 2 }, { x: 2, y: 1 }]);
    expect(stairFlight(room(5, 6), { x: 2, y: 1 }).run).toEqual([{ x: 2, y: 1 }]);
  });
});

describe('the stair landing', () => {
  it('arrives north of the top step, or beside it when the stairs climb the north wall', () => {
    const upper = room(5, 5);
    upper.wall[1][2] = false;
    upper.wall[0][2] = false;
    expect(stairLanding(upper, [{ x: 2, y: 2 }, { x: 2, y: 1 }])).toEqual({ cell: { x: 2, y: 0 }, facing: [0, -1] });
    expect(stairLanding(room(5, 5), [{ x: 2, y: 2 }, { x: 2, y: 1 }])).toEqual({ cell: { x: 1, y: 1 }, facing: [-1, 0] });
    expect(stairLanding(room(5, 5), [{ x: 1, y: 1 }])).toEqual({ cell: { x: 2, y: 1 }, facing: [1, 0] });
  });

  it('blocks stairs in a corridor one cell wide, onto the flight up from below, or with no floor to step on from', () => {
    const corridor = room(3, 5);
    expect(stairLanding(corridor, stairFlight(corridor, { x: 1, y: 3 }).run)).toBeUndefined();
    expect(blockedStairCells(corridor, corridor, { x: 1, y: 3 }).upper).toEqual([{ x: 1, y: 0 }]);
    expect(blockedStairCells(room(5, 6), room(5, 6), { x: 2, y: 3 })).toEqual({ lower: [], upper: [] });
    expect(blockedStairCells(room(5, 6), room(5, 6), { x: 2, y: 3 }, [{ x: 2, y: 2 }]).lower).toEqual([{ x: 2, y: 2 }]);
    // Stairs starting against the south wall leave nowhere to step onto them from.
    expect(blockedStairCells(room(5, 6), room(5, 6), { x: 2, y: 4 }).lower).toEqual([{ x: 2, y: 5 }]);
  });
});
