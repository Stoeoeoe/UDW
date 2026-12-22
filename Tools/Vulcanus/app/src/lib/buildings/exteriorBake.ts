import type { Building } from '../../types/building';
import type { GameLight } from '../gameLight';
import type { Season } from '../seasons';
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
 * Each shown pixel's distance from the camera: a surface pixel's own, and a pixel the silhouette ink drew beside the
 * building, where no surface lies, that of a surface pixel beside it (below, right, left, then above). NaN where the
 * bake shows nothing.
 */
export function pixelDistances(width: number, height: number, surface: Uint8ClampedArray, inked: Uint8ClampedArray,
  depth: Float32Array) {
  const distances = new Float32Array(width * height).fill(NaN);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (surface[index]) distances[index] = depth[index];
      if (surface[index] || !inked[index]) continue;
      const beside = [index + width, index + 1, index - 1, index - width].find((other, side) =>
        (side === 0 ? y < height - 1 : side === 3 ? y > 0 : side === 1 ? x < width - 1 : x > 0) && surface[other]);
      if (beside !== undefined) distances[index] = depth[beside];
    }
  return distances;
}

/**
 * Square faces, two triangles each, for the pixels the silhouette ink drew beside the building, where no surface lies:
 * each at the distance of a surface pixel beside it (see `pixelDistances`), facing the camera. Without them the
 * outline would have no mesh to show on. Returns scene positions (x east, y up, z south), three per vertex.
 */
export function outlineFaces(view: BakeView, surface: Uint8ClampedArray, inked: Uint8ClampedArray, depth: Float32Array) {
  const { left, top, pixel, width, height } = view;
  const distances = pixelDistances(width, height, surface, inked, depth);
  const positions: number[] = [];
  const point = (across: number, up: number, distance: number) => {
    const sum = CAMERA_DISTANCE - distance;
    positions.push(across, (sum + up) / 2, (sum - up) / 2);
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const distance = distances[index];
      if (surface[index] || Number.isNaN(distance)) continue;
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
 * What stands over each texel of an area `width` by `height` texels, `pixelsPerTile` per tile, rows from the north, whose
 * north-west corner lies at the scene's `corner`: the top and bottom height in tiles, NaN where nothing stands. `walled`
 * tiles count from that corner too.
 * A vertical line through each texel's centre finds the surfaces it crosses. A roof is a thin sheet outside the
 * `walled` tiles, as with an eave over open ground; above a walled tile's own `top` (its roof's ridge), as where a
 * taller block's eave juts over a lower one; and where another surface lies well below it. Everything else stands
 * from the ground: a roof over its own walls, and pieces such as columns.
 */
export function standingHeights(surfaces: readonly StandingSurfaces[], width: number, height: number, pixelsPerTile: number,
  corner: { x: number; z: number }, walled: readonly { x: number; y: number; top: number }[]) {
  const crossings: { at: number; roof: boolean }[][] = Array.from({ length: width * height }, () => []);
  for (const { positions, roof } of surfaces)
    for (let t = 0; t < positions.length; t += 9) {
      // Columns and rows of texels, x east and y south from the corner.
      const across = (i: number) => (positions[i] - corner.x) * pixelsPerTile;
      const down = (i: number) => (positions[i] - corner.z) * pixelsPerTile;
      const [ax, ay, az] = [across(t), positions[t + 1], down(t + 2)];
      const [bx, by, bz] = [across(t + 3), positions[t + 4], down(t + 5)];
      const [cx, cy, cz] = [across(t + 6), positions[t + 7], down(t + 8)];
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
 * high byte; blue the bottom in eighths, rounded down; alpha marks texels with something standing.
 */
export function heightImage(top: Float32Array, bottom: Float32Array, width: number, height: number) {
  const data = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const highest = top[index];
      if (!(highest > 0)) continue;
      const steps = Math.min(65535, Math.round(highest * 256));
      data.set([steps >> 8, steps & 255, Math.min(255, Math.floor(bottom[index] * 8)), 255], 4 * index);
    }
  return data;
}

/** Tiles from a building's footprint's north-west cell, x east and y south: the area something of it stands over. */
export interface BuildingExtent {
  x: number;
  y: number;
  width: number;
  depth: number;
}

/**
 * The tiles anything in a height image stands over, as `heightImage` writes it with its north-west corner at the scene's
 * `corner`. The scene's origin is the blocks' south-west corner, `north` tiles south of the footprint's north edge.
 */
export function standingExtent(image: Uint8ClampedArray, width: number, height: number, pixelsPerTile: number,
  corner: { x: number; z: number }, north: number): BuildingExtent {
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!image[4 * (y * width + x) + 3]) continue;
      const tileX = Math.floor(corner.x + (x + 0.5) / pixelsPerTile);
      const tileY = Math.floor(corner.z + north + (y + 0.5) / pixelsPerTile);
      [minX, maxX, minY, maxY] = [Math.min(minX, tileX), Math.max(maxX, tileX), Math.min(minY, tileY), Math.max(maxY, tileY)];
    }
  if (minX > maxX) throw new Error('Nothing stands in the height image.');
  return { x: minX, y: minY, width: maxX - minX + 1, depth: maxY - minY + 1 };
}

/**
 * The bake's description for the game: its image on screen, the tiles it stands on, where the mesh's origin is, where
 * the height image's north-west corner lies in the scene, the tiles anything of it stands over (`extent`, for planning
 * where it fits) and the `seasons` with a colour image of their own.
 */
export function exteriorBakeManifest(building: Building, view: BakeView, pixelsPerTile: number,
  heights: { x: number; z: number }, extent: BuildingExtent, seasons: readonly Season[] = []) {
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
    heights,
    extent,
    ...(seasons.length > 0 && { seasons: [...seasons] }),
    ...(building.interiorMapId && { interiorMapId: building.interiorMapId }),
  };
}

/** A height image as `heightImage` writes it, `pixelsPerTile` texels per tile, its north-west corner at the scene's `corner`. */
export interface HeightImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  pixelsPerTile: number;
  corner: { x: number; z: number };
}

/**
 * The bake's colour image lit as the game lights it (Unity's `PixelBuilding` shader and `PixelInShadowAt`), with the
 * shadow it casts on flat ground at height 0. A pixel facing away from the sun takes the away tint. Any other is in
 * shadow if a march from just off its surface towards the sun, a texel at a time, meets something standing in the
 * height image before it rises above the highest top; it then takes the shadow tint. Pixels with no distance show
 * nothing in the game and are cleared. Ground in shadow is drawn black, as dark as the shadow tint darkens.
 * `color` and `normal` are RGBA images over `view`, the normal as `normalImage` writes it. Shadows on the baked surfaces
 * are looked for from `shadowLift` levels above them, so steps lower than that cast none there.
 */
export function gameLit(color: Uint8ClampedArray, normal: Uint8ClampedArray, distances: Float32Array, view: BakeView,
  heights: HeightImage, light: GameLight, shadowLift = 0) {
  const { left, top, pixel, width, height } = view;
  const { shadowEast, shadowNorth } = light;
  const tint = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [away, shadow] = [tint(light.awayTint), tint(light.shadowTint)];
  const groundAlpha = Math.round((1 - (0.2126 * shadow[0] + 0.7152 * shadow[1] + 0.0722 * shadow[2])) * 255);
  const tops = new Float32Array(heights.width * heights.height);
  const bottoms = new Float32Array(heights.width * heights.height);
  let highest = 0;
  for (let index = 0; index < tops.length; index++) {
    const [r, g, b] = heights.data.subarray(4 * index, 4 * index + 3);
    tops[index] = (r * 256 + g) / 256;
    bottoms[index] = b / 8;
    highest = Math.max(highest, tops[index]);
  }
  const reach = Math.max(Math.abs(shadowEast), Math.abs(shadowNorth));
  const step = reach > 0 ? 1 / (heights.pixelsPerTile * reach) : 0;
  // Whether something stands at a height over a scene point (x east, z south).
  const blocked = (x: number, z: number, at: number) => {
    const column = Math.floor((x - heights.corner.x) * heights.pixelsPerTile);
    const row = Math.floor((z - heights.corner.z) * heights.pixelsPerTile);
    if (column < 0 || row < 0 || column >= heights.width || row >= heights.height) return false;
    const index = row * heights.width + column;
    return at > bottoms[index] && at < tops[index];
  };
  const inShadow = (x: number, y: number, z: number) => {
    if (step <= 0) return false;
    for (let rise = step; rise < highest - y; rise += step)
      if (blocked(x - shadowEast * rise, z + shadowNorth * rise, y + rise)) return true;
    return false;
  };
  const lit = new Uint8ClampedArray(color);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const index = row * width + column;
      const across = left + (column + 0.5) * pixel;
      const up = top - (row + 0.5) * pixel;
      const distance = distances[index];
      if (Number.isNaN(distance)) {
        // The ground, at height 0, starting just above it as the terrain does.
        const shaded = inShadow(across, 0.01, -up);
        lit.set(shaded ? [0, 0, 0, groundAlpha] : [0, 0, 0, 0], 4 * index);
        continue;
      }
      const sum = CAMERA_DISTANCE - distance;
      const [y, z] = [(sum + up) / 2, (sum - up) / 2];
      const [east, north, upward] = [0, 1, 2].map((axis) => normal[4 * index + axis] / 127.5 - 1);
      // The sun lies opposite the shadows, up and towards the west and south for positive reaches.
      const facing = -east * shadowEast - north * shadowNorth + upward;
      const length = Math.hypot(east, north, upward) || 1;
      const off = 0.125 / length;
      const multiply = facing <= 0 ? away
        : inShadow(across + east * off, y + upward * off + shadowLift, z - north * off) ? shadow : undefined;
      if (multiply) for (let axis = 0; axis < 3; axis++) lit[4 * index + axis] = Math.round(color[4 * index + axis] * multiply[axis]);
    }
  return lit;
}
