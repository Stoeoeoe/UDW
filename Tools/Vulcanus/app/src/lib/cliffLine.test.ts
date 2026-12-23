import { describe, expect, it } from 'vitest';
import { cliffLines, groundLevels, type CliffLine, type CliffPoint } from './cliffLine';
import { levelCellsOf } from './reliefCells';
import type { MapRelief } from '../types/schema';

const SIZE = 12;
const CELLS = SIZE * 4;
/** A square map whose level at each cell `level` gives, by the cell's centre in tiles from the south-west. */
function cellsOf(level: (x: number, north: number) => number): MapRelief {
  const levelCells = Array.from({ length: CELLS * CELLS }, (_, cell) =>
    level(((cell % CELLS) + 0.5) / 4, SIZE - (Math.floor(cell / CELLS) + 0.5) / 4));
  return { levelCells, slopes: new Array(SIZE * SIZE).fill(0), ladders: [] };
}
/** The same with a level for each tile, rows from the south. */
function tilesOf(level: (x: number, y: number) => number): MapRelief {
  const levels = Array.from({ length: SIZE * SIZE }, (_, tile) => level(tile % SIZE, Math.floor(tile / SIZE)));
  return { levelCells: levelCellsOf(levels, SIZE, SIZE), slopes: levels.map(() => 0), ladders: [] };
}
const lines = (relief: MapRelief) => cliffLines(SIZE, SIZE, relief);
const at = ({ x, north }: CliffPoint) => `${x},${north}`;
/** How many pieces start and end at each point. */
function meetings(all: CliffLine[]) {
  const count = new Map<string, [number, number]>();
  for (const line of all)
    line.forEach((point, end) => {
      const met = count.get(at(point)) ?? [0, 0];
      met[end]++;
      count.set(at(point), met);
    });
  return [...count.values()];
}
const disc = (x: number, north: number, radius: number) => Math.hypot(x - 6, north - 6) <= radius;

describe('cliff lines', () => {
  it('runs a closed loop close round a disc, facing outwards and without corners', () => {
    const all = lines(cellsOf((x, north) => Number(disc(x, north, 3.5))));
    expect(meetings(all).every(([starts, ends]) => starts === 1 && ends === 1)).toBe(true);
    for (const { x, north, top, below, out, corner } of all.flat()) {
      expect([top, below, corner]).toEqual([1, 0, undefined]);
      expect(Math.abs(Math.hypot(x - 6, north - 6) - 3.5)).toBeLessThan(0.2);
      const towards = (out![0] * (x - 6) + out![1] * (north - 6)) / Math.hypot(x - 6, north - 6);
      expect(towards).toBeGreaterThan(0.95);
    }
  });

  it('draws a slanting edge as a straight line, not as steps of cells', () => {
    const slope = 0.2;
    const all = lines(cellsOf((x, north) => Number(north > 4 + slope * x)));
    const inner = all.flat().filter(({ x }) => x > 1 && x < 11);
    expect(inner.length).toBeGreaterThan(20);
    for (const { x, north, out, corner } of inner) {
      // Within two pixels of the drawn edge, facing within a few degrees of square to it.
      expect(Math.abs(north - (4 + slope * x))).toBeLessThan(2 / 16);
      expect(Math.acos((out![0] * slope - out![1]) / Math.hypot(slope, 1))).toBeLessThan(0.1);
      expect(corner).toBeUndefined();
    }
  });

  it('marks the corners of a square of higher ground, outer and inner', () => {
    const square = (x: number, y: number) => Number(x >= 3 && x < 9 && y >= 3 && y < 9);
    const corners = (relief: MapRelief) => lines(relief).flat().filter((point) => point.corner?.along === 0);
    const outer = corners(tilesOf(square));
    expect(new Set(outer.map((point) => `${Math.round(point.x)},${Math.round(point.north)}`)))
      .toEqual(new Set(['3,3', '9,3', '9,9', '3,9']));
    expect(outer.every(({ corner }) => corner!.turn > 0.9)).toBe(true);
    expect(corners(tilesOf((x, y) => 1 - square(x, y))).every(({ corner }) => corner!.turn < -0.9)).toBe(true);
  });

  it('draws a two-level drop once, and keeps a lower level’s line outside a higher one’s', () => {
    // Higher ground west of x = 8: two levels up in its north half, one in its south.
    const all = lines(cellsOf((x, north) => (x < 8 ? (north > 6 ? 2 : 1) : 0)));
    const east = (north: (at: number) => boolean) => all.filter((line) => line.every((point) => point.x === 8 && north(point.north)));
    const drops = (found: CliffLine[]) => new Set(found.flat().map(({ top, below }) => `${top}-${below}`));
    expect(drops(east((north) => north > 7))).toEqual(new Set(['2-0']));
    expect(drops(east((north) => north < 5))).toEqual(new Set(['1-0']));
    expect(east((north) => north > 7)).toHaveLength(new Set(east((north) => north > 7).map((line) => line[0].north)).size);
    const between = all.filter(([a]) => a.x < 6 && a.north > 5).flat();
    expect(drops([between])).toEqual(new Set(['2-1']));
    // Discs inside one another: the lower line never comes inside the higher one.
    const nested = lines(cellsOf((x, north) => (disc(x, north, 2) ? 2 : disc(x + 1.7, north, 4) ? 1 : 0))).flat();
    expect(nested.filter((point) => point.top === 1).every(({ x, north }) => Math.hypot(x - 6, north - 6) > 1.85)).toBe(true);
  });

  it('keeps straight along the tile edge at a ladder', () => {
    const relief = cellsOf((x, north) => Number(north > 5 + 0.25 * Number(x < 3 || x > 6)));
    relief.ladders = [{ x: 4, y: 4 }];
    const beside = lines(relief).flat().filter(({ x }) => x >= 3.2 && x <= 5.8);
    expect(beside.length).toBeGreaterThan(8);
    expect(beside.every(({ north }) => Math.abs(north - 5) < 0.01)).toBe(true);
  });

  it('leaves a ramp’s mouth open and slopes its sides down to the ground', () => {
    // A ramp rising east into a plateau, level ground north and south of it.
    const relief = tilesOf((x) => Number(x >= 5));
    relief.slopes[4 * SIZE + 4] = 3;
    const all = lines(relief);
    expect(all.flat().some(({ x, north }) => x === 5 && north > 4.2 && north < 4.8)).toBe(false);
    for (const north of [4, 5]) {
      const side = all.find((line) => line.every((point) => point.north === north && point.x >= 4 && point.x <= 5))!;
      expect(Object.fromEntries(side.map(({ x, top, below }) => [x, top - below]))).toEqual({ 4: 0, 5: 1 });
    }
  });

  it('draws a part of the map just as the whole', () => {
    const relief = cellsOf((x, north) => (disc(x, north, 2) ? 2 : Number(north > 3 + 0.4 * x || disc(x, north, 4))));
    const whole = new Set(lines(relief).map((line) => JSON.stringify(line)));
    const part = cliffLines(SIZE, SIZE, relief, [4, 4, 8, 8]);
    expect(part.length).toBeGreaterThan(20);
    expect(part.filter((line) => !whole.has(JSON.stringify(line)))).toEqual([]);
  });

  it('cuts the ground to the line and leaves level tiles alone', () => {
    const relief = tilesOf((x, y) => Number(x >= 3 && x < 7 && y >= 3 && y < 7));
    expect(groundLevels(SIZE, SIZE, relief, 1, 1)).toBeNull();
    expect(groundLevels(SIZE, SIZE, relief, 4, 4)).toBeNull();
    const corner = groundLevels(SIZE, SIZE, relief, 3, 3)!;
    // Rows from the south: the outer corner is rounded off, the inner one stands.
    expect([corner[0], corner[15 * 16 + 15]]).toEqual([0, 1]);
  });

  it('keeps up with a change just as if worked out anew', () => {
    const relief = cellsOf((x, north) => Number(disc(x, north, 3)));
    const whole = () => [...Array.from({ length: SIZE * SIZE }, (_, tile) =>
      groundLevels(SIZE, SIZE, relief, tile % SIZE, Math.floor(tile / SIZE))), lines(relief)];
    whole();
    relief.levelCells = cellsOf((x, north) => (disc(x, north, 1.3) ? 2 : Number(disc(x, north, 3) || disc(x - 3, north, 2)))).levelCells;
    const followed = whole();
    // Other ramps and ladders, though none, make it start over.
    relief.slopes = [...relief.slopes];
    relief.levelCells = [...relief.levelCells];
    expect(followed).toEqual(whole());
  });
});
