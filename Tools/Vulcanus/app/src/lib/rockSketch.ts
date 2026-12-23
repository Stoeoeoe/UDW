import * as THREE from 'three';
import type { Map as GameMap } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { SEA_SURFACE, surfaceHeight } from './mapGameMesh';
import { groundTexels, TEXELS_PER_TILE } from './rockHeights';
import { tileLevels } from './reliefCells';
import { ROCK_GRID, rockHeightAt } from './rockMesh';
import { rockSurface } from './rockSurfaces';
import { mountainsOf, touchedMountains, type Mountains } from './rockMountains';
import type { RockType } from './rockTypes';

/**
 * A map's changed mountains as plain shaded shapes, quick enough to build for every frame of a brush stroke. They stand
 * in for the finished rock (`rockSurface`), which takes far longer; the other mountains stay as they were finished.
 */
export interface RockSketch {
  geometry: THREE.BufferGeometry;
  /** The mountains finished last, and the numbers of those the sketch replaces; null where there was no rock. */
  finished: { mountains: Mountains; replaced: ReadonlySet<number> } | null;
  /** The height of the drawn surface at a map point in tiles from the south-west, in tiles. */
  heightAt: (x: number, north: number) => number;
}

/** Towards the light: from the west and a little south, as the game shades faces. */
const LIGHT = new THREE.Vector3(-0.5, 0.75, 0.43).normalize();
/** How squarely a face meets the light where each shade of a rock type's ramp after the darkest starts. */
const SHADES_FROM = [0.15, 0.45, 0.65, 0.85];

/** The ground of finished reliefs, which stays the same through a stroke. */
const finishedGrounds = new WeakMap<object, Float32Array>();

/** Sketches the mountains of a map that differ from `finishedMap`, the same map as its rock was last finished. */
export function sketchRock(map: GameMap, finishedMap: GameMap, rockTypes: readonly RockType[]): RockSketch {
  const { width, height } = map;
  const relief = map.relief!;
  const heights = relief.rockHeights!;
  const ground = groundTexels(relief, width, height);
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const side = cellsWide + 1;
  // Cells are stored from the north-west, the sketch counts from the south-west.
  const stored = (cx: number, cy: number) => (cellsHigh - 1 - cy) * cellsWide + cx;
  const isRock = (cell: number) => heights[cell] > ground[cell];
  const finishedSurface = rockSurface(finishedMap);
  const mountains = finishedSurface && mountainsOf(finishedSurface);
  let finishedGround = finishedGrounds.get(finishedMap.relief!);
  if (!finishedGround) finishedGrounds.set(finishedMap.relief!, finishedGround = groundTexels(finishedMap.relief!, width, height));
  const touched = touchedMountains(relief, ground, finishedMap.relief!, finishedGround, mountains, cellsWide);

  // Rock slopes between the middles of its cells and comes down to the ground at its edge. Only the corners of touched
  // cells are needed.
  const isTouched = (cx: number, cy: number) =>
    cx >= 0 && cy >= 0 && cx < cellsWide && cy < cellsHigh && touched.cells[stored(cx, cy)];
  const besideTouched = (column: number, row: number) => isTouched(column - 1, row - 1) || isTouched(column, row - 1)
    || isTouched(column - 1, row) || isTouched(column, row);
  const corners = new Float32Array(side * (cellsHigh + 1));
  let quads = 0;
  for (let row = 0; row <= cellsHigh; row++)
    for (let column = 0; column <= cellsWide; column++) {
      if (!besideTouched(column, row)) continue;
      let [rock, rocks, foot, feet] = [0, 0, 0, 0];
      for (let cy = Math.max(0, row - 1); cy <= Math.min(cellsHigh - 1, row); cy++)
        for (let cx = Math.max(0, column - 1); cx <= Math.min(cellsWide - 1, column); cx++) {
          const cell = stored(cx, cy);
          if (isRock(cell)) {
            rock += heights[cell] / TEXELS_PER_TILE;
            rocks++;
            continue;
          }
          const tile = Math.floor(cy / CELLS_PER_TILE) * width + Math.floor(cx / CELLS_PER_TILE);
          foot += tileLevels(relief, width)[tile] < 0 ? SEA_SURFACE : ground[cell] / TEXELS_PER_TILE;
          feet++;
        }
      corners[row * side + column] = feet ? foot / feet : rock / rocks;
      if (row < cellsHigh && column < cellsWide && touched.cells[stored(column, row)]) quads++;
    }

  const ramps = new Map(rockTypes.map(({ id, ramp }) => [id, ramp.map((shade) => new THREE.Color(shade).toArray())]));
  const positions = new Float32Array(quads * 12);
  const colors = new Float32Array(quads * 12);
  const indices = new Uint32Array(quads * 6);
  const facing = new THREE.Vector3();
  let quad = 0;
  for (let cy = 0; cy < cellsHigh; cy++)
    for (let cx = 0; cx < cellsWide; cx++) {
      const cell = stored(cx, cy);
      if (!touched.cells[cell]) continue;
      const ramp = ramps.get(relief.rockTypes![cell]);
      if (!ramp) throw new Error(`Map '${map.id}' has rock of type '${relief.rockTypes![cell]}', which the terrain palette does not list.`);
      const at = cy * side + cx;
      const [southWest, southEast, northEast, northWest] = [corners[at], corners[at + 1], corners[at + side + 1], corners[at + side]];
      const east = ((southEast + northEast - southWest - northWest) / 2) * CELLS_PER_TILE;
      const north = ((northWest + northEast - southWest - southEast) / 2) * CELLS_PER_TILE;
      const lit = facing.set(-east, 1, north).normalize().dot(LIGHT);
      const shade = ramp[SHADES_FROM.filter((from) => lit >= from).length];
      const first = quad * 4;
      [[0, 0, southWest], [1, 0, southEast], [1, 1, northEast], [0, 1, northWest]].forEach(([dx, dy, top], corner) => {
        positions.set([(cx + dx) / CELLS_PER_TILE, top, -(cy + dy) / CELLS_PER_TILE], (first + corner) * 3);
        colors.set(shade, (first + corner) * 3);
      });
      indices.set([first, first + 1, first + 2, first, first + 2, first + 3], quad * 6);
      quad++;
    }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  const pointsPerCell = ROCK_GRID / CELLS_PER_TILE;
  const bare = { ...map, relief: { ...relief, rockHeights: undefined, rockTypes: undefined } };
  const heightAt = (x: number, north: number) => {
    const u = Math.min(Math.max(x * CELLS_PER_TILE, 0), cellsWide - 1e-3);
    const v = Math.min(Math.max(north * CELLS_PER_TILE, 0), cellsHigh - 1e-3);
    const [cx, cy] = [Math.floor(u), Math.floor(v)];
    if (!touched.cells[stored(cx, cy)]) {
      const level = surfaceHeight(bare, x, north);
      if (!mountains || touched.finished.has(mountains.nearest[Math.round(v * pointsPerCell) * mountains.surface.columns + Math.round(u * pointsPerCell)]))
        return level;
      const rock = rockHeightAt(mountains.surface, x, north);
      return rock > level ? rock : level;
    }
    const [fu, fv, at] = [u - cx, v - cy, cy * side + cx];
    return (corners[at] * (1 - fu) + corners[at + 1] * fu) * (1 - fv)
      + (corners[at + side] * (1 - fu) + corners[at + side + 1] * fu) * fv;
  };
  return { geometry, finished: mountains && { mountains, replaced: touched.finished }, heightAt };
}
