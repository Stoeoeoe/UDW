import { levelCellsOf } from './reliefCells';
import { describe, expect, it } from 'vitest';
import { cliffLines, groundLevels, type CliffLine } from './cliffLine';
import type { MapRelief } from '../types/schema';

const SIZE = 10;
/** A square map whose level at each tile `level` gives, rows from the south. */
function reliefOf(level: (x: number, y: number) => number): MapRelief {
  const levels = Array.from({ length: SIZE * SIZE }, (_, tile) => level(tile % SIZE, Math.floor(tile / SIZE)));
  return { levelCells: levelCellsOf(levels, SIZE, SIZE), slopes: levels.map(() => 0), ladders: [] };
}
const lines = (relief: MapRelief) => cliffLines(SIZE, SIZE, relief);
const points = (all: CliffLine[]) => all.flat();
const at = ({ x, north }: { x: number; north: number }) => `${x},${north}`;
/** How many pieces end at each end of a piece. */
function ends(all: CliffLine[]) {
  const count = new Map<string, number>();
  for (const line of all)
    for (const end of [line[0], line[line.length - 1]]) count.set(at(end), (count.get(at(end)) ?? 0) + 1);
  return [...count.values()];
}

const mound = (x: number, y: number) => (x >= 3 && x < 7 && y >= 3 && y < 7 ? 1 : 0);

describe('cliff lines', () => {
  it('runs a closed loop round higher ground, never more than half a tile from its edge', () => {
    const all = lines(reliefOf(mound));
    expect(ends(all).every((count) => count === 2)).toBe(true);
    for (const { x, north, top, below } of points(all)) {
      expect([top, below]).toEqual([1, 0]);
      // The distance to the outline of the square of higher tiles, from (3, 3) to (7, 7).
      const outside = Math.hypot(Math.max(3 - x, 0, x - 7), Math.max(3 - north, 0, north - 7));
      expect(outside || Math.min(x - 3, 7 - x, north - 3, 7 - north)).toBeLessThanOrEqual(0.5);
    }
  });

  it('marks where it turns and leaves those points in place', () => {
    // A square of higher ground: each corner is cut by a diagonal that turns off the straight sides.
    const turns = points(lines(reliefOf(mound))).filter((point) => point.turn);
    expect(turns.length).toBeGreaterThan(0);
    // All of them round the outer corners, at the middle of a tile edge.
    for (const { x, north, turn } of turns) {
      expect(turn).toBeCloseTo(Math.SQRT1_2);
      expect([x % 1, north % 1].sort()).toEqual([0, 0.5]);
    }
    // The higher ground the other way round turns into its corners.
    const hollow = points(lines(reliefOf((x, y) => 1 - mound(x, y)))).filter((point) => point.turn);
    expect(hollow.every(({ turn }) => turn! < 0)).toBe(true);
  });

  it('keeps straight along the tile edge at a ladder', () => {
    const relief = reliefOf((_, y) => (y >= 5 ? 1 : 0));
    relief.ladders = [{ x: 4, y: 4 }];
    const beside = points(lines(relief)).filter(({ x }) => x >= 4 && x <= 5);
    expect(beside.length).toBeGreaterThan(0);
    expect(beside.every(({ north }) => north === 5)).toBe(true);
  });

  it('leaves a ramp’s mouth open and slopes its sides down to the ground', () => {
    // A ramp rising east into a plateau, level ground north and south of it.
    const relief = reliefOf((x) => (x >= 5 ? 1 : 0));
    relief.slopes[4 * SIZE + 4] = 3;
    const around = lines(relief).filter((line) => line.every(({ x, north }) => x >= 4 && x <= 5 && north >= 4 && north <= 5));
    // Nothing along the mouth at x = 5; each side is a wall that grows from nothing at the foot of the ramp.
    expect(around.some((line) => line.every(({ x }) => x === 5))).toBe(false);
    for (const north of [4, 5]) {
      const side = around.find((line) => line.length === 2 && line.every((point) => point.north === north))!;
      const drop = Object.fromEntries(side.map(({ x, top, below }) => [x, top - below]));
      expect(drop).toEqual({ 4: 0, 5: 1 });
    }
  });

  it('ends at the map’s edge instead of running round it', () => {
    const all = lines(reliefOf((_, y) => (y >= 5 ? 1 : 0)));
    expect(points(all).every(({ north }) => north > 4 && north < 6)).toBe(true);
    const xs = points(all).map(({ x }) => x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, SIZE]);
  });

  it('draws two levels once, and splits where one of them steps away', () => {
    // Two levels up in the north; in the south-east the lower ground is one level up.
    const all = lines(reliefOf((x, y) => (y >= 6 ? 2 : x >= 5 ? 1 : 0)));
    const drops = (x: number) => all.flat().filter((point) => Math.abs(point.x - x) < 0.3).map(({ top, below }) => `${top}-${below}`);
    expect(new Set(drops(2))).toEqual(new Set(['2-0']));
    expect(new Set(drops(8))).toEqual(new Set(['2-1']));
    // The lower cliff leaves the higher one where the lower ground begins.
    const lower = all.flat().filter(({ top, below }) => top === 1 && below === 0);
    expect(Math.min(...lower.map(({ north }) => north))).toBeLessThan(1);
    expect(Math.max(...lower.map(({ north }) => north))).toBeGreaterThan(5.5);
  });

  it('cuts the ground’s corners to the line and leaves level tiles alone', () => {
    const relief = reliefOf(mound);
    expect(groundLevels(SIZE, SIZE, relief, 1, 1)).toBeNull();
    const corner = groundLevels(SIZE, SIZE, relief, 3, 3)!;
    // Rows from the south: the outer corner is gone, the inner one stands.
    expect([corner[0], corner[15 * 16 + 15]]).toEqual([0, 1]);
  });
});
