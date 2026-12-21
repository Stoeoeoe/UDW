import { describe, expect, it } from 'vitest';
import {
  brushGroundWeights,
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

describe('the soft ground brush', () => {
  const grass = () => groundWeightsFromTerrain([['grass', 'grass', 'grass']], 3, 1);
  const weightOf = (ground: ReturnType<typeof grass>, terrainId: string, cx: number, cy: number) =>
    ground.materials.find((entry) => entry.terrainId === terrainId)?.weights[cy * 12 + cx] ?? 0;

  it('adds most weight at its centre, fading out to its radius, and keeps every cell adding up', () => {
    const ground = grass();
    // Centred on the middle tile's middle, four cells across.
    const changed = brushGroundWeights(ground, 3, 1, { x: 6, y: 2 }, 4, 'sand', 0.5);
    expect(changed).toEqual(new Set([0, 1, 2]));
    const centre = weightOf(ground, 'sand', 5, 1);
    const edge = weightOf(ground, 'sand', 3, 1);
    expect(centre).toBeGreaterThan(edge);
    expect(edge).toBeGreaterThan(0);
    expect(weightOf(ground, 'sand', 0, 0)).toBe(0);
    for (let index = 0; index < 48; index++)
      expect(ground.materials.reduce((sum, { weights }) => sum + weights[index], 0)).toBe(255);
  });

  it('builds up over strokes until the painted terrain covers its cells', () => {
    const ground = grass();
    for (let stroke = 0; stroke < 20; stroke++) brushGroundWeights(ground, 3, 1, { x: 6, y: 2 }, 4, 'sand', 0.5);
    expect(weightOf(ground, 'sand', 5, 1)).toBe(255);
    expect(weightOf(ground, 'grass', 5, 1)).toBe(0);
    expect(mainTerrainGrid(ground, 3, 1)).toEqual([['grass', 'sand', 'grass']]);
  });

  it('pushes out the lighter of two terrains when a third is painted', () => {
    const ground = grass();
    brushGroundWeights(ground, 3, 1, { x: 6, y: 2 }, 4, 'sand', 0.3);
    const sandBefore = weightOf(ground, 'sand', 5, 1);
    brushGroundWeights(ground, 3, 1, { x: 6, y: 2 }, 4, 'dirt', 0.2);
    expect(weightOf(ground, 'sand', 5, 1)).toBe(0);
    expect(weightOf(ground, 'grass', 5, 1) + weightOf(ground, 'dirt', 5, 1)).toBe(255);
    expect(sandBefore).toBeGreaterThan(0);
  });

  it('fills a cell no terrain covered with the painted terrain whole', () => {
    const ground = groundWeightsFromTerrain([[null]], 1, 1);
    brushGroundWeights(ground, 1, 1, { x: 2, y: 2 }, 1, 'sand', 0.1);
    expect(ground.materials[0].weights[cellIndex(1, 0, 0, 1, 1)]).toBe(255);
  });
});
