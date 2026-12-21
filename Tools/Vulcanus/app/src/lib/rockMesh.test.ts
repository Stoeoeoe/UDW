import { beforeEach, describe, expect, it } from 'vitest';
import { createElevationLayer, createFlatRelief } from './mapElevation';
import { testMap } from './buildings/mapPlacement.fixture';
import { ROCK_GRID, rockHeightAt, rockSurface } from './rockMesh';
import { loadTestRockType } from './rockType.fixture';
import type { Map as GameMap } from '../types/schema';

// Eight by four tiles of flat ground at level 1, with a ridge rising steeply from the west to eight levels at the east.
function ridge(id = 'test:ridge'): GameMap {
  const map = { ...testMap(id, []), width: 8, height: 4 };
  map.layers = [createElevationLayer([])];
  map.relief = { ...createFlatRelief(8, 4), rockHeights: new Array(8 * 4 * 16).fill(0) };
  map.relief.levels.fill(1);
  for (let row = 0; row < 16; row++)
    for (let column = 0; column < 32; column++) map.relief.rockHeights![row * 32 + column] = Math.round(column * 4 * 1.2);
  return map;
}

beforeEach(loadTestRockType);

describe('the ragged rock surface', () => {
  it('builds the same rock for the same map, and other rock for another', () => {
    const a = rockSurface(ridge())!;
    expect(rockSurface(ridge())!.heights).toEqual(a.heights);
    expect(rockSurface(ridge('test:other'))!.heights).not.toEqual(a.heights);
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

  it('has no rock where none stands above the ground', () => {
    const map = ridge();
    map.relief!.rockHeights!.fill(16);
    expect(rockSurface(map)).toBeNull();
    // A new relief, as the editor makes for every change: surfaces are kept per relief.
    map.relief = { ...map.relief!, rockHeights: [40, ...map.relief!.rockHeights!.slice(1)] };
    expect(rockHeightAt(rockSurface(map)!, 6, 2)).toBeNaN();
  });
});
