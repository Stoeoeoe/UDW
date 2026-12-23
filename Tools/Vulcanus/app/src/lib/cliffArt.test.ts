import { levelCellsOf, tileLevels } from './reliefCells';
import { describe, expect, it } from 'vitest';
import { CLIFF_SQUARE, CliffSquares, paintCliffSquare, type CliffRock } from './cliffArt';
import { TEST_ROCK_TYPE } from './rockType.fixture';
import type { MapRelief } from '../types/schema';

const [WIDTH, HEIGHT] = [48, 32];
/** The test rock with a detail sprite of one dark mark. */
const ROCK: CliffRock = { type: TEST_ROCK_TYPE, detail: { width: 4, height: 4, rgba: new Uint8Array(64).fill(255, 0, 4) } };
/** A second rock, red where the test rock is not. */
const RED: CliffRock = { ...ROCK, type: { ...TEST_ROCK_TYPE, id: 'test:red', outline: '#400000',
  ramp: ['#600000', '#800000', '#a00000', '#c00000', '#e00000'] } };
const ROCKS = new Map([['', ROCK], ['test:red', RED]]);
/** Higher ground north of a stepped line, `top` levels up. */
function relief(top: number): MapRelief {
  const levels = Array.from({ length: WIDTH * HEIGHT }, (_, tile) =>
    Math.floor(tile / WIDTH) >= 8 + Math.floor((tile % WIDTH) / 9) ? top : 0);
  return { levelCells: levelCellsOf(levels, WIDTH, HEIGHT), slopes: levels.map(() => 0), ladders: [] };
}
/** The square `sx` of those that show the line, from eight tiles up the screen. */
const paint = (of: MapRelief, width: number, sx: number) =>
  paintCliffSquare(width, HEIGHT, of, sx, 8 / CLIFF_SQUARE, ROCKS);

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
    // The same ground cut off two squares’ width east of the square.
    const west = tileLevels(wide, WIDTH).filter((_, tile) => tile % WIDTH < 32);
    const cut = { ...wide, levelCells: levelCellsOf(west, 32, HEIGHT), slopes: new Array(32 * HEIGHT).fill(0) };
    expect(column(paint(wide, WIDTH, 2), 20)).toBeGreaterThan(0);
    expect(paint(cut, 32, 2).pixels).toEqual(paint(wide, WIDTH, 2).pixels);
  });

  it('makes the face a tile taller for each level', () => {
    const one = paint(relief(1), WIDTH, 0);
    const three = paint(relief(3), WIDTH, 0);
    const columns = [10, 24, 40, 54];
    const average = (of: typeof one) => columns.reduce((sum, x) => sum + column(of, x), 0) / columns.length;
    expect(average(one)).toBeGreaterThan(14);
    expect(average(one)).toBeLessThan(26);
    expect(average(three) - average(one)).toBeGreaterThan(27);
    expect(average(three) - average(one)).toBeLessThan(37);
  });

  it('paints only what the time allows, and the rest in the next updates', () => {
    const [limited, whole] = [new CliffSquares(), new CliffSquares()];
    const all = whole.update(WIDTH, HEIGHT, relief(1), ROCKS).length;
    expect(all).toBeGreaterThan(2);
    // No time to speak of still paints one.
    expect(limited.update(WIDTH, HEIGHT, relief(1), ROCKS, 0).length).toBeLessThan(all);
    expect(limited.unfinished).toBe(true);
    expect(limited.update(WIDTH, HEIGHT, relief(1), ROCKS)).toHaveLength(all);
    expect(limited.unfinished).toBe(false);
    limited.dispose();
    whole.dispose();
  });

  it('leaves a square alone when the ground changes far from it', () => {
    const squares = new CliffSquares();
    const before = relief(1);
    const [first] = squares.update(WIDTH, HEIGHT, before, ROCKS);
    const levels = [...tileLevels(before, WIDTH)];
    levels[20 * WIDTH + 40] = 0;
    const [again] = squares.update(WIDTH, HEIGHT, { ...before, levelCells: levelCellsOf(levels, WIDTH, HEIGHT) }, ROCKS);
    expect(again).toBe(first);
    squares.dispose();
  });

  it('draws each stretch of a face as the rock of the ground above it, without moving its outline', () => {
    const plain = relief(1);
    // Red east of the square's middle.
    const cellsWide = WIDTH * 4;
    const typed = { ...plain, cliffTypes: plain.levelCells.map((level, cell) =>
      (level > 0 && cell % cellsWide >= 8 ? 'test:red' : '')) };
    const [before, after] = [paint(plain, WIDTH, 0), paint(typed, WIDTH, 0)];
    const red = (x: number) => {
      let count = 0;
      const size = CLIFF_SQUARE * 16;
      for (let row = 0; row < size; row++) {
        const [r, g, b, a] = after.pixels.slice((row * size + x) * 4, (row * size + x) * 4 + 4);
        if (a === 255 && r > 40 && g === 0 && b === 0) count++;
      }
      return count;
    };
    expect(red(4)).toBe(0);
    expect(red(60)).toBeGreaterThan(10);
    for (let x = 0; x < 64; x++) expect(column(after, x)).toBe(column(before, x));
  });

  it('paints a square again when only its cliffs change type', () => {
    const squares = new CliffSquares();
    const before = relief(1);
    const [first] = squares.update(WIDTH, HEIGHT, before, ROCKS);
    const cliffTypes = before.levelCells.map((level) => (level > 0 ? 'test:red' : ''));
    const [again] = squares.update(WIDTH, HEIGHT, { ...before, cliffTypes }, ROCKS);
    expect(again).not.toBe(first);
    squares.dispose();
  });
});
