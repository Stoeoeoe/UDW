import * as THREE from 'three';
import {
  CAMERA_DISTANCE,
  gameLit,
  heightImage,
  normalImage,
  outlineFaces,
  pixelDistances,
  screenUv,
  type BakeView,
} from '../../../lib/buildings/exteriorBake';
import type { GameLight } from '../../../lib/gameLight';
import { LIMESTONE_OUTLINE, limestoneMaterial, loadLimestoneDetail, ROCK_TEXELS } from '../../../lib/rockArt';
import { rockHeightAt, type RockSurface } from '../../../lib/rockMesh';
import { drawGeometry } from '../building/ArchitecturePreview';

/** The rock baked for the game view: its surfaces mapped onto the lit image. */
export interface BakedRock {
  geometry: THREE.BufferGeometry;
  texture: THREE.Texture;
}

/**
 * Bakes the rock as the building bake does: through the game camera at `ROCK_TEXELS` per tile, the limestone art at
 * full sun with a silhouette in the rock's outline colour, then lit as the game lights it (see `gameLit`), its own
 * shadows included. The shadow it casts on the ground is left out: the bake knows only flat ground at level 0.
 */
export async function bakeRock(rockGeometry: THREE.BufferGeometry, rock: RockSurface, light: GameLight): Promise<BakedRock> {
  await loadLimestoneDetail();
  const positions = rockGeometry.getAttribute('position') as THREE.BufferAttribute;
  // The view: across, and up the screen as height less southing, with a tile round the rock.
  const bounds = { minX: Infinity, maxX: -Infinity, minUp: Infinity, maxUp: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < positions.count; i++) {
    const [x, y, z] = [positions.getX(i), positions.getY(i), positions.getZ(i)];
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minUp = Math.min(bounds.minUp, y - z); bounds.maxUp = Math.max(bounds.maxUp, y - z);
    bounds.minZ = Math.min(bounds.minZ, z); bounds.maxZ = Math.max(bounds.maxZ, z);
  }
  const left = Math.floor(bounds.minX) - 1;
  const top = Math.ceil(bounds.maxUp) + 1;
  const width = (Math.ceil(bounds.maxX) + 1 - left) * ROCK_TEXELS;
  const height = (top - Math.floor(bounds.minUp) + 1) * ROCK_TEXELS;
  const view: BakeView = { left, top, pixel: 1 / ROCK_TEXELS, width, height };
  const camera = new THREE.OrthographicCamera(0, width / ROCK_TEXELS, 0, -height / ROCK_TEXELS, 0, 2 * CAMERA_DISTANCE);
  // The game's view, its top-left corner at the view's: across stays across, up is height less southing, and the
  // camera stands `CAMERA_DISTANCE` off along the view, as the lighting reads the depths.
  camera.matrixWorldInverse.set(1, 0, 0, -left, 0, 1, -1, -top, 0, 1, 1, -CAMERA_DISTANCE, 0, 0, 0, 1);
  camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
  camera.matrixWorldAutoUpdate = false;

  const material = limestoneMaterial(null);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(rockGeometry, material));
  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    renderer.setSize(width, height);
    renderer.render(scene, camera);
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    context.drawImage(renderer.domElement, 0, 0);
    const color = context.getImageData(0, 0, width, height).data;
    const { depth, normal } = drawGeometry(renderer, scene, camera, width, height, true);

    const surface = new Uint8ClampedArray(width * height);
    for (let index = 0; index < surface.length; index++) surface[index] = color[4 * index + 3] === 255 ? 1 : 0;
    // The silhouette: every empty pixel beside the rock takes the outline colour.
    const inked = surface.slice();
    const outline = new THREE.Color(LIMESTONE_OUTLINE);
    const ink = [outline.r, outline.g, outline.b].map((channel) => Math.round(channel * 255));
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (surface[index]) continue;
        const beside = (x > 0 && surface[index - 1]) || (x < width - 1 && surface[index + 1])
          || (y > 0 && surface[index - width]) || (y < height - 1 && surface[index + width]);
        if (!beside) continue;
        inked[index] = 1;
        color.set([...ink, 255], 4 * index);
      }

    const heights = rockHeights(rock, bounds);
    const lit = gameLit(color, normalImage(normal, inked, width, height),
      pixelDistances(width, height, surface, inked, depth), view, heights, light);
    // The ground shadow `gameLit` adds would lie at level 0, wherever the ground really is: leave it out.
    for (let index = 0; index < surface.length; index++) if (!inked[index]) lit[4 * index + 3] = 0;

    const texture = new THREE.DataTexture(lit, width, height, THREE.RGBAFormat);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return { geometry: shownGeometry(rockGeometry, view, outlineFaces(view, surface, inked, depth)), texture };
  } finally {
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** The rock's height image (see `heightImage`): its top over each texel, standing from nothing below. */
function rockHeights(rock: RockSurface, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }) {
  const corner = { x: Math.floor(bounds.minX), z: Math.floor(bounds.minZ) };
  const width = (Math.ceil(bounds.maxX) - corner.x) * ROCK_TEXELS;
  const height = (Math.ceil(bounds.maxZ) - corner.z) * ROCK_TEXELS;
  const top = new Float32Array(width * height);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const x = corner.x + (column + 0.5) / ROCK_TEXELS;
      const north = -(corner.z + (row + 0.5) / ROCK_TEXELS);
      const at = rockHeightAt(rock, x, north);
      if (at > 0) top[row * width + column] = at;
    }
  return { data: heightImage(top, new Float32Array(width * height), width, height), width, height,
    pixelsPerTile: ROCK_TEXELS, corner };
}

/** The rock's triangles and the silhouette's faces, each vertex mapped to its pixel on the bake. */
function shownGeometry(rockGeometry: THREE.BufferGeometry, view: BakeView, outline: Float32Array) {
  const rock = (rockGeometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const positions = new Float32Array(rock.length + outline.length);
  positions.set(rock);
  positions.set(outline, rock.length);
  const uv = new Float32Array((positions.length / 3) * 2);
  for (let i = 0; i < positions.length / 3; i++)
    uv.set(screenUv(view, positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]), 2 * i);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}
