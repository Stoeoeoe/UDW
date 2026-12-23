import { describe, expect, it } from 'vitest';
import { CLIFF_SQUARE, CliffSquares, paintCliffSquare, type CliffRock } from './cliffArt';
import { TEST_ROCK_TYPE } from './rockType.fixture';
import type { MapRelief } from '../types/schema';

const [WIDTH, HEIGHT] = [48, 32];
/** The test rock with a detail sprite of one dark mark. */
const ROCK: CliffRock = { type: TEST_ROCK_TYPE, detail: { width: 4, height: 4, rgba: new Uint8Array(64).fill(255, 0, 4) } };
/** Higher ground north of a stepped line, `top` levels up. */
function relief(top: number): MapRelief {
  const levels = Array.from({ length: WIDTH * HEIGHT }, (_, tile) =>
    Math.floor(tile / WIDTH) >= 8 + Math.floor((tile % WIDTH) / 9) ? top : 0);
  return { levels, slopes: levels.map(() => 0), ladders: [] };
}
/** The square the line's face stands in, whose foot is at row 8. */
const paint = (of: MapRelief, width: number, sx: number) =>
  paintCliffSquare(width, HEIGHT, of, sx, Math.floor(8 / CLIFF_SQUARE), () => ROCK);

/** How many pixels of a column the face and rim cover. */
function column({ pixels }: { pixels: Uint8Array }, x: number) {
  const size = CLIFF_SQUARE * 16;
  let count = 0;
  for (let row = 0; row < size; row++) if (pixels[(row * size + x) * 4 + 3] === 255) count++;
  return count;
}

describe('cliff art', () => {
  it('paints a square the same whether the map ends beside it or goes on', () => {
    const wide = relief(1);
    // The same ground cut off to the east.
    const cut = { ...wide, levels: wide.levels.filter((_, tile) => tile % WIDTH < 32), slopes: new Array(32 * HEIGHT).fill(0) };
    expect(paint(cut, 32, 0).pixels).toEqual(paint(wide, WIDTH, 0).pixels);
  });

  it('makes the face a tile taller for each level', () => {
    const one = paint(relief(1), WIDTH, 0);
    const three = paint(relief(3), WIDTH, 0);
    const columns = [20, 50, 80, 110];
    const average = (of: typeof one) => columns.reduce((sum, x) => sum + column(of, x), 0) / columns.length;
    expect(average(one)).toBeGreaterThan(14);
    expect(average(one)).toBeLessThan(26);
    expect(average(three) - average(one)).toBeGreaterThan(27);
    expect(average(three) - average(one)).toBeLessThan(37);
  });

  it('paints no more squares at once than allowed, and the rest in the next updates', () => {
    const [limited, whole] = [new CliffSquares(), new CliffSquares()];
    const all = whole.update(WIDTH, HEIGHT, relief(1), ROCK).length;
    expect(all).toBeGreaterThan(2);
    expect(limited.update(WIDTH, HEIGHT, relief(1), ROCK, 1)).toHaveLength(1);
    expect(limited.unfinished).toBe(true);
    expect(limited.update(WIDTH, HEIGHT, relief(1), ROCK)).toHaveLength(all);
    expect(limited.unfinished).toBe(false);
    limited.dispose();
    whole.dispose();
  });

  it('leaves a square alone when the ground changes far from it', () => {
    const squares = new CliffSquares();
    const before = relief(1);
    const [first] = squares.update(WIDTH, HEIGHT, before, ROCK);
    const levels = [...before.levels];
    levels[20 * WIDTH + 40] = 0;
    const [again] = squares.update(WIDTH, HEIGHT, { ...before, levels }, ROCK);
    expect(again).toBe(first);
    squares.dispose();
  });
});
