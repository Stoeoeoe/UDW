import type { Map as GameMap } from '../types/schema';
import type { TerrainType } from '../types/editor';
import { CLIFF_PIXELS, cliffLines, groundLevels } from './cliffLine';
import { CELLS_PER_TILE, FULL_WEIGHT, usesGroundWeights } from './groundWeights';
import { heightAt } from './islandRelief';
import { getWaterBitmap } from './waterMaskCache';
import { tileLevels } from './reliefCells';
import { rockHeightAt, rockSurface } from './rockMesh';

/**
 * An outdoor map's terrain as one coloured mesh for the game view, in tiles: x east, y up (height, one level per tile),
 * z south, so the game camera's shear shows a point at height h, h tiles further up the screen. Each cell (4×4 per
 * tile) is a top at its tile's height, ramps included, in its terrains' colours blended by weight; sea and drawn
 * water are flat water; where neighbouring tiles' tops do not meet, a wall in the cliff colour joins them. Rock is
 * drawn on its own (`rockArt`).
 *
 * With `cliffColor`, the cliffs are drawn (`cliffArt`): the ground ends along their lines (`cliffLine`), and the walls
 * that stand along those lines, under the art, take that colour.
 */
export interface MapGameMesh {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  /** Where each top vertex lies on the ground image (`mapGroundTexture`), across and north from the south-west; walls 0. */
  uvs: Float32Array;
  /** How many indices the tops take, from the start; the walls follow. */
  topIndices: number;
  /** Each cell's ground colour (see `cellColors`), for rock tops that show the ground. */
  groundColors: Float32Array;
}

/** The sea's surface, a texel under level 0 as in the game. */
export const SEA_SURFACE = -1 / 16;
const SEA = [0.18, 0.43, 0.6];
const POND = [0.29, 0.56, 0.72];
const CLIFF = [0.54, 0.46, 0.38];
const UNPAINTED = [0.5, 0.5, 0.5];
export function buildMapGameMesh(
  map: GameMap,
  terrainTypes: readonly TerrainType[],
  tileSize: number,
  cliffColor?: string,
): MapGameMesh {
  const { width, height } = map;
  const levels = map.relief && tileLevels(map.relief, width);
  const slopes = map.relief?.slopes;
  // The height of a tile's top at a point in it, from its south-west corner, in tiles; water at its surface.
  const top = (tile: number, x: number, y: number) => {
    if (!levels || !slopes) return 0;
    if (levels[tile] < 0) return SEA_SURFACE;
    return slopes[tile] ? heightAt(levels, slopes, tile, x, y) : levels[tile];
  };

  const colors = cellColors(map, terrainTypes, tileSize);
  const cellsWide = width * CELLS_PER_TILE;
  const quadsPerTile = CELLS_PER_TILE * CELLS_PER_TILE;
  // The tiles whose ground a cliff line cuts or widens.
  const shaped = new Map<number, GroundRun[]>();
  if (cliffColor && map.relief)
    for (let tile = 0; tile < width * height; tile++) {
      const pixels = groundLevels(width, height, map.relief, tile % width, Math.floor(tile / width));
      if (pixels) shaped.set(tile, groundRuns(map, pixels, tile));
    }
  const topQuads = (width * height - shaped.size) * quadsPerTile
    + [...shaped.values()].reduce((sum, runs) => sum + runs.length, 0);
  // Walls go to growable arrays (there are few); tops straight into typed arrays.
  const wallPositions: number[] = [];
  const wallColors: number[] = [];
  const wall = (corners: number[][], color: number[]) => {
    for (const [x, y, h] of corners) {
      wallPositions.push(x, h, -y);
      wallColors.push(color[0], color[1], color[2]);
    }
  };
  // Drawn cliffs replace the walls of everything that stands above the shore.
  const drawn = (...tops: number[]) => !!cliffColor && Math.max(...tops) > 0;
  for (let tile = 0; tile < width * height; tile++) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    // Walls to the east and north neighbours where the tops do not meet along the shared edge.
    if (tx + 1 < width) {
      const east = tile + 1;
      const [a0, a1, b0, b1] = [top(tile, 1, 0), top(tile, 1, 1), top(east, 0, 0), top(east, 0, 1)];
      if ((a0 !== b0 || a1 !== b1) && !drawn(a0, a1, b0, b1))
        wall([[tx + 1, ty, a0], [tx + 1, ty + 1, a1], [tx + 1, ty + 1, b1], [tx + 1, ty, b0]], shade(CLIFF, 0.7));
    }
    if (ty + 1 < height) {
      const north = tile + width;
      const [a0, a1, b0, b1] = [top(tile, 0, 1), top(tile, 1, 1), top(north, 0, 0), top(north, 1, 0)];
      // A wall facing south, towards the camera, when the higher ground lies north.
      if ((a0 !== b0 || a1 !== b1) && !drawn(a0, a1, b0, b1))
        wall([[tx, ty + 1, a0], [tx + 1, ty + 1, a1], [tx + 1, ty + 1, b1], [tx, ty + 1, b0]],
          shade(CLIFF, b0 + b1 > a0 + a1 ? 0.9 : 0.6));
    }
  }

  if (cliffColor && map.relief) {
    const color = hexColor(cliffColor).map(linear);
    // A hair north of the line, behind the art.
    for (const line of cliffLines(width, height, map.relief))
      for (let at = 0; at + 1 < line.length; at++) {
        const [a, b] = [line[at], line[at + 1]];
        wall([[a.x, a.north + 0.02, a.below], [b.x, b.north + 0.02, b.below], [b.x, b.north + 0.02, b.top], [a.x, a.north + 0.02, a.top]], color);
      }
  }

  const quads = topQuads + wallPositions.length / 12;
  const positions = new Float32Array(quads * 12);
  const colorValues = new Float32Array(quads * 12);
  const uvs = new Float32Array(quads * 8);
  const indices = new Uint32Array(quads * 6);
  const step = 1 / CELLS_PER_TILE;
  const side = CELLS_PER_TILE + 1;
  const corner = new Float32Array(side * side);
  let vertex = 0;
  for (let tile = 0; tile < width * height; tile++) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    const runs = shaped.get(tile);
    if (runs) {
      for (const run of runs)
        for (const [x, north, h, u, v] of run.corners) {
          positions.set([x, h, -north], vertex * 3);
          uvs.set([u / width, v / height], vertex * 2);
          colorValues.set(colors.subarray(run.cell * 3, run.cell * 3 + 3), vertex * 3);
          vertex++;
        }
      continue;
    }
    for (let cy = 0; cy <= CELLS_PER_TILE; cy++)
      for (let cx = 0; cx <= CELLS_PER_TILE; cx++) corner[cy * side + cx] = top(tile, cx * step, cy * step);
    for (let cy = 0; cy < CELLS_PER_TILE; cy++)
      for (let cx = 0; cx < CELLS_PER_TILE; cx++) {
        const cell = (ty * CELLS_PER_TILE + cy) * cellsWide + tx * CELLS_PER_TILE + cx;
        // Corners south-west, south-east, north-east, north-west, wound to face up.
        for (const [dx, dy] of QUAD_CORNERS) {
          const at = vertex * 3;
          positions[at] = tx + (cx + dx) * step;
          positions[at + 1] = corner[(cy + dy) * side + cx + dx];
          positions[at + 2] = -(ty + (cy + dy) * step);
          uvs[vertex * 2] = (tx + (cx + dx) * step) / width;
          uvs[vertex * 2 + 1] = (ty + (cy + dy) * step) / height;
          colorValues[at] = colors[cell * 3];
          colorValues[at + 1] = colors[cell * 3 + 1];
          colorValues[at + 2] = colors[cell * 3 + 2];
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
  return { positions, colors: colorValues, indices, uvs, topIndices: topQuads * 6, groundColors: colors };
}

const QUAD_CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;

interface GroundRun {
  /** South-west, south-east, north-east, north-west: x, north, height, and where on the ground image it looks. */
  corners: number[][];
  /** The cell whose flat colour it takes. */
  cell: number;
}

/**
 * A shaped tile's top, as runs along its pixel rows. A pixel at another level than the tile's shows the nearest tile of
 * that level, mirrored across their edge, so the ground runs on up to the cliff line.
 */
function groundRuns(map: GameMap, pixels: Uint8Array, tile: number): GroundRun[] {
  const { width, height } = map;
  const { slopes } = map.relief!;
  const levels = tileLevels(map.relief!, width);
  const [tx, ty] = [tile % width, Math.floor(tile / width)];
  const nearby: { column: number; row: number; level: number }[] = [];
  for (let row = Math.max(ty - 1, 0); row <= Math.min(ty + 1, height - 1); row++)
    for (let column = Math.max(tx - 1, 0); column <= Math.min(tx + 1, width - 1); column++)
      if (slopes[row * width + column] === 0) nearby.push({ column, row, level: Math.max(levels[row * width + column], 0) });
  const own = { column: tx, row: ty, level: Math.max(levels[tile], 0) };
  // The tile whose level comes closest to the pixel's, the nearest of those.
  const sourceOf = (level: number, x: number, north: number) => {
    if (level === own.level) return own;
    let [best, bestOff, bestAway] = [own, Infinity, Infinity];
    for (const other of nearby) {
      const off = Math.abs(other.level - level);
      if (off > bestOff) continue;
      const dx = Math.max(other.column - x, 0, x - other.column - 1);
      const dy = Math.max(other.row - north, 0, north - other.row - 1);
      const away = dx * dx + dy * dy;
      if (off < bestOff || away < bestAway) [best, bestOff, bestAway] = [other, off, away];
    }
    return best;
  };
  // Where a point of this tile looks in the source tile: mirrored across the edge between them.
  const mirrored = (at: number, own: number, source: number) =>
    source === own ? at : 2 * (source > own ? own + 1 : own) - at;
  const runs: GroundRun[] = [];
  for (let py = 0; py < CLIFF_PIXELS; py++) {
    const north = ty + (py + 0.5) / CLIFF_PIXELS;
    const sources = Array.from({ length: CLIFF_PIXELS }, (_, px) =>
      sourceOf(pixels[py * CLIFF_PIXELS + px], tx + (px + 0.5) / CLIFF_PIXELS, north));
    for (let px = 0; px < CLIFF_PIXELS;) {
      const source = sources[px];
      let end = px + 1;
      while (end < CLIFF_PIXELS && sources[end] === source) end++;
      const from = source.row * width + source.column;
      const h = levels[from] < 0 ? SEA_SURFACE : levels[from];
      const [x0, x1] = [tx + px / CLIFF_PIXELS, tx + end / CLIFF_PIXELS];
      const [y0, y1] = [ty + py / CLIFF_PIXELS, ty + (py + 1) / CLIFF_PIXELS];
      const at = (x: number, y: number) => [x, y, h, mirrored(x, tx, source.column), mirrored(y, ty, source.row)];
      const corners = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
      const [u, v] = [(corners[0][3] + corners[2][3]) / 2, (corners[0][4] + corners[2][4]) / 2];
      runs.push({ corners, cell: Math.floor(v * CELLS_PER_TILE) * width * CELLS_PER_TILE + Math.floor(u * CELLS_PER_TILE) });
      px = end;
    }
  }
  return runs;
}

/** A colour's channel as the renderer takes vertex colours, so it shows as written. */
const linear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

/** Each cell's colour as three channels, row-major from the south-west: its terrains blended by weight, or water. */
export function cellColors(map: GameMap, terrainTypes: readonly TerrainType[], tileSize: number): Float32Array {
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

  const water = waterCells(map, tileSize);
  for (let cell = 0; cell < cells; cell++) if (water[cell]) paint(cell, water[cell] === WATER_SEA ? SEA : POND);
  return colors;
}

/** The height of the surface the game view draws at a map point given in tiles from the south-west, in tiles. */
export function surfaceHeight(map: GameMap, x: number, north: number): number {
  const { relief, width, height } = map;
  if (!relief) return 0;
  const column = Math.min(Math.max(Math.floor(x), 0), width - 1);
  const row = Math.min(Math.max(Math.floor(north), 0), height - 1);
  const tile = row * width + column;
  const levels = tileLevels(relief, width);
  const ground = levels[tile] < 0 ? SEA_SURFACE : heightAt(levels, relief.slopes, tile, x - column, north - row);
  const rock = rockSurface(map);
  const rockTop = rock ? rockHeightAt(rock, x, north) : NaN;
  return rockTop > ground ? rockTop : ground;
}

export const WATER_SEA = 1;
export const WATER_POND = 2;
export const SEA_COLOR: readonly number[] = SEA;
export const POND_COLOR: readonly number[] = POND;

/** Each cell's water, row-major from the south-west: sea tiles, then each cell mostly under drawn water; 0 is dry. */
export function waterCells(map: GameMap, tileSize: number): Uint8Array {
  const { width, height } = map;
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const cells = cellsWide * cellsHigh;
  const water = new Uint8Array(cells);
  const levels = map.relief && tileLevels(map.relief, width);
  if (levels)
    for (let cell = 0; cell < cells; cell++) {
      const tile = Math.floor(Math.floor(cell / cellsWide) / CELLS_PER_TILE) * width
        + Math.floor((cell % cellsWide) / CELLS_PER_TILE);
      if (levels[tile] < 0) water[cell] = WATER_SEA;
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
      // The mask's rows run from the north.
      if (wet * 2 > cellPixels * cellPixels)
        water[(cellsHigh - 1 - Math.floor(index / cellsWide)) * cellsWide + (index % cellsWide)] = WATER_POND;
    }
  }
  return water;
}

const shade = (color: number[], amount: number) => color.map((channel) => channel * amount);

function hexColor(hex: string): number[] {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => channel / 255);
}
