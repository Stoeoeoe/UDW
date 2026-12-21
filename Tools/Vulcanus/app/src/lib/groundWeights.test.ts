import { describe, expect, it } from 'vitest';
import {
  CELLS_PER_TILE,
  cellIndex,
  decodeGroundWeights,
  encodeGroundWeights,
  groundWeightsFromTerrain,
  mainTerrainGrid,
  setTileTerrain,
} from './groundWeights';

describe('ground weights', () => {
  it('stores a terrain grid as full weights on every cell and reads the same main terrain back', () => {
    const terrain = [
      ['grass', 'grass', null],
      ['sand', 'grass', 'sand'],
    ];
    const ground = groundWeightsFromTerrain(terrain, 3, 2);
    expect(mainTerrainGrid(ground, 3, 2)).toEqual(terrain);
    // The first row of cells: two grass tiles, then an empty one.
    expect(ground.materials[0].weights.slice(0, 12)).toEqual([...new Array(8).fill(255), 0, 0, 0, 0]);

    const wire = encodeGroundWeights(ground, 3, 2);
    expect(wire.cellsPerTile).toBe(CELLS_PER_TILE);
    expect(decodeGroundWeights(wire, 3, 2, 'test:map')).toEqual(ground);
  });

  it('takes the terrain covering most of a tile as its main terrain', () => {
    const ground = groundWeightsFromTerrain([['grass']], 1, 1);
    const sand = { terrainId: 'sand', weights: new Array<number>(16).fill(0) };
    ground.materials.push(sand);
    // Nine of sixteen cells turn to sand.
    for (const [cx, cy] of [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]]) {
      ground.materials[0].weights[cellIndex(1, 0, 0, cx, cy)] = 0;
      sand.weights[cellIndex(1, 0, 0, cx, cy)] = 255;
    }
    expect(mainTerrainGrid(ground, 1, 1)).toEqual([['sand']]);
  });

  it('replaces a tile with one terrain and drops terrains no cell uses when saving', () => {
    const ground = groundWeightsFromTerrain([['grass', 'sand']], 2, 1);
    setTileTerrain(ground, 2, 1, 1, 0, 'grass');
    expect(encodeGroundWeights(ground, 2, 1).materials).toEqual([{ terrainId: 'grass', rle: [255, 32] }]);
  });

  it('refuses weights that do not fit the map or do not add up per cell', () => {
    const wire = { width: 1, height: 1, cellsPerTile: 4, materials: [{ terrainId: 'grass', rle: [255, 1, 100, 1, 255, 14] }] };
    expect(() => decodeGroundWeights(wire, 1, 1, 'test:map')).toThrow(/adding up to 100 at cell 1,0/);
    expect(() => decodeGroundWeights(wire, 2, 1, 'test:map')).toThrow(/for 1×1 tiles, not 2×1/);
    expect(() => decodeGroundWeights({ ...wire, cellsPerTile: 1 }, 1, 1, 'test:map')).toThrow(/at 1 cells per tile, not 4/);
    expect(() =>
      decodeGroundWeights({ ...wire, materials: [{ terrainId: 'grass', rle: [255, 1] }] }, 1, 1, 'test:map'),
    ).toThrow(/1 ground weights for terrain 'grass', not 16/);
  });
});
