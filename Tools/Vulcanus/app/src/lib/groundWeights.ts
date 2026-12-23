import type { GroundWeights, Layer, Map as GameMap } from '../types/schema';

/** A cell's weights add up to this, unless no terrain covers it. */
export const FULL_WEIGHT = 255;
/** Cells along each side of a tile; Unity's ground painter uses the same grid. */
export const CELLS_PER_TILE = 4;
/** The baked island's road tiles, which keep their own terrain grid. */
export const ROADS_LAYER_ID = 'island-roads';

/** Stored form: each terrain's cell weights as [value, run, value, run, ...] runs, row-major from the top-left. */
export interface WireGroundWeights {
  width: number;
  height: number;
  cellsPerTile: number;
  materials: { terrainId: string; rle: number[] }[];
}

/** Whether the layer is an outdoor map's main terrain layer, whose ground is stored as weights. */
export function usesGroundWeights(map: GameMap, layer: Layer): boolean {
  return layer.kind === 'terrain' && layer.id !== ROADS_LAYER_ID && map.metadata?.locationType !== 'Indoor';
}

/** The index of the cell in the tile's cells (cx, cy), row-major from the top-left of the map. */
export function cellIndex(width: number, x: number, y: number, cx: number, cy: number): number {
  return (y * CELLS_PER_TILE + cy) * width * CELLS_PER_TILE + x * CELLS_PER_TILE + cx;
}

/** The terrain carrying the most weight over the tile's cells, or null where none covers it. */
export function mainTerrainAt(ground: GroundWeights, width: number, x: number, y: number): string | null {
  let main: string | null = null;
  let heaviest = 0;
  for (const { terrainId, weights } of ground.materials) {
    let total = 0;
    for (let cy = 0; cy < CELLS_PER_TILE; cy++)
      for (let cx = 0; cx < CELLS_PER_TILE; cx++) total += weights[cellIndex(width, x, y, cx, cy)];
    if (total > heaviest) {
      heaviest = total;
      main = terrainId;
    }
  }
  return main;
}

/** The main terrain of each tile, in the layout of terrainData. */
export function mainTerrainGrid(ground: GroundWeights, width: number, height: number): (string | null)[][] {
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => mainTerrainAt(ground, width, x, y)),
  );
}

/** Covers the tile's cells with the terrain alone, or with none. */
export function setTileTerrain(ground: GroundWeights, width: number, height: number, x: number, y: number, terrainId: string | null) {
  let material = terrainId === null ? undefined : ground.materials.find((entry) => entry.terrainId === terrainId);
  if (terrainId !== null && !material) {
    material = { terrainId, weights: new Array<number>(width * height * CELLS_PER_TILE ** 2).fill(0) };
    ground.materials.push(material);
  }
  for (let cy = 0; cy < CELLS_PER_TILE; cy++)
    for (let cx = 0; cx < CELLS_PER_TILE; cx++) {
      const index = cellIndex(width, x, y, cx, cy);
      for (const entry of ground.materials) entry.weights[index] = entry === material ? FULL_WEIGHT : 0;
    }
}

/** Weights covering each tile with the terrain the grid names, alone. */
export function groundWeightsFromTerrain(terrain: (string | null)[][], width: number, height: number): GroundWeights {
  const ground: GroundWeights = { materials: [] };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const terrainId = terrain[y]?.[x] ?? null;
      if (terrainId !== null) setTileTerrain(ground, width, height, x, y, terrainId);
    }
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
  return { width, height, cellsPerTile: CELLS_PER_TILE, materials };
}

/** Restores stored weights, refusing ones that do not fit the map or do not add up per cell. */
export function decodeGroundWeights(wire: WireGroundWeights, width: number, height: number, mapId: string): GroundWeights {
  if (wire.width !== width || wire.height !== height)
    throw new Error(`Map '${mapId}' has ground weights for ${wire.width}×${wire.height} tiles, not ${width}×${height}.`);
  if (wire.cellsPerTile !== CELLS_PER_TILE)
    throw new Error(`Map '${mapId}' has ground weights at ${wire.cellsPerTile} cells per tile, not ${CELLS_PER_TILE}.`);
  const cellCount = width * height * CELLS_PER_TILE ** 2;
  const materials = wire.materials.map(({ terrainId, rle }) => {
    const weights: number[] = [];
    for (let i = 0; i < rle.length; i += 2) for (let run = 0; run < rle[i + 1]; run++) weights.push(rle[i]);
    if (weights.length !== cellCount)
      throw new Error(`Map '${mapId}' has ${weights.length} ground weights for terrain '${terrainId}', not ${cellCount}.`);
    return { terrainId, weights };
  });
  const cellsWide = width * CELLS_PER_TILE;
  for (let index = 0; index < cellCount; index++) {
    const sum = materials.reduce((total, { weights }) => total + weights[index], 0);
    if (sum !== 0 && sum !== FULL_WEIGHT)
      throw new Error(
        `Map '${mapId}' has ground weights adding up to ${sum} at cell ${index % cellsWide},${Math.floor(index / cellsWide)}.`,
      );
  }
  return { materials };
}

/**
 * Adds the terrain's weight around a point given in cells, most at the centre and fading to none at the radius.
 * Strength 1 adds a full weight at the centre. A cell keeps at most two terrains, so the painted one pushes out the
 * lighter of the others; a cell no terrain covered takes the painted one whole. Returns the indices of changed tiles.
 */
export function brushGroundWeights(
  ground: GroundWeights,
  width: number,
  height: number,
  centre: { x: number; y: number },
  radius: number,
  terrainId: string,
  strength: number,
): Set<number> {
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  let target = ground.materials.find((entry) => entry.terrainId === terrainId);
  if (!target) {
    target = { terrainId, weights: new Array<number>(cellsWide * cellsHigh).fill(0) };
    ground.materials.push(target);
  }
  const copied = new Set<object>();
  const write = (entry: (typeof ground.materials)[number], index: number, weight: number) => {
    if (entry.weights[index] === weight) return;
    if (!copied.has(entry)) {
      // Spread, as `slice` is many times slower on the store's frozen arrays.
      entry.weights = [...entry.weights];
      copied.add(entry);
    }
    entry.weights[index] = weight;
  };
  const changed = new Set<number>();
  const minX = Math.max(0, Math.floor(centre.x - radius));
  const maxX = Math.min(cellsWide - 1, Math.ceil(centre.x + radius));
  const minY = Math.max(0, Math.floor(centre.y - radius));
  const maxY = Math.min(cellsHigh - 1, Math.ceil(centre.y + radius));
  for (let cy = minY; cy <= maxY; cy++)
    for (let cx = minX; cx <= maxX; cx++) {
      const distance = Math.hypot(cx + 0.5 - centre.x, cy + 0.5 - centre.y);
      if (distance >= radius) continue;
      const t = 1 - distance / radius;
      const added = Math.round(strength * t * t * (3 - 2 * t) * FULL_WEIGHT);
      const index = cy * cellsWide + cx;
      const before = target.weights[index];
      if (added <= 0 || before === FULL_WEIGHT) continue;
      // The heaviest other terrain keeps what the painted one leaves; every further one goes.
      let other: (typeof ground.materials)[number] | null = null;
      for (const entry of ground.materials)
        if (entry !== target && entry.weights[index] > 0 && (!other || entry.weights[index] > other.weights[index]))
          other = entry;
      const weight = other ? Math.min(FULL_WEIGHT, before + added) : FULL_WEIGHT;
      for (const entry of ground.materials) if (entry !== target && entry !== other) write(entry, index, 0);
      write(target, index, weight);
      if (other) write(other, index, FULL_WEIGHT - weight);
      changed.add(Math.floor(cy / CELLS_PER_TILE) * width + Math.floor(cx / CELLS_PER_TILE));
    }
  return changed;
}
