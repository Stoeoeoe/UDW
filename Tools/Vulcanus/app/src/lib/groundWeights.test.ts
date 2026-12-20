import { describe, expect, it } from 'vitest';
import {
  decodeGroundWeights,
  encodeGroundWeights,
  groundWeightsFromTerrain,
  mainTerrainGrid,
  setTileTerrain,
} from './groundWeights';

describe('ground weights', () => {
  it('stores a terrain grid as full weights and reads the same main terrain back', () => {
    const terrain = [
      ['grass', 'grass', null],
      ['sand', 'grass', 'sand'],
    ];
    const ground = groundWeightsFromTerrain(terrain, 3, 2);
    expect(mainTerrainGrid(ground, 3, 2)).toEqual(terrain);

    const wire = encodeGroundWeights(ground, 3, 2);
    expect(wire.materials).toEqual([
      { terrainId: 'grass', rle: [255, 2, 0, 2, 255, 1, 0, 1] },
      { terrainId: 'sand', rle: [0, 3, 255, 1, 0, 1, 255, 1] },
    ]);
    expect(decodeGroundWeights(wire, 3, 2, 'test:map')).toEqual(ground);
  });

  it('takes the heavier terrain as the main one of a blended tile', () => {
    const ground = { materials: [{ terrainId: 'grass', weights: [100] }, { terrainId: 'sand', weights: [155] }] };
    expect(mainTerrainGrid(ground, 1, 1)).toEqual([['sand']]);
  });

  it('replaces a blended tile with one terrain and drops terrains no tile uses when saving', () => {
    const ground = { materials: [{ terrainId: 'grass', weights: [100] }, { terrainId: 'sand', weights: [155] }] };
    setTileTerrain(ground, 1, 0, 'dirt');
    expect(encodeGroundWeights(ground, 1, 1).materials).toEqual([{ terrainId: 'dirt', rle: [255, 1] }]);
  });

  it('refuses weights that do not fit the map or do not add up per tile', () => {
    const wire = { width: 2, height: 1, materials: [{ terrainId: 'grass', rle: [255, 1, 100, 1] }] };
    expect(() => decodeGroundWeights(wire, 2, 1, 'test:map')).toThrow(/adding up to 100 at tile 1,0/);
    expect(() => decodeGroundWeights(wire, 3, 1, 'test:map')).toThrow(/for 2×1 tiles, not 3×1/);
    expect(() =>
      decodeGroundWeights({ ...wire, materials: [{ terrainId: 'grass', rle: [255, 1] }] }, 2, 1, 'test:map'),
    ).toThrow(/1 ground weights for terrain 'grass', not 2/);
  });
});
