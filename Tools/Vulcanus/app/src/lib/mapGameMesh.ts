import type { Map as GameMap } from '../types/schema';
import type { TerrainType } from '../types/editor';
import { CELLS_PER_TILE, FULL_WEIGHT, usesGroundWeights } from './groundWeights';
import { heightAt } from './islandRelief';
import { getWaterBitmap } from './waterMaskCache';
import { groundTexels, TEXELS_PER_TILE } from './rockHeights';

/**
 * An outdoor map's terrain as one coloured mesh for the game view, in tiles: x east, y up (height, one level per tile),
 * z south, so the game camera's shear shows a point at height h, h tiles further up the screen. Each cell (4×4 per
 * tile) is a top at its tile's height, ramps included, in its terrains' colours blended by weight; sea and drawn
 * water are flat water; where neighbouring tiles' tops do not meet, a wall in the cliff colour joins them. Rock
 * raises the cells' corners into a smooth height field: its steep parts, and any part over water, are rock grey lit
 * from the upper left; its gentle tops keep the ground's colour, lit the same way, so a mound reads.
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
const ROCK = [0.8, 0.78, 0.72];
/** Rock rising more than this per tile across shows as rock, not as the ground painted on it. */
const STEEP = 1;
/** Towards the light: from the west, above, and a little from the south, so faces towards the camera are mid-lit. */
const LIGHT = (() => {
  const length = Math.hypot(-0.5, 1, 0.35);
  return [-0.5 / length, 1 / length, 0.35 / length];
})();

export function buildMapGameMesh(map: GameMap, terrainTypes: readonly TerrainType[], tileSize: number): MapGameMesh {
  const { width, height } = map;
  const levels = map.relief?.levels;
  const slopes = map.relief?.slopes;
  // The height of a tile's top at a point in it, from its south-west corner, in tiles; water at its surface.
  const top = (tile: number, x: number, y: number) => {
    if (!levels || !slopes) return 0;
    if (levels[tile] < 0) return SEA_SURFACE;
    return slopes[tile] ? heightAt(levels, slopes, tile, x, y) : levels[tile];
  };

  const colors = cellColors(map, terrainTypes, tileSize);
  const rock = rockCorners(map);
  const cellsWide = width * CELLS_PER_TILE;
  const quadsPerTile = CELLS_PER_TILE * CELLS_PER_TILE;
  const topQuads = width * height * quadsPerTile;
  // Walls go to growable arrays (there are few); tops straight into typed arrays.
  const wallPositions: number[] = [];
  const wallColors: number[] = [];
  const wall = (corners: number[][], color: number[]) => {
    for (const [x, y, h] of corners) {
      wallPositions.push(x, h, -y);
      wallColors.push(color[0], color[1], color[2]);
    }
  };
  for (let tile = 0; tile < width * height; tile++) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    // Walls to the east and north neighbours where the tops do not meet along the shared edge.
    if (tx + 1 < width) {
      const east = tile + 1;
      const [a0, a1, b0, b1] = [top(tile, 1, 0), top(tile, 1, 1), top(east, 0, 0), top(east, 0, 1)];
      if (a0 !== b0 || a1 !== b1)
        wall([[tx + 1, ty, a0], [tx + 1, ty + 1, a1], [tx + 1, ty + 1, b1], [tx + 1, ty, b0]], shade(CLIFF, 0.7));
    }
    if (ty + 1 < height) {
      const north = tile + width;
      const [a0, a1, b0, b1] = [top(tile, 0, 1), top(tile, 1, 1), top(north, 0, 0), top(north, 1, 0)];
      // A wall facing south, towards the camera, when the higher ground lies north.
      if (a0 !== b0 || a1 !== b1)
        wall([[tx, ty + 1, a0], [tx + 1, ty + 1, a1], [tx + 1, ty + 1, b1], [tx, ty + 1, b0]],
          shade(CLIFF, b0 + b1 > a0 + a1 ? 0.9 : 0.6));
    }
  }

  const quads = topQuads + wallPositions.length / 12;
  const positions = new Float32Array(quads * 12);
  const colorValues = new Float32Array(quads * 12);
  const indices = new Uint32Array(quads * 6);
  const step = 1 / CELLS_PER_TILE;
  const side = CELLS_PER_TILE + 1;
  const corner = new Float32Array(side * side);
  const raised = new Uint8Array(side * side);
  const color = [0, 0, 0];
  let vertex = 0;
  for (let tile = 0; tile < width * height; tile++) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    for (let cy = 0; cy <= CELLS_PER_TILE; cy++)
      for (let cx = 0; cx <= CELLS_PER_TILE; cx++) {
        const at = cy * side + cx;
        corner[at] = top(tile, cx * step, cy * step);
        const rockTop = rock ? rock[(ty * CELLS_PER_TILE + cy) * (cellsWide + 1) + tx * CELLS_PER_TILE + cx] : NaN;
        raised[at] = Number(rockTop > corner[at]);
        if (raised[at]) corner[at] = rockTop;
      }
    for (let cy = 0; cy < CELLS_PER_TILE; cy++)
      for (let cx = 0; cx < CELLS_PER_TILE; cx++) {
        const cell = (ty * CELLS_PER_TILE + cy) * cellsWide + tx * CELLS_PER_TILE + cx;
        const [sw, se, ne, nw] = QUAD_CORNERS.map(([dx, dy]) => (cy + dy) * side + cx + dx);
        color[0] = colors[cell * 3];
        color[1] = colors[cell * 3 + 1];
        color[2] = colors[cell * 3 + 2];
        if (raised[sw] || raised[se] || raised[ne] || raised[nw]) {
          // Rise per tile east and north across the cell.
          const east = (corner[se] + corner[ne] - corner[sw] - corner[nw]) / (2 * step);
          const north = (corner[nw] + corner[ne] - corner[sw] - corner[se]) / (2 * step);
          const length = Math.hypot(east, 1, north);
          const lit = Math.max(0, (-east * LIGHT[0] + LIGHT[1] + north * LIGHT[2]) / length);
          if (Math.hypot(east, north) > STEEP || (levels?.[tile] ?? 0) < 0)
            for (let channel = 0; channel < 3; channel++) color[channel] = ROCK[channel] * (0.55 + 0.45 * lit);
          else {
            // The ground's colour as it would look flat, lighter or darker as the slope turns to or from the light.
            const shading = Math.min(1.15, 0.55 + (0.45 * lit) / LIGHT[1]);
            for (let channel = 0; channel < 3; channel++) color[channel] *= shading;
          }
        }
        // Corners south-west, south-east, north-east, north-west, wound to face up.
        for (const [dx, dy] of QUAD_CORNERS) {
          const at = vertex * 3;
          positions[at] = tx + (cx + dx) * step;
          positions[at + 1] = corner[(cy + dy) * side + cx + dx];
          positions[at + 2] = -(ty + (cy + dy) * step);
          colorValues.set(color, at);
          vertex++;
        }
      }
  }
  positions.set(wallPositions, vertex * 3);
  colorValues.set(wallColors, vertex * 3);
  for (let quad = 0; quad < quads; quad++) {
    const [first, at] = [quad * 4, quad * 6];
    indices[at] = first;
    indices[at + 1] = first + 1;
    indices[at + 2] = first + 2;
    indices[at + 3] = first;
    indices[at + 4] = first + 2;
    indices[at + 5] = first + 3;
  }
  return { positions, colors: colorValues, indices };
}

const QUAD_CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;

/** Each cell's colour as three channels, row-major from the south-west: its terrains blended by weight, or water. */
function cellColors(map: GameMap, terrainTypes: readonly TerrainType[], tileSize: number): Float32Array {
  const { width, height } = map;
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const cells = cellsWide * cellsHigh;
  const colors = new Float32Array(cells * 3);
  const painted = new Uint8Array(cells);
  const rgb = new Map(terrainTypes.map(({ id, color }) => [id, hexColor(color)]));
  const paint = (cell: number, color: readonly number[]) => colors.set(color, cell * 3);
  // Cells are stored from the north-west; the mesh counts rows from the south.
  const fromSouth = (index: number) =>
    (cellsHigh - 1 - Math.floor(index / cellsWide)) * cellsWide + (index % cellsWide);

  const ground = map.layers.find((layer) => usesGroundWeights(map, layer));
  for (const { terrainId, weights } of ground?.groundWeights?.materials ?? []) {
    const color = rgb.get(terrainId) ?? UNPAINTED;
    for (let index = 0; index < weights.length; index++) {
      const weight = weights[index];
      if (weight === 0) continue;
      const cell = fromSouth(index);
      for (let channel = 0; channel < 3; channel++) colors[cell * 3 + channel] += (color[channel] * weight) / FULL_WEIGHT;
      painted[cell] = 1;
    }
  }
  for (let cell = 0; cell < cells; cell++) if (!painted[cell]) paint(cell, UNPAINTED);

  // Sea tiles, then each cell mostly under drawn water.
  const levels = map.relief?.levels;
  if (levels)
    for (let cell = 0; cell < cells; cell++) {
      const tile = Math.floor(Math.floor(cell / cellsWide) / CELLS_PER_TILE) * width
        + Math.floor((cell % cellsWide) / CELLS_PER_TILE);
      if (levels[tile] < 0) paint(cell, SEA);
    }
  const cellPixels = tileSize / CELLS_PER_TILE;
  for (const layer of map.layers) {
    if (layer.kind !== 'water' || !layer.waterMask) continue;
    const mask = getWaterBitmap(layer.id, layer.waterMask);
    for (let index = 0; index < cells; index++) {
      const left = (index % cellsWide) * cellPixels;
      const topRow = Math.floor(index / cellsWide) * cellPixels;
      let wet = 0;
      for (let py = 0; py < cellPixels; py++)
        for (let px = 0; px < cellPixels; px++) if (mask[(topRow + py) * layer.waterMask.width + left + px]) wet++;
      if (wet * 2 > cellPixels * cellPixels) paint(fromSouth(index), POND);
    }
  }
  return colors;
}

/**
 * The rock's height at every cell corner, in tiles, row-major from the south-west with one more corner than cells
 * each way: the average of the four cells round it, each at its rock or its ground whichever is higher. NaN where no
 * cell round the corner has rock above its ground. Null when the map has no rock.
 */
function rockCorners(map: GameMap): Float32Array | null {
  const { relief, width, height } = map;
  if (!relief?.rockHeights) return null;
  const heights = relief.rockHeights;
  const ground = groundTexels(relief, width, height);
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const corners = new Float32Array((cellsWide + 1) * (cellsHigh + 1)).fill(NaN);
  for (let gy = 0; gy <= cellsHigh; gy++)
    for (let gx = 0; gx <= cellsWide; gx++) {
      let sum = 0;
      let count = 0;
      let rocky = false;
      for (const [x, y] of [[gx - 1, gy - 1], [gx, gy - 1], [gx - 1, gy], [gx, gy]]) {
        if (x < 0 || y < 0 || x >= cellsWide || y >= cellsHigh) continue;
        // Cells are stored from the north-west; corners count rows from the south.
        const index = (cellsHigh - 1 - y) * cellsWide + x;
        rocky ||= heights[index] > ground[index];
        sum += Math.max(heights[index], ground[index]);
        count++;
      }
      if (rocky) corners[gy * (cellsWide + 1) + gx] = sum / count / TEXELS_PER_TILE;
    }
  return corners;
}

/** The height of the surface the game view draws at a map point given in tiles from the south-west, in tiles. */
export function surfaceHeight(map: GameMap, x: number, north: number): number {
  const { relief, width, height } = map;
  if (!relief) return 0;
  const column = Math.min(Math.max(Math.floor(x), 0), width - 1);
  const row = Math.min(Math.max(Math.floor(north), 0), height - 1);
  const tile = row * width + column;
  const ground =
    relief.levels[tile] < 0 ? SEA_SURFACE : heightAt(relief.levels, relief.slopes, tile, x - column, north - row);
  if (!relief.rockHeights) return ground;
  // The rock of the cell under the point, as a level, not the smoothed surface the mesh draws.
  const cellsWide = width * CELLS_PER_TILE;
  const cellX = Math.min(Math.max(Math.floor(x * CELLS_PER_TILE), 0), cellsWide - 1);
  const cellRow = Math.min(Math.max(Math.floor((height - north) * CELLS_PER_TILE), 0), height * CELLS_PER_TILE - 1);
  const rock = relief.rockHeights[cellRow * cellsWide + cellX];
  return rock > 0 ? Math.max(ground, rock / TEXELS_PER_TILE) : ground;
}

const shade = (color: number[], amount: number) => color.map((channel) => channel * amount);

function hexColor(hex: string): number[] {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => channel / 255);
}
