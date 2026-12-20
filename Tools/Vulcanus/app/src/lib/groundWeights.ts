import type { GroundWeights, Layer, Map as GameMap } from '../types/schema';

/** A tile's weights add up to this, unless no terrain covers it. */
export const FULL_WEIGHT = 255;
/** The baked island's road tiles, which keep their own terrain grid. */
export const ROADS_LAYER_ID = 'island-roads';

/** Stored form: each terrain's weights as [value, run, value, run, ...] runs, row-major from the top-left. */
export interface WireGroundWeights {
  width: number;
  height: number;
  materials: { terrainId: string; rle: number[] }[];
}

/** Whether the layer is an outdoor map's main terrain layer, whose ground is stored as weights. */
export function usesGroundWeights(map: GameMap, layer: Layer): boolean {
  return layer.kind === 'terrain' && layer.id !== ROADS_LAYER_ID && map.metadata?.locationType !== 'Indoor';
}

/** The terrain carrying the most weight on the tile, or null where none covers it. */
export function mainTerrainId(ground: GroundWeights, index: number): string | null {
  let main: string | null = null;
  let heaviest = 0;
  for (const { terrainId, weights } of ground.materials)
    if (weights[index] > heaviest) {
      heaviest = weights[index];
      main = terrainId;
    }
  return main;
}

/** The main terrain of each tile, in the layout of terrainData. */
export function mainTerrainGrid(ground: GroundWeights, width: number, height: number): (string | null)[][] {
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => mainTerrainId(ground, y * width + x)),
  );
}

/** Covers the tile with the terrain alone, or with none. */
export function setTileTerrain(ground: GroundWeights, tileCount: number, index: number, terrainId: string | null) {
  for (const material of ground.materials) material.weights[index] = 0;
  if (terrainId === null) return;
  let material = ground.materials.find((entry) => entry.terrainId === terrainId);
  if (!material) {
    material = { terrainId, weights: new Array<number>(tileCount).fill(0) };
    ground.materials.push(material);
  }
  material.weights[index] = FULL_WEIGHT;
}

/** Weights covering each tile with the terrain the grid names, alone. */
export function groundWeightsFromTerrain(terrain: (string | null)[][], width: number, height: number): GroundWeights {
  const ground: GroundWeights = { materials: [] };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) setTileTerrain(ground, width * height, y * width + x, terrain[y]?.[x] ?? null);
  return ground;
}

export function encodeGroundWeights(ground: GroundWeights, width: number, height: number): WireGroundWeights {
  const materials = ground.materials
    .filter(({ weights }) => weights.some((weight) => weight > 0))
    .map(({ terrainId, weights }) => {
      const rle: number[] = [];
      for (const weight of weights) {
        if (rle.length > 0 && rle[rle.length - 2] === weight) rle[rle.length - 1]++;
        else rle.push(weight, 1);
      }
      return { terrainId, rle };
    });
  return { width, height, materials };
}

/** Restores stored weights, refusing ones that do not fit the map or do not add up per tile. */
export function decodeGroundWeights(wire: WireGroundWeights, width: number, height: number, mapId: string): GroundWeights {
  if (wire.width !== width || wire.height !== height)
    throw new Error(`Map '${mapId}' has ground weights for ${wire.width}×${wire.height} tiles, not ${width}×${height}.`);
  const tileCount = width * height;
  const materials = wire.materials.map(({ terrainId, rle }) => {
    const weights: number[] = [];
    for (let i = 0; i < rle.length; i += 2) for (let run = 0; run < rle[i + 1]; run++) weights.push(rle[i]);
    if (weights.length !== tileCount)
      throw new Error(`Map '${mapId}' has ${weights.length} ground weights for terrain '${terrainId}', not ${tileCount}.`);
    return { terrainId, weights };
  });
  for (let index = 0; index < tileCount; index++) {
    const sum = materials.reduce((total, { weights }) => total + weights[index], 0);
    if (sum !== 0 && sum !== FULL_WEIGHT)
      throw new Error(`Map '${mapId}' has ground weights adding up to ${sum} at tile ${index % width},${Math.floor(index / width)}.`);
  }
  return { materials };
}
