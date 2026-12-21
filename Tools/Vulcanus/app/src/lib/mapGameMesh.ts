import type { Map as GameMap } from '../types/schema';
import type { TerrainType } from '../types/editor';
import { CELLS_PER_TILE, FULL_WEIGHT, usesGroundWeights } from './groundWeights';
import { heightAt } from './islandRelief';
import { decodeWaterMask } from './waterMask';

/**
 * An outdoor map's terrain as one coloured mesh for the game view, in tiles: x east, y up (height, one level per tile),
 * z south, so the game camera's shear shows a point at height h, h tiles further up the screen. Each cell (4×4 per
 * tile) is a top at its tile's height, ramps included, in its terrains' colours blended by weight; sea and drawn
 * water are flat water; where neighbouring tiles' tops do not meet, a wall in the cliff colour joins them.
 */
export interface MapGameMesh {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

/** The sea's surface, a texel under level 0 as in the game. */
export const SEA_SURFACE = -1 / 16;
const SEA = [0.18, 0.43, 0.6];
const POND = [0.29, 0.56, 0.72];
const CLIFF = [0.54, 0.46, 0.38];
const UNPAINTED = [0.5, 0.5, 0.5];

export function buildMapGameMesh(map: GameMap, terrainTypes: readonly TerrainType[], tileSize: number): MapGameMesh {
  const { width, height } = map;
  const relief = map.relief ?? {
    levels: Array<number>(width * height).fill(0),
    slopes: Array<number>(width * height).fill(0),
    ladders: [],
  };
  const sea = (tile: number) => relief.levels[tile] < 0;
  // The height of a tile's top at a point in it, from its south-west corner, in tiles; water at its surface.
  const top = (tile: number, x: number, y: number) =>
    sea(tile) ? SEA_SURFACE : heightAt(relief.levels, relief.slopes, tile, x, y);

  const colors = cellColors(map, terrainTypes, tileSize);
  const positions: number[] = [];
  const colorValues: number[] = [];
  const indices: number[] = [];
  // A quad from four corners (x east, y north, h up), wound to face up or out.
  const quad = (corners: [number, number, number][], color: number[]) => {
    const first = positions.length / 3;
    for (const [x, y, h] of corners) {
      positions.push(x, h, -y);
      colorValues.push(...color);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };

  const step = 1 / CELLS_PER_TILE;
  for (let tile = 0; tile < width * height; tile++) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    for (let cy = 0; cy < CELLS_PER_TILE; cy++)
      for (let cx = 0; cx < CELLS_PER_TILE; cx++) {
        const [x0, y0] = [cx * step, cy * step];
        const [x1, y1] = [x0 + step, y0 + step];
        quad(
          [
            [tx + x0, ty + y0, top(tile, x0, y0)],
            [tx + x1, ty + y0, top(tile, x1, y0)],
            [tx + x1, ty + y1, top(tile, x1, y1)],
            [tx + x0, ty + y1, top(tile, x0, y1)],
          ],
          colors[(ty * CELLS_PER_TILE + cy) * width * CELLS_PER_TILE + tx * CELLS_PER_TILE + cx],
        );
      }
  }
  for (let tile = 0; tile < width * height; tile++) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    // Walls to the east and north neighbours where the tops do not meet along the shared edge.
    if (tx + 1 < width) {
      const east = tile + 1;
      const [a0, a1, b0, b1] = [top(tile, 1, 0), top(tile, 1, 1), top(east, 0, 0), top(east, 0, 1)];
      if (a0 !== b0 || a1 !== b1)
        quad([[tx + 1, ty, a0], [tx + 1, ty + 1, a1], [tx + 1, ty + 1, b1], [tx + 1, ty, b0]], shade(CLIFF, 0.7));
    }
    if (ty + 1 < height) {
      const north = tile + width;
      const [a0, a1, b0, b1] = [top(tile, 0, 1), top(tile, 1, 1), top(north, 0, 0), top(north, 1, 0)];
      // A wall facing south, towards the camera, when the higher ground lies north.
      if (a0 !== b0 || a1 !== b1)
        quad([[tx, ty + 1, a0], [tx + 1, ty + 1, a1], [tx + 1, ty + 1, b1], [tx, ty + 1, b0]],
          shade(CLIFF, b0 + b1 > a0 + a1 ? 0.9 : 0.6));
    }
  }
  return { positions: new Float32Array(positions), colors: new Float32Array(colorValues), indices: new Uint32Array(indices) };
}

/** Each cell's colour, row-major from the south-west: its terrains blended by weight, or water. */
function cellColors(map: GameMap, terrainTypes: readonly TerrainType[], tileSize: number): number[][] {
  const { width, height } = map;
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const colors: number[][] = Array.from({ length: cellsWide * cellsHigh }, () => [0, 0, 0]);
  const painted = new Uint8Array(colors.length);
  const rgb = new Map(terrainTypes.map(({ id, color }) => [id, hexColor(color)]));
  // Cells are stored from the north-west; the mesh counts rows from the south.
  const fromSouth = (index: number) =>
    (cellsHigh - 1 - Math.floor(index / cellsWide)) * cellsWide + (index % cellsWide);

  const ground = map.layers.find((layer) => usesGroundWeights(map, layer));
  for (const { terrainId, weights } of ground?.groundWeights?.materials ?? []) {
    const color = rgb.get(terrainId) ?? UNPAINTED;
    weights.forEach((weight, index) => {
      if (weight === 0) return;
      const cell = colors[fromSouth(index)];
      for (let channel = 0; channel < 3; channel++) cell[channel] += (color[channel] * weight) / FULL_WEIGHT;
      painted[fromSouth(index)] = 1;
    });
  }
  colors.forEach((cell, index) => {
    if (!painted[index]) cell.splice(0, 3, ...UNPAINTED);
  });

  // Sea tiles, then each cell mostly under drawn water.
  const levels = map.relief?.levels;
  if (levels)
    colors.forEach((cell, index) => {
      const tile = Math.floor(Math.floor(index / cellsWide) / CELLS_PER_TILE) * width
        + Math.floor((index % cellsWide) / CELLS_PER_TILE);
      if (levels[tile] < 0) cell.splice(0, 3, ...SEA);
    });
  const cellPixels = tileSize / CELLS_PER_TILE;
  for (const layer of map.layers) {
    if (layer.kind !== 'water' || !layer.waterMask) continue;
    const mask = decodeWaterMask(layer.waterMask);
    for (let index = 0; index < colors.length; index++) {
      const left = (index % cellsWide) * cellPixels;
      const topRow = Math.floor(index / cellsWide) * cellPixels;
      let wet = 0;
      for (let py = 0; py < cellPixels; py++)
        for (let px = 0; px < cellPixels; px++) if (mask[(topRow + py) * layer.waterMask.width + left + px]) wet++;
      if (wet * 2 > cellPixels * cellPixels) colors[fromSouth(index)].splice(0, 3, ...POND);
    }
  }
  return colors;
}

/** The height of the surface the game view draws at a map point given in tiles from the south-west, in tiles. */
export function surfaceHeight(map: GameMap, x: number, north: number): number {
  const { relief, width, height } = map;
  if (!relief) return 0;
  const column = Math.min(Math.max(Math.floor(x), 0), width - 1);
  const row = Math.min(Math.max(Math.floor(north), 0), height - 1);
  const tile = row * width + column;
  return relief.levels[tile] < 0 ? SEA_SURFACE : heightAt(relief.levels, relief.slopes, tile, x - column, north - row);
}

const shade = (color: number[], amount: number) => color.map((channel) => channel * amount);

function hexColor(hex: string): number[] {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => channel / 255);
}
