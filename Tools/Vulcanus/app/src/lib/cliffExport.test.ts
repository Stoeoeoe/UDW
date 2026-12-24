import { describe, expect, it } from 'vitest';
import { cutGround, exportSquare, joinLines } from './cliffExport';
import { cliffLines, groundLevelAt } from './cliffLine';
import { cliffLedgeAt } from './cliffTypes';
import { paintCliffLedges } from './mapElevation';
import { levelCellsOf } from './reliefCells';
import { TEST_ROCK_TYPE } from './rockType.fixture';
import type { MapRelief } from '../types/schema';

const SIZE = 24;
const ROCKS = new Map([['', { type: TEST_ROCK_TYPE, detail: { width: 4, height: 4, rgba: new Uint8Array(64) } }]]);

/** A block of higher ground with a stepped south side, in the middle of the map. */
function relief(): MapRelief {
  const levels = Array.from({ length: SIZE * SIZE }, (_, tile) => {
    const [x, y] = [tile % SIZE, Math.floor(tile / SIZE)];
    return x >= 4 && x < 20 && y >= 6 + Math.floor(x / 4) && y < 14 ? 1 : 0;
  });
  return { levelCells: levelCellsOf(levels, SIZE, SIZE), slopes: levels.map(() => 0), ladders: [] };
}

describe('cliff export', () => {
  it('gives each cut tile the ground as the lines cut it', () => {
    const ground = relief();
    const cut = cutGround(SIZE, SIZE, ground);
    expect(cut.length).toBeGreaterThan(0);
    for (const { x, y, rle } of cut) {
      const pixels = rle.flatMap((level, at) => (at % 2 ? [] : new Array<number>(rle[at + 1]).fill(level)));
      expect(pixels).toHaveLength(256);
      pixels.forEach((level, at) =>
        expect(level).toBe(groundLevelAt(SIZE, SIZE, ground, x + ((at % 16) + 0.5) / 16, y + (Math.floor(at / 16) + 0.5) / 16)));
    }
  });

  it('joins the pieces round a plateau into one closed line', () => {
    const pieces = cliffLines(SIZE, SIZE, relief());
    const lines = joinLines(pieces);
    expect(lines).toHaveLength(1);
    const [{ points }] = lines;
    expect(points).toHaveLength(pieces.length + 1);
    expect(points[points.length - 1].slice(0, 2)).toEqual(points[0].slice(0, 2));
  });

  it('puts a square together with its mesh mapped onto its images', () => {
    const square = exportSquare(SIZE, SIZE, relief(), 0, 0, ROCKS)!;
    expect(square.name).toBe('cliff_0_0');
    expect(square.color).toHaveLength(256 * 256 * 4);
    // A point at x, height h and northing n shows x across and n + h up the square.
    for (let at = 0; at < square.uvs.length / 2; at++) {
      const [x, height, z] = square.positions.subarray(3 * at, 3 * at + 3);
      expect(square.uvs[2 * at]).toBeCloseTo(x / 16);
      expect(square.uvs[2 * at + 1]).toBeCloseTo(1 - (height - z) / 16);
    }
    expect(exportSquare(SIZE, SIZE, relief(), 0, 1, ROCKS)).toBeNull();
  });

  it('exports brushed pull-up ledges along any cliff side and repaints cliff art', () => {
    const plain = relief();
    const painted = relief();
    // Paint pull-up ledges on part of the north cliff wall (north = 14) and east cliff wall (x = 20).
    expect(paintCliffLedges(painted, SIZE, SIZE, { x: 8, north: 13.8 }, { x: 11, north: 13.8 }, 0, true)).toBe(true);
    expect(paintCliffLedges(painted, SIZE, SIZE, { x: 19.8, north: 11 }, { x: 19.8, north: 13 }, 0, true)).toBe(true);

    const lines = joinLines(
      cliffLines(SIZE, SIZE, painted),
      (x, north, nx, ny, top) => cliffLedgeAt(SIZE, SIZE, painted, x, north, nx, ny, top),
    );
    const points = lines[0].points;
    const ledgeStarts = points.filter((point) => point[6] === 1);
    const plainStarts = points.filter((point) => point.length === 6);
    expect(ledgeStarts.length).toBeGreaterThan(0);
    expect(plainStarts.length).toBeGreaterThan(0);
    // Both north-facing (ny > 0.5) and east-facing (nx > 0.5) ledges are marked.
    expect(ledgeStarts.some(([, , , , , ny]) => ny > 0.5)).toBe(true);
    expect(ledgeStarts.some(([, , , , nx]) => nx > 0.5)).toBe(true);

    const beforeSquare = exportSquare(SIZE, SIZE, plain, 0, 0, ROCKS)!;
    const afterSquare = exportSquare(SIZE, SIZE, painted, 0, 0, ROCKS)!;
    expect(afterSquare.color).not.toEqual(beforeSquare.color);
  });
});
