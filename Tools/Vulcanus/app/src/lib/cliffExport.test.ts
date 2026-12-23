import { describe, expect, it } from 'vitest';
import { cutGround, exportSquare, joinLines } from './cliffExport';
import { cliffLines, groundLevelAt } from './cliffLine';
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
});
