import { describe, expect, it } from 'vitest';
import type { CompoundWall } from '../../types/building';
import { movedWallPoint, movedWallSide, withCornerAt, withoutCorner } from './compoundWallEdit';

const yard: CompoundWall = {
  id: 'yard', closed: true, gates: [{ x: 3, y: 4 }],
  points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }],
};

describe('reshaping compound walls', () => {
  it('pushes a side of a yard out, its gate along with it, and keeps the yard rectangular', () => {
    expect(movedWallSide(yard, 2, { x: 0.4, y: 2 })).toEqual({ ...yard, gates: [{ x: 3, y: 6 }],
      points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }] });
    // The closing side, from the last corner back to the first, pushes too.
    expect(movedWallSide(yard, 3, { x: -2, y: 0 }).points)
      .toEqual([{ x: -2, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: -2, y: 4 }]);
  });

  it('steps a side out of line with its neighbour, so the wall stays joined', () => {
    const notched = withCornerAt(yard, { x: 3, y: 0 })!;
    expect(notched.points).toEqual([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }]);
    expect(movedWallSide(notched, 1, { x: 0, y: -2 }).points).toEqual([
      { x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: -2 }, { x: 6, y: -2 }, { x: 6, y: 4 }, { x: 0, y: 4 }]);
    // Taken away again, the corner leaves the side as it was.
    expect(withoutCorner(notched, 1)).toEqual(yard);
  });

  it('keeps corners that hold the wall square, and drops gates left on a corner', () => {
    expect(withoutCorner(yard, 1)).toBeUndefined();
    expect(withCornerAt(yard, { x: 6, y: 0 })).toBeUndefined();
    expect(movedWallPoint(yard, 3, { x: 3, y: 4 }).gates).toEqual([]);
    const open: CompoundWall = { id: 'run', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }] };
    expect(withoutCorner(open, 2)).toEqual({ id: 'run', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }] });
  });
});
