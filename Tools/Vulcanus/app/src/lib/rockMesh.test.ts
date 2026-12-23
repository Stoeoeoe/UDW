import { beforeEach, describe, expect, it } from 'vitest';
import { createElevationLayer, createFlatRelief } from './mapElevation';
import { testMap } from './buildings/mapPlacement.fixture';
import { ROCK_GRID, rockFootprint, rockHeightAt } from './rockMesh';
import { rockSurface } from './rockSurfaces';
import { loadTestRockTypes, rockTypesFor, TEST_TALL_ROCK_TYPE } from './rockType.fixture';
import type { Map as GameMap } from '../types/schema';

// Eight by four tiles of flat ground at level 1, with a ridge rising steeply from the west to eight levels at the east.
function ridge(id = 'test:ridge'): GameMap {
  const map = { ...testMap(id, []), width: 8, height: 4 };
  map.layers = [createElevationLayer([])];
  map.relief = { ...createFlatRelief(8, 4), rockHeights: new Array(8 * 4 * 16).fill(0) };
  map.relief.levelCells = map.relief.levelCells.map(() => 1);
  for (let row = 0; row < 16; row++)
    for (let column = 0; column < 32; column++) map.relief.rockHeights![row * 32 + column] = Math.round(column * 4 * 1.2);
  map.relief.rockTypes = rockTypesFor(map.relief.rockHeights!);
  return map;
}

beforeEach(loadTestRockTypes);

describe('the ragged rock surface', () => {
  it('builds the same rock for the same map, and other rock for another', () => {
    const a = rockSurface(ridge())!;
    expect(rockSurface(ridge('test:other'))!.heights).not.toEqual(a.heights);
    expect(rockSurface(ridge())!.heights).toEqual(a.heights);
  });

  it('is built again only for a relief that changes it', () => {
    const map = ridge();
    const rock = rockSurface(map);
    const changed = (change: (relief: NonNullable<GameMap['relief']>) => void) => {
      const relief = structuredClone(map.relief!);
      change(relief);
      return rockSurface({ ...map, relief });
    };
    expect(changed((relief) => { relief.rockPieces = []; })).toBe(rock);
    expect(changed((relief) => { relief.rockHeights![40] += 8; })).not.toBe(rock);
    // One cell is enough: the ground under the rock follows its cells.
    expect(changed((relief) => { relief.levelCells = relief.levelCells.map((level, cell) => (cell === 3 ? 2 : level)); })).not.toBe(rock);
  });

  it('stands on the ground, and breaks a steep face into layers of ledges and risers', () => {
    const map = ridge();
    const rock = rockSurface(map)!;
    expect(rock.columns).toBe(8 * ROCK_GRID + 1);
    for (let index = 0; index < rock.heights.length; index++) expect(rock.heights[index]).toBeGreaterThanOrEqual(1);
    // Along the middle row, rises between neighbouring points come in two kinds: near-flat ledges and steep risers.
    const row = 2 * ROCK_GRID;
    const rises = [];
    for (let column = ROCK_GRID; column < 7 * ROCK_GRID; column++)
      rises.push((rock.heights[row * rock.columns + column + 1] - rock.heights[row * rock.columns + column]) * ROCK_GRID);
    expect(rises.filter((rise) => rise < 0.8).length).toBeGreaterThan(rises.length / 5);
    expect(rises.filter((rise) => rise > 1.6).length).toBeGreaterThan(rises.length / 5);
    expect(rockHeightAt(rock, 6, 2)).toBeGreaterThan(5);
  });

  it('stands rocks on its faces and rims, which only ever raise it', () => {
    // A block of rock five levels high in the middle of flat ground.
    const map = { ...testMap('test:block', []), width: 8, height: 8 };
    map.layers = [createElevationLayer([])];
    map.relief = { ...createFlatRelief(8, 8), rockHeights: new Array(8 * 8 * 16).fill(0) };
    for (let row = 10; row < 22; row++) for (let column = 10; column < 22; column++) map.relief.rockHeights![row * 32 + column] = 80;
    map.relief.rockTypes = rockTypesFor(map.relief.rockHeights!);
    const rock = rockSurface(map)!;
    const raised = [...rock.standing.keys()].filter((index) => rock.standing[index]);
    expect(raised.length).toBeGreaterThan(0);
    for (const index of raised) {
      expect(rock.rock[index]).toBe(1);
      expect(rock.heights[index]).toBeGreaterThan(rock.faces[index]);
    }
    for (let index = 0; index < rock.heights.length; index++)
      if (!rock.standing[index]) expect(rock.heights[index]).toBe(rock.faces[index]);
    // Rocks along the rim stand above the flat top; its middle stays as painted.
    expect(Math.max(...rock.heights)).toBeGreaterThan(Math.max(...rock.faces));
    expect(rock.standing[4 * ROCK_GRID * rock.columns + 4 * ROCK_GRID]).toBe(0);
  });

  it('goes on under the sea it stands in, deeper the further out, and leaves its footprint alone', () => {
    // A block of rock three levels high in the middle of open sea.
    const map = { ...testMap('test:sea-rock', []), width: 8, height: 8 };
    map.layers = [createElevationLayer([])];
    map.relief = { ...createFlatRelief(8, 8), rockHeights: new Array(8 * 8 * 16).fill(0) };
    map.relief.levelCells = map.relief.levelCells.map(() => -1);
    for (let row = 12; row < 20; row++) for (let column = 12; column < 20; column++) map.relief.rockHeights![row * 32 + column] = 48;
    map.relief.rockTypes = rockTypesFor(map.relief.rockHeights!);
    const rock = rockSurface(map)!;
    const footprint = rockFootprint(rock, 8, 8);
    const sunk = [...rock.rock.keys()].filter((index) => rock.rock[index] && rock.heights[index] < -0.0625);
    expect(sunk.length).toBeGreaterThan(0);
    expect(Math.min(...sunk.map((index) => rock.heights[index]))).toBeLessThan(-0.7);
    // Next to sunken rock nothing lies at the surface but the rock standing out of it.
    for (const index of sunk)
      for (const beside of [index - 1, index + 1, index - rock.columns, index + rock.columns])
        if (!rock.rock[beside]) expect(rock.heights[beside]).toBeLessThan(-0.7);
    for (const index of sunk) {
      const [column, row] = [index % rock.columns, Math.floor(index / rock.columns)];
      const texel = 16 / ROCK_GRID;
      const around = [-1, 0].flatMap((dy) => [-1, 0].map((dx) => footprint[(row * texel + dy) * 128 + column * texel + dx]));
      expect(around.every(Boolean)).toBe(false);
    }
  });

  it('knows how high each separate piece of rock rises', () => {
    // A low rock beside a tall one, with open ground between.
    const map = { ...testMap('test:two', []), width: 12, height: 6 };
    map.layers = [createElevationLayer([])];
    map.relief = { ...createFlatRelief(12, 6), rockHeights: new Array(12 * 6 * 16).fill(0) };
    for (let row = 6; row < 18; row++) {
      for (let column = 4; column < 14; column++) map.relief.rockHeights![row * 48 + column] = 80;
      for (let column = 26; column < 38; column++) map.relief.rockHeights![row * 48 + column] = 18;
    }
    map.relief.rockTypes = rockTypesFor(map.relief.rockHeights!);
    const { mountains, columns } = rockSurface(map)!;
    const at = (x: number, north: number) => mountains[north * ROCK_GRID * columns + x * ROCK_GRID];
    expect(at(2, 3)).toBeGreaterThan(4);
    expect(at(8, 3)).toBeGreaterThan(0.5);
    expect(at(8, 3)).toBeLessThan(2);
    expect(at(5, 3)).toBe(0);
  });

  it('has no rock where none stands above the ground', () => {
    const map = ridge();
    map.relief!.rockHeights!.fill(16);
    expect(rockSurface(map)).toBeNull();
    // A new relief, as the editor makes for every change: surfaces are kept per relief.
    map.relief = { ...map.relief!, rockHeights: [40, ...map.relief!.rockHeights!.slice(1)] };
    expect(rockHeightAt(rockSurface(map)!, 6, 2)).toBeNaN();
  });

  it('blends two rock types over about a tile where they meet', () => {
    // The ridge's west half is the test rock, its east half the tall test rock.
    const map = ridge();
    map.relief!.rockTypes = map.relief!.rockTypes!.map((type, cell) => (type && cell % 32 >= 16 ? TEST_TALL_ROCK_TYPE.id : type));
    const rock = rockSurface(map)!;
    expect(rock.types.map(({ id }) => id)).toEqual(['test:rock', TEST_TALL_ROCK_TYPE.id]);
    const row = 2 * ROCK_GRID;
    const tall = (x: number) => rock.weights[(row * rock.columns + x * ROCK_GRID) * 2 + 1];
    expect(tall(2)).toBe(0);
    expect(tall(6)).toBe(1);
    expect(tall(4)).toBeGreaterThan(0.3);
    expect(tall(4)).toBeLessThan(0.7);
    for (let point = 0; point < rock.columns * rock.rows; point++)
      expect(rock.weights[2 * point] + rock.weights[2 * point + 1]).toBeCloseTo(1, 5);
    // The east half breaks into the tall rock's layers, so its surface differs from all-one-type rock there.
    expect(rockHeightAt(rock, 6.3, 2)).not.toBeCloseTo(rockHeightAt(rockSurface(ridge())!, 6.3, 2), 3);
  });

  it('refuses rock of a type the terrain palette does not list', () => {
    const map = ridge();
    map.relief!.rockTypes = rockTypesFor(map.relief!.rockHeights!, 'test:missing');
    expect(() => rockSurface(map)).toThrow("rock of type 'test:missing', which the terrain palette does not list");
  });
});
