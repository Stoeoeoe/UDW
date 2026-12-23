import { CELLS_PER_TILE } from './groundWeights';
import { noiseField, randomStream, tileIndex, type TerrainCell } from './islandGeography';
import type {
  IslandInstance,
  IslandLandform,
  IslandRockMassLandform,
  IslandRockPiecesLandform,
  Tile,
} from './islandPlanningModel';
import { adjacentIslandCells, heightAt, isCliffEdge, islandRidgeProfile } from './islandRelief';
import {
  encodeRockHeights,
  encodeRockTypes,
  encodeRockVegetation,
  MAX_ROCK_HEIGHT,
  TEXELS_PER_TILE,
} from './rockHeights';
import { SEA_TOP } from './rockMesh';
import { ROCK_PIECE_DEFAULTS } from './rockPieces';
import type { RockPiece } from '../types/schema';

const VEGETATION_VALUE = {
  bare: 0,
  natural: 1,
  lush: 2,
} as const;

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export interface GeneratedIslandRocks {
  rockHeights?: { cellsPerTile: typeof CELLS_PER_TILE; rle: number[] };
  rockTypes?: { cellsPerTile: typeof CELLS_PER_TILE; ids: string[]; rle: number[] };
  rockVegetation?: { cellsPerTile: typeof CELLS_PER_TILE; rle: number[] };
  rockPieces?: RockPiece[];
  rockMassCells: ReadonlyMap<string, number>;
  rockPieceCounts: ReadonlyMap<string, { placed: number; target: number }>;
}

/**
 * Computes exact Euclidean distance (in tiles) from every tile to the nearest tile in `targets`,
 * capped at `maxDist` tiles via a bounded local search around the mask.
 */
function distanceToTiles(
  width: number,
  height: number,
  targets: ReadonlySet<number>,
  maxDist: number,
): Float32Array {
  const dist = new Float32Array(width * height).fill(maxDist);
  const reach = Math.ceil(maxDist);
  for (const tile of targets) {
    const tx = tile % width;
    const ty = Math.floor(tile / width);
    const minY = Math.max(0, ty - reach);
    const maxY = Math.min(height - 1, ty + reach);
    const minX = Math.max(0, tx - reach);
    const maxX = Math.min(width - 1, tx + reach);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - tx, y - ty);
        const idx = y * width + x;
        if (d < dist[idx]) dist[idx] = d;
      }
    }
  }
  return dist;
}

/**
 * Generates painted rock masses (`rockHeights`, `rockTypes`, `rockVegetation`) and standalone
 * procedural rock pieces (`rockPieces`) from the archetype's enabled rock landforms.
 * - Shifts rock formations away from reserved roads/sites/buildings/ponds so they aren't sliced in half.
 * - Applies smooth distance-field tapering around reserved tiles instead of hard blocky cutouts.
 * - Respects oblique-camera border margins so tall stacks/spires never clip at the map edge.
 * - Frames sea pieces near the shoreline and keeps land boulders off cliff edges.
 */
export function generateIslandRocks({
  width,
  height,
  terrain,
  elevation,
  slopes,
  instances,
  landforms,
  seed,
}: {
  width: number;
  height: number;
  terrain: readonly TerrainCell[];
  elevation: readonly number[];
  slopes: readonly number[];
  instances: readonly IslandInstance[];
  landforms: readonly IslandLandform[];
  seed: number;
}): GeneratedIslandRocks {
  const rockMasses = landforms.filter(
    (entry): entry is IslandRockMassLandform => entry.enabled && entry.kind === 'rockMass',
  );
  const pieceGroups = landforms.filter(
    (entry): entry is IslandRockPiecesLandform => entry.enabled && entry.kind === 'rockPieces',
  );

  // Separate major structural features (roads, landings, ponds, buildings, large footprints) from small scattered props.
  const allReserved = new Set<number>();
  const structuralReserved = new Set<number>();
  for (const instance of instances) {
    const isStructural =
      instance.geometry !== 'point' ||
      instance.corridor.length > 0 ||
      instance.footprint.length > 1 ||
      Boolean(instance.boat) ||
      Boolean(instance.outline) ||
      Boolean(instance.centerline?.length) ||
      Boolean(instance.roadSegments?.length);
    const tiles: Tile[] = [
      instance.anchor,
      ...instance.footprint,
      ...instance.clearance,
      ...instance.corridor,
      ...(instance.boat ? [instance.boat] : []),
      ...(instance.centerline ?? []),
      ...(instance.roadSegments ?? []).flatMap((segment) => [
        ...segment.centerline,
        ...(segment.corridor ?? []),
      ]),
    ];
    for (const tile of tiles) {
      const idx = tileIndex(tile, width);
      allReserved.add(idx);
      if (isStructural) structuralReserved.add(idx);
    }
  }

  // Water distance from nearest land tile (1 = directly adjacent to land).
  const waterDist = new Int16Array(width * height).fill(-1);
  const waterQueue: number[] = [];
  for (let cell = 0; cell < terrain.length; cell++) {
    if (terrain[cell] !== 0) {
      waterDist[cell] = 0;
      waterQueue.push(cell);
    }
  }
  for (let head = 0; head < waterQueue.length; head++) {
    const cell = waterQueue[head];
    for (const next of adjacentIslandCells(cell, width, height)) {
      if (waterDist[next] >= 0) continue;
      waterDist[next] = waterDist[cell] + 1;
      waterQueue.push(next);
    }
  }

  const rockMassCells = new Map<string, number>();
  let rockHeights: GeneratedIslandRocks['rockHeights'];
  let rockTypes: GeneratedIslandRocks['rockTypes'];
  let rockVegetation: GeneratedIslandRocks['rockVegetation'];
  const paintedRockTiles = new Set<number>();

  if (rockMasses.length > 0) {
    const cellsWide = width * CELLS_PER_TILE;
    const cellsHigh = height * CELLS_PER_TILE;
    const cellCount = cellsWide * cellsHigh;
    const heights = new Array<number>(cellCount).fill(0);
    const types = new Array<string>(cellCount).fill('');
    const vegetation = new Array<number>(cellCount).fill(1);
    const ground = new Float32Array(cellCount);

    for (let cy = 0; cy < cellsHigh; cy++) {
      for (let cx = 0; cx < cellsWide; cx++) {
        const tx = Math.floor(cx / CELLS_PER_TILE);
        const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
        const tile = ty * width + tx;
        if (elevation[tile] < 0) continue;
        const lx = ((cx % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
        const ly = 1 - ((cy % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
        ground[cy * cellsWide + cx] = heightAt(elevation, slopes, tile, lx, ly) * TEXELS_PER_TILE;
      }
    }

    // Distance fields for smooth rock tapering instead of hard blocky tile cutouts.
    const distStructural = distanceToTiles(width, height, structuralReserved, 4);
    const distAny = distanceToTiles(width, height, allReserved, 3);
    const sampleBilinear = (field: Float32Array, gx: number, gy: number) => {
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(gx)));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(gy)));
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, gx - x0));
      const fy = Math.max(0, Math.min(1, gy - y0));
      const a = field[y0 * width + x0] * (1 - fx) + field[y0 * width + x1] * fx;
      const b = field[y1 * width + x0] * (1 - fx) + field[y1 * width + x1] * fx;
      return a * (1 - fy) + b * fy;
    };

    for (const mass of rockMasses) {
      const profile = islandRidgeProfile(mass, width, height, seed);
      const noise = noiseField(width, height, 6, randomStream(seed, `rock-mass/${mass.id}`));
      const detailNoise = noiseField(width, height, 3, randomStream(seed, `rock-detail/${mass.id}`));
      const vegValue = VEGETATION_VALUE[mass.vegetation];

      // Pick the best nearby shift so the rock formation avoids roads/sites instead of being sliced down the middle.
      const shiftX = Math.round(width * 0.14);
      const shiftY = Math.round(height * 0.1);
      const candidateOffsets: [number, number][] = [
        [0, 0],
        [-shiftX, 0],
        [shiftX, 0],
        [0, shiftY],
        [0, -shiftY],
        [-shiftX, shiftY],
        [shiftX, shiftY],
        [-shiftX, -shiftY],
        [shiftX, -shiftY],
      ];
      let bestOffset: [number, number] = [0, 0];
      let bestScore = -Infinity;
      for (const [ox, oy] of candidateOffsets) {
        let score = 0;
        for (let ty = 1; ty < height - 1; ty += 2) {
          for (let tx = 1; tx < width - 1; tx += 2) {
            const sx = tx - ox;
            const sy = ty - oy;
            if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
            const w = profile(sy * width + sx);
            if (w < 0.2) continue;
            const tile = ty * width + tx;
            if (terrain[tile] === 0) {
              score -= w * 0.8;
            } else if (distStructural[tile] < 1.2) {
              score -= w * 4.0;
            } else if (distAny[tile] < 0.6) {
              score -= w * 1.2;
            } else {
              score += w * 1.5;
            }
          }
        }
        // Slight preference for staying near the requested area.
        score -= (Math.abs(ox) / width + Math.abs(oy) / height) * 8;
        if (score > bestScore) {
          bestScore = score;
          bestOffset = [ox, oy];
        }
      }

      const [offX, offY] = bestOffset;
      let painted = 0;

      for (let cy = 0; cy < cellsHigh; cy++) {
        for (let cx = 0; cx < cellsWide; cx++) {
          const gx = (cx + 0.5) / CELLS_PER_TILE - 0.5;
          const gy = height - 0.5 - (cy + 0.5) / CELLS_PER_TILE;
          const tx = Math.floor(cx / CELLS_PER_TILE);
          const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
          const tile = ty * width + tx;
          if (terrain[tile] === 0 || allReserved.has(tile)) continue;

          // Sample shifted ridge profile at smooth tile coordinates.
          const sx = Math.round(gx - offX);
          const sy = Math.round(gy - offY);
          if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
          const base = profile(sy * width + sx);
          if (base <= 0) continue;

          // Smooth distance-field falloff around roads/buildings/landings (wide) and small props (tight).
          const structTaper = smoothstep(0.65, 2.25, sampleBilinear(distStructural, gx, gy));
          const propTaper = smoothstep(0.35, 1.35, sampleBilinear(distAny, gx, gy));
          const clearance = Math.min(structTaper, propTaper);
          if (clearance <= 0.02) continue;

          // Organic silhouette with two noise octaves.
          const warp = 0.58 + 0.65 * noise({ x: gx, y: gy }) + 0.25 * (detailNoise({ x: gx, y: gy }) - 0.5);
          const strength = Math.min(1, base * warp * clearance);
          if (strength < 0.16) continue;

          const cell = cy * cellsWide + cx;
          const raised = Math.min(
            MAX_ROCK_HEIGHT,
            Math.round(ground[cell] + mass.height * TEXELS_PER_TILE * strength),
          );
          if (raised <= ground[cell]) continue;
          painted++;
          if (raised > heights[cell]) {
            heights[cell] = raised;
            types[cell] = mass.rockTypeId;
            if (vegValue !== 1) vegetation[cell] = vegValue;
            paintedRockTiles.add(tile);
          }
        }
      }
      rockMassCells.set(mass.id, painted);
    }

    if (heights.some((value) => value > 0)) {
      rockHeights = encodeRockHeights(heights);
      rockTypes = encodeRockTypes(types);
      if (vegetation.some((value) => value !== 1)) {
        rockVegetation = encodeRockVegetation(vegetation);
      }
    }
  }

  const rockPieceCounts = new Map<string, { placed: number; target: number }>();
  const placedPieces: RockPiece[] = [];

  if (pieceGroups.length > 0) {
    const boatTiles = new Set<number>();
    for (const instance of instances) {
      if (!instance.boat) continue;
      for (const tile of [instance.boat, ...instance.corridor]) {
        boatTiles.add(tileIndex(tile, width));
      }
    }
    const distBoat = distanceToTiles(width, height, boatTiles, 3);
    const relief = { width, elevation, slopes };
    const isShore = (cell: number) => {
      const isWater = terrain[cell] === 0;
      return adjacentIslandCells(cell, width, height).some(
        (neighbor) => (terrain[neighbor] === 0) !== isWater,
      );
    };
    const isFlatAwayFromCliffs = (cell: number) => {
      if (slopes[cell] !== 0) return false;
      const x = cell % width;
      const y = Math.floor(cell / width);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) return false;
          const next = ny * width + nx;
          if (terrain[next] === 0) return false;
          if (Math.abs(dx) + Math.abs(dy) === 1 && isCliffEdge(relief, cell, next)) return false;
        }
      }
      return true;
    };

    for (const group of pieceGroups) {
      const random = randomStream(seed, `rock-pieces/${group.id}`);
      const target =
        group.count.min + Math.floor(random() * (group.count.max - group.count.min + 1));

      // Account for oblique camera upward projection so tall stacks/spires never clip at the map border.
      const sideMargin = Math.max(2, Math.ceil(group.radius.max + 1));
      const southMargin = Math.max(2, Math.ceil(group.radius.max + 1));
      const northMargin = Math.max(3, Math.ceil(group.height.max + 1.5));

      const primary: Tile[] = [];
      const fallback: Tile[] = [];
      for (let y = southMargin; y < height - northMargin; y++) {
        for (let x = sideMargin; x < width - sideMargin; x++) {
          const cell = y * width + x;
          if (allReserved.has(cell)) continue;
          const isWater = terrain[cell] === 0;
          if (group.zone === 'sea') {
            if (!isWater) continue;
            // Leave a clean visual buffer around the boat approach corridor.
            if (distBoat[cell] < 2.2) continue;
            const wd = waterDist[cell];
            // Keep sea stacks framing the coast instead of stranded in far corners.
            if (wd >= 2 && wd <= 7) primary.push({ x, y });
            else if (wd >= 1 && wd <= 10) fallback.push({ x, y });
          } else if (group.zone === 'land') {
            if (isWater || paintedRockTiles.has(cell)) continue;
            if (isFlatAwayFromCliffs(cell)) primary.push({ x, y });
            else if (slopes[cell] === 0) fallback.push({ x, y });
          } else if (group.zone === 'coast') {
            if (isShore(cell) && !paintedRockTiles.has(cell) && (isWater || slopes[cell] === 0))
              primary.push({ x, y });
          } else {
            if (!paintedRockTiles.has(cell)) primary.push({ x, y });
          }
        }
      }

      const shuffle = (list: Tile[]) => {
        for (let i = list.length - 1; i > 0; i--) {
          const j = Math.floor(random() * (i + 1));
          [list[i], list[j]] = [list[j], list[i]];
        }
      };
      shuffle(primary);
      shuffle(fallback);
      const candidates = [...primary, ...fallback];

      const sink = ROCK_PIECE_DEFAULTS[group.shape].sink;
      let placed = 0;
      for (const tile of candidates) {
        if (placed >= target) break;
        const x = Math.max(sideMargin, Math.min(width - sideMargin, tile.x + 0.5 + (random() - 0.5) * 0.6));
        const y = Math.max(southMargin, Math.min(height - northMargin, tile.y + 0.5 + (random() - 0.5) * 0.6));
        if (
          placedPieces.some((other) => Math.hypot(other.x - x, other.y - y) < group.minSpacing)
        ) {
          continue;
        }
        const level = elevation[tile.y * width + tile.x] ?? 0;
        const baseY = level < 0 ? SEA_TOP - sink : level;
        const radius = group.radius.min + random() * (group.radius.max - group.radius.min);
        const pieceHeight = group.height.min + random() * (group.height.max - group.height.min);
        const rotation = random() * Math.PI * 2;
        const pieceSeed = Math.floor(random() * 0x7fffffff);
        placedPieces.push({
          id: `${group.id}-${placed + 1}`,
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          baseY,
          shape: group.shape,
          rockTypeId: group.rockTypeId,
          radius: Math.round(radius * 100) / 100,
          height: Math.round(pieceHeight * 100) / 100,
          rotation: Math.round(rotation * 1000) / 1000,
          seed: pieceSeed,
        });
        placed++;
      }
      rockPieceCounts.set(group.id, { placed, target });
    }
  }

  return {
    ...(rockHeights && rockTypes ? { rockHeights, rockTypes } : {}),
    ...(rockVegetation ? { rockVegetation } : {}),
    ...(placedPieces.length > 0 ? { rockPieces: placedPieces } : {}),
    rockMassCells,
    rockPieceCounts,
  };
}
