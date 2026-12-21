import { describe, expect, it } from 'vitest';
import { deserializeMap, serializeMap } from './mapMigration';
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
});
