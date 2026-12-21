import { describe, expect, it } from 'vitest';
import { deserializeMap, serializeMap } from './mapMigration';
import { brushRockHeights, groundTexels, storeRockHeights } from './rockHeights';
import { createElevationLayer, createFlatRelief } from './mapElevation';
import { testMap } from './buildings/mapPlacement.fixture';
import type { Map as GameMap } from '../types/schema';

// Two by one tiles: 8 by 4 cells.
function rocky(): GameMap {
  const map = { ...testMap('test:rocky', []), width: 2, height: 1 };
  map.layers = [createElevationLayer([])];
  map.relief = { ...createFlatRelief(2, 1), rockHeights: new Array(32).fill(0) };
  // A rock two levels high on the east tile's north-west cell, and one a texel high beside it.
  map.relief.rockHeights![4] = 32;
  map.relief.rockHeights![5] = 1;
  return map;
}

describe('rock heights', () => {
  it('saves as runs and loads back cell for cell', () => {
    const saved = JSON.parse(JSON.stringify(serializeMap(rocky())));
    expect(saved.relief.rockHeights).toEqual({ cellsPerTile: 4, rle: [0, 4, 32, 1, 1, 1, 0, 26] });
    expect(deserializeMap(saved).relief!.rockHeights).toEqual(rocky().relief!.rockHeights);
  });

  it('leaves the field out of a map without rock', () => {
    const map = rocky();
    map.relief!.rockHeights!.fill(0);
    expect(serializeMap(map).relief).not.toHaveProperty('rockHeights');
  });

  it.each([
    ['too few heights', (rle: number[]) => (rle[rle.length - 1] -= 2), '30 rock heights, not 32'],
    ['a height above the highest', (rle: number[]) => (rle[2] = 513), 'rock height 513 at cell 4,0'],
    ['a fraction of a texel', (rle: number[]) => (rle[4] = 0.5), 'rock height 0.5 at cell 5,0'],
  ])('refuses %s', (_, defect, message) => {
    const saved = JSON.parse(JSON.stringify(serializeMap(rocky())));
    defect(saved.relief.rockHeights.rle);
    expect(() => deserializeMap(saved)).toThrow(message);
  });

  it('grows from the ground, full across the hard core and fading to none at the edge', () => {
    // Two tiles, the west at level 0 and the east at level 1: 8 by 4 cells.
    const relief = { ...createFlatRelief(2, 1), rockHeights: new Array(32).fill(0) };
    relief.levels[1] = 1;
    const ground = groundTexels(relief, 2, 1);
    expect([ground[0], ground[4]]).toEqual([0, 16]);
    const exact = Float32Array.from(relief.rockHeights);
    // A brush four cells across, half of it hard, centred on the corner between the two tiles' middle rows.
    brushRockHeights(exact, ground, 8, { x: 4, y: 2 }, 2, 0.5, 8);
    expect(storeRockHeights(exact, relief.rockHeights)).toBe(true);
    const row = (y: number) => relief.rockHeights.slice(y * 8, y * 8 + 8);
    // The cells next to the centre get the whole step, from their ground (16 on the east tile); the next ring out only
    // part, from its ground too; beyond, none.
    expect(row(1)).toEqual([0, 0, 3, 8, 24, 19, 0, 0]);
    expect(row(0)).toEqual([0, 0, 0, 3, 19, 0, 0, 0]);
  });

  it('lowers rock and takes it away once it reaches the ground', () => {
    const relief = { ...createFlatRelief(1, 1), rockHeights: new Array(16).fill(0) };
    relief.levels[0] = 1;
    relief.rockHeights[5] = 20;
    const ground = groundTexels(relief, 1, 1);
    const exact = Float32Array.from(relief.rockHeights);
    brushRockHeights(exact, ground, 4, { x: 1.5, y: 1.5 }, 1, 0.9, -3);
    storeRockHeights(exact, relief.rockHeights);
    expect(relief.rockHeights[5]).toBe(17);
    brushRockHeights(exact, ground, 4, { x: 1.5, y: 1.5 }, 1, 0.9, -3);
    storeRockHeights(exact, relief.rockHeights);
    expect(relief.rockHeights[5]).toBe(0);
    expect(storeRockHeights(exact, relief.rockHeights)).toBe(false);
  });
});
