import type { Building } from '../../types/building';
import { footprintCells } from './mapPlacement';

/**
 * The bake's image on the game camera's screen: its top-left corner `left` tiles across and `top` tiles up, one pixel
 * `pixel` tiles wide. Screen up is height minus southing, as in Unity's view.
 */
export interface BakeView {
  left: number;
  top: number;
  pixel: number;
  width: number;
  height: number;
}

/**
 * How far the camera stands from the scene's origin along the view, in tiles: a point's distance from the camera is
 * this less its height and southing.
 */
export const CAMERA_DISTANCE = 100;

/** Where a scene point (x east, y up, z south) lands on the bake's image, as glTF texture coordinates from its top left. */
export function screenUv({ left, top, pixel, width, height }: BakeView, x: number, y: number, z: number): [number, number] {
  return [(x - left) / (pixel * width), (top - (y - z)) / (pixel * height)];
}

/**
 * Square faces, two triangles each, for the pixels the silhouette ink drew beside the building, where no surface lies:
 * each at the distance of a surface pixel beside it, facing the camera. Without them the outline would have no mesh
 * to show on. Returns scene positions (x east, y up, z south), three per vertex.
 */
export function outlineFaces(view: BakeView, surface: Uint8ClampedArray, inked: Uint8ClampedArray, depth: Float32Array) {
  const { left, top, pixel, width, height } = view;
  const positions: number[] = [];
  const point = (across: number, up: number, distance: number) => {
    const sum = CAMERA_DISTANCE - distance;
    positions.push(across, (sum + up) / 2, (sum - up) / 2);
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (surface[index] || !inked[index]) continue;
      const beside = [index + width, index + 1, index - 1, index - width].find((other, side) =>
        (side === 0 ? y < height - 1 : side === 3 ? y > 0 : side === 1 ? x < width - 1 : x > 0) && surface[other]);
      if (beside === undefined) continue;
      const distance = depth[beside];
      const [x0, x1] = [left + x * pixel, left + (x + 1) * pixel];
      const [y0, y1] = [top - y * pixel, top - (y + 1) * pixel];
      point(x0, y0, distance); point(x0, y1, distance); point(x1, y1, distance);
      point(x0, y0, distance); point(x1, y1, distance); point(x1, y0, distance);
    }
  return new Float32Array(positions);
}

/**
 * The normal image: each shown pixel's surface normal as east, north and up, a half of each plus a half. Pixels with
 * no surface of their own, such as the outline beside the building, face the camera.
 */
export function normalImage(normal: Float32Array, shown: Uint8ClampedArray, width: number, height: number) {
  const data = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  const camera = [0, -Math.SQRT1_2, Math.SQRT1_2];
  for (let index = 0; index < width * height; index++) {
    if (!shown[index]) continue;
    const [x, y, z] = [normal[3 * index], normal[3 * index + 1], normal[3 * index + 2]];
    const own = x || y || z ? [x, -z, y] : camera;
    for (let axis = 0; axis < 3; axis++) data[4 * index + axis] = Math.round((own[axis] * 0.5 + 0.5) * 255);
    data[4 * index + 3] = 255;
  }
  return data;
}

/** Triangles of one kind, in scene space (x east, y up, z south), three coordinates per vertex. */
export interface StandingSurfaces {
  positions: Float32Array;
  roof: boolean;
}

/** A gap above which a surface no longer counts as the underside of the one above it, in tiles. */
const SOLID_GAP = 0.5;
/** How thick a roof that stands on nothing of its own, such as an eave, is taken to be, in tiles. */
const SHEET = 0.125;

/**
 * What stands over each texel of the footprint, `pixelsPerTile` texels per tile, rows from the footprint's north edge,
 * which lies `north` tiles north of the scene's origin: the top and bottom height in tiles, NaN where nothing stands.
 * A vertical line through each texel's centre finds the surfaces it crosses. A roof is a thin sheet outside the
 * `walled` tiles, as with an eave over open ground; above a walled tile's own `top` (its roof's ridge), as where a
 * taller block's eave juts over a lower one; and where another surface lies well below it. Everything else stands
 * from the ground: a roof over its own walls, and pieces such as columns.
 */
export function standingHeights(surfaces: readonly StandingSurfaces[], width: number, height: number, pixelsPerTile: number,
  north: number, walled: readonly { x: number; y: number; top: number }[]) {
  const crossings: { at: number; roof: boolean }[][] = Array.from({ length: width * height }, () => []);
  for (const { positions, roof } of surfaces)
    for (let t = 0; t < positions.length; t += 9) {
      // Columns and rows of texels, x east and y south from the footprint's north-west corner.
      const [ax, ay, az] = [positions[t] * pixelsPerTile, positions[t + 1], (positions[t + 2] + north) * pixelsPerTile];
      const [bx, by, bz] = [positions[t + 3] * pixelsPerTile, positions[t + 4], (positions[t + 5] + north) * pixelsPerTile];
      const [cx, cy, cz] = [positions[t + 6] * pixelsPerTile, positions[t + 7], (positions[t + 8] + north) * pixelsPerTile];
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      // Upright faces stand on the line between texels and cross none.
      if (Math.abs(area) < 1e-9) continue;
      const [x0, x1] = [Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))];
      const [y0, y1] = [Math.max(0, Math.ceil(Math.min(az, bz, cz) - 0.5)), Math.min(height - 1, Math.floor(Math.max(az, bz, cz) - 0.5))];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const [px, pz] = [x + 0.5, y + 0.5];
          const u = ((bx - px) * (cz - pz) - (cx - px) * (bz - pz)) / area;
          const v = ((cx - px) * (az - pz) - (ax - px) * (cz - pz)) / area;
          const w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          crossings[y * width + x].push({ at: u * ay + v * by + w * cy, roof });
        }
    }
  const ownTop = new Map(walled.map(({ x, y, top }) => [`${x},${y}`, top]));
  const top = new Float32Array(width * height).fill(NaN);
  const bottom = new Float32Array(width * height).fill(NaN);
  for (let index = 0; index < crossings.length; index++) {
    const column = crossings[index].sort((a, b) => b.at - a.at);
    if (!column.length) continue;
    // The top piece reaches down through surfaces lying close under each other, such as a box's top and bottom.
    let lowest = 0;
    while (lowest + 1 < column.length && column[lowest].at - column[lowest + 1].at < SOLID_GAP) lowest++;
    const x = index % width, y = Math.floor(index / width);
    const own = ownTop.get(`${Math.floor(x / pixelsPerTile)},${Math.floor(y / pixelsPerTile)}`);
    const sheet = column[0].roof && (lowest + 1 < column.length || own === undefined || column[0].at > own + SOLID_GAP);
    top[index] = column[0].at;
    bottom[index] = sheet ? Math.max(0, Math.min(column[lowest].at, column[0].at - SHEET)) : 0;
  }
  return { top, bottom };
}

/**
 * The height image of `standingHeights`, rows from the north. Red and green hold the top in 256ths of a tile, red the
 * high byte; blue the bottom in eighths, rounded down; alpha marks texels with something standing inside the footprint.
 */
export function heightImage(top: Float32Array, bottom: Float32Array, width: number, height: number, pixelsPerTile: number,
  footprint: readonly { x: number; y: number }[]) {
  const data = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  const cells = new Set(footprint.map(({ x, y }) => `${x},${y}`));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const highest = top[index];
      if (!(highest > 0) || !cells.has(`${Math.floor(x / pixelsPerTile)},${Math.floor(y / pixelsPerTile)}`)) continue;
      const steps = Math.min(65535, Math.round(highest * 256));
      data.set([steps >> 8, steps & 255, Math.min(255, Math.floor(bottom[index] * 8)), 255], 4 * index);
    }
  return data;
}

/** The bake's description for the game: its image on screen, the tiles it stands on and where the mesh's origin is. */
export function exteriorBakeManifest(building: Building, view: BakeView, pixelsPerTile: number) {
  const massing = building.massing;
  if (!massing) throw new Error(`${building.name} has no massing to bake.`);
  return {
    buildingId: building.id,
    pixelsPerTile,
    image: { width: view.width, height: view.height, left: view.left, top: view.top },
    // The mesh's origin: the massing blocks' south-west corner on the ground.
    meshOrigin: { x: 0, y: Math.max(...massing.blocks.map((block) => block.y + block.depth)) },
    footprint: footprintCells(building),
    entrance: { x: massing.entrance.x, y: massing.entrance.y },
    ...(building.interiorMapId && { interiorMapId: building.interiorMapId }),
  };
}
