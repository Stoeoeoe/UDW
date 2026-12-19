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
