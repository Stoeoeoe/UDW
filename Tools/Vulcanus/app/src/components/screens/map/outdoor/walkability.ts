import type { Map as GameMap } from '../../../../types/schema';
import type { Building } from '../../../../types/building';
import { footprintCells } from '../../../../lib/buildings/mapPlacement';
import { CELLS_PER_TILE } from '../../../../lib/groundWeights';
import { TEXELS_PER_TILE } from '../../../../lib/rockHeights';
import { cutTiles, tileLevels } from '../../../../lib/reliefCells';
import { decodeWaterMask } from '../../../../lib/waterMask';

export type WalkabilityKind = 'walkable' | 'ramp' | 'ladder' | 'cliff' | 'sea' | 'water' | 'rock' | 'building';

/**
 * Classifies every tile of an outdoor map in row-major top-down order (`y * width + x`)
 * using the terrain rules: sea levels, cliffs that run through a tile, ramps, ladders, rock heights,
 * drawn water covering over half a tile, and placed building footprints.
 */
export function computeOutdoorWalkability(
  map: GameMap,
  buildings: readonly Building[],
  tileSize: number,
): WalkabilityKind[] {
  const { width, height, relief } = map;
  const result = new Array<WalkabilityKind>(width * height).fill('walkable');

  const ladderSet = new Set<string>();
  for (const foot of relief?.ladders ?? []) {
    ladderSet.add(`${foot.x},${foot.y}`);
  }

  // Water coverage per tile (>50% of tile pixels).
  const waterBlocked = new Uint8Array(width * height);
  for (const layer of map.layers) {
    if (layer.kind !== 'water' || layer.visible === false || !layer.waterMask || !layer.waterBodies?.length) continue;
    const pixels = decodeWaterMask(layer.waterMask);
    const pxWidth = width * tileSize;
    const half = (tileSize * tileSize) / 2;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let count = 0;
        for (let py = 0; py < tileSize; py++) {
          const rowOffset = (y * tileSize + py) * pxWidth + x * tileSize;
          for (let px = 0; px < tileSize; px++) {
            if (pixels[rowOffset + px] !== 0) count++;
          }
        }
        if (count > half) waterBlocked[y * width + x] = 1;
      }
    }
  }

  // Placed building footprints.
  const buildingBlocked = new Uint8Array(width * height);
  for (const layer of map.layers) {
    if (layer.kind !== 'building' || layer.visible === false) continue;
    for (const instance of layer.buildings ?? []) {
      const building = buildings.find((entry) => entry.id === instance.buildingId);
      if (!building) continue;
      for (const cell of footprintCells(building)) {
        const tx = instance.x + cell.x;
        const ty = instance.y + cell.y;
        if (tx >= 0 && tx < width && ty >= 0 && ty < height) {
          buildingBlocked[ty * width + tx] = 1;
        }
      }
    }
  }

  const cellsWide = width * CELLS_PER_TILE;
  const rockHeights = relief?.rockHeights;
  const levels = relief && tileLevels(relief, width);
  const cut = relief && cutTiles(relief, width);

  for (let y = 0; y < height; y++) {
    const north = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const reliefIdx = north * width + x;
      const level = levels?.[reliefIdx] ?? 0;

      if (level < 0) {
        result[idx] = 'sea';
        continue;
      }
      if (buildingBlocked[idx]) {
        result[idx] = 'building';
        continue;
      }
      if (waterBlocked[idx]) {
        result[idx] = 'water';
        continue;
      }
      if (cut?.[reliefIdx]) {
        result[idx] = 'cliff';
        continue;
      }
      if (rockHeights) {
        const ground = level * TEXELS_PER_TILE;
        // Sample the middle 2x2 cells (matches Unity's tile-centre rock blocking).
        let isRock = false;
        for (let cy = 1; cy <= 2 && !isRock; cy++) {
          for (let cx = 1; cx <= 2 && !isRock; cx++) {
            const cellIdx = (y * CELLS_PER_TILE + cy) * cellsWide + (x * CELLS_PER_TILE + cx);
            if ((rockHeights[cellIdx] ?? 0) > ground) isRock = true;
          }
        }
        if (isRock) {
          result[idx] = 'rock';
          continue;
        }
      }
      if (ladderSet.has(`${x},${north}`)) {
        result[idx] = 'ladder';
        continue;
      }
      if ((relief?.slopes[reliefIdx] ?? 0) !== 0) {
        result[idx] = 'ramp';
        continue;
      }
      result[idx] = 'walkable';
    }
  }

  return result;
}
