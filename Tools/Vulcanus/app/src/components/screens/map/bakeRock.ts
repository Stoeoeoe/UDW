import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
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
import { fileSystem } from '../../../lib/fileSystem';
import { loadGroundPalette } from '../../../lib/groundArt';
import { MapGroundTexture } from '../../../lib/mapGroundTexture';
import { buildRockGeometry, loadRockDetails, ROCK_TEXELS, rockMaterials, type RockGround } from '../../../lib/rockArt';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { rockHeightAt, rockSurface, type RockSurface } from '../../../lib/rockMesh';
import type { Map as GameMap } from '../../../types/schema';
import { drawGeometry } from '../building/ArchitecturePreview';

/** The rock baked for the game view: its surfaces mapped onto the lit image. */
export interface BakedRock {
  geometry: THREE.BufferGeometry;
  texture: THREE.Texture;
}

/**
 * The rock through the game camera at `ROCK_TEXELS` per tile, as the building bake draws a building: its rock types'
 * art at full sun with a silhouette in the outline colour of the type beside it, each pixel's normal and distance from
 * the camera, and the height image of what the rock stands over. `ground` as for `rockMaterials`.
 */
async function drawRock(rockGeometry: THREE.BufferGeometry, rock: RockSurface, ground: RockGround | null) {
  const details = await loadRockDetails(rock.types);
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

  const materials = rockMaterials(rock, details, null, ground);
  const scene = new THREE.Scene();
  for (const material of materials) scene.add(new THREE.Mesh(rockGeometry, material));
  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    renderer.setSize(width, height);
    renderer.render(scene, camera);
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    context.drawImage(renderer.domElement, 0, 0);
    const color = context.getImageData(0, 0, width, height).data;
    // Each pixel's type, as its place in the order plus one; 0 off the rock.
    for (const material of materials) material.uniforms.idPass.value = 1;
    renderer.render(scene, camera);
    context.clearRect(0, 0, width, height);
    context.drawImage(renderer.domElement, 0, 0);
    const ids = context.getImageData(0, 0, width, height).data;
    const outlines = rock.types.map(({ outline }) => {
      const colour = new THREE.Color(outline);
      return [colour.r, colour.g, colour.b].map((channel) => Math.round(channel * 255));
    });
    const { depth, normal } = drawGeometry(renderer, scene, camera, width, height, true);

    const surface = new Uint8ClampedArray(width * height);
    for (let index = 0; index < surface.length; index++) surface[index] = color[4 * index + 3] === 255 ? 1 : 0;
    // The silhouette: every empty pixel beside the rock takes the outline colour of the type beside it.
    const inked = surface.slice();
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (surface[index]) continue;
        const beside = x > 0 && surface[index - 1] ? index - 1 : x < width - 1 && surface[index + 1] ? index + 1
          : y > 0 && surface[index - width] ? index - width : y < height - 1 && surface[index + width] ? index + width : -1;
        if (beside < 0) continue;
        inked[index] = 1;
        color.set([...outlines[ids[4 * beside] - 1], 255], 4 * index);
      }
    return {
      view, color, surface, inked, depth,
      normal: normalImage(normal, inked, width, height),
      distances: pixelDistances(width, height, surface, inked, depth),
      heights: rockHeights(rock, bounds),
    };
  } finally {
    for (const material of materials) material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/**
 * The rock for the game view: drawn as `drawRock` draws it, then lit as the game lights it (see `gameLit`), its own
 * shadows included. The shadow it casts on the ground is left out: the lighting knows only flat ground at level 0.
 */
export async function bakeRock(rockGeometry: THREE.BufferGeometry, rock: RockSurface, light: GameLight,
  ground: RockGround | null): Promise<BakedRock> {
  const { view, color, surface, inked, depth, normal, distances, heights } = await drawRock(rockGeometry, rock, ground);
  const lit = gameLit(color, normal, distances, view, heights, light);
  for (let index = 0; index < surface.length; index++) if (!inked[index]) lit[4 * index + 3] = 0;
  const texture = new THREE.DataTexture(lit, view.width, view.height, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return { geometry: shownGeometry(rockGeometry, view, outlineFaces(view, surface, inked, depth)), texture };
}

/**
 * Writes the map's rock for the game into `<folder>/`, as the building bake writes a building: `rock.png`, the
 * rock types' art through the game camera without light, its broad tops showing the ground painted under them as the
 * game paints it; `rock_normal.png`, each pixel's
 * normal; `rock_height.png`, the rock's top over each texel in levels from level 0; `rock.glb`, the shown surfaces in
 * the map's space from its south-west corner, mapped onto those images; and `rock.vrock`, the bake's description.
 * Does nothing for a map without rock.
 */
export async function exportRock(map: GameMap, folder: string) {
  if (!map.relief?.rockHeights) return;
  // Painting the ground loads the terrain palette, which holds the rock types.
  const ground = await paintGround(map);
  const rock = rockSurface(map)!;
  const geometry = buildRockGeometry(rock);
  try {
    const { view, color, surface, inked, depth, normal, heights } = await drawRock(geometry, rock,
      { texture: ground.texture, width: map.width, height: map.height });
    const shown = shownGeometry(geometry, view, outlineFaces(view, surface, inked, depth));
    const glb = await new GLTFExporter().parseAsync(new THREE.Mesh(shown), { binary: true }) as ArrayBuffer;
    shown.dispose();
    const manifest = { mapId: map.id, pixelsPerTile: ROCK_TEXELS, heights: heights.corner };
    await fileSystem.saveProjectFile(`${folder}/rock.png`, await png(color, view.width, view.height));
    await fileSystem.saveProjectFile(`${folder}/rock_normal.png`, await png(normal, view.width, view.height));
    await fileSystem.saveProjectFile(`${folder}/rock_height.png`, await png(heights.data, heights.width, heights.height));
    await fileSystem.saveProjectFile(`${folder}/rock.glb`, new Blob([glb]));
    await fileSystem.saveProjectFile(`${folder}/rock.vrock`,
      new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }));
  } finally {
    geometry.dispose();
    ground.dispose();
  }
}

/** The map's whole ground painted with the project's terrain palette, as the game view paints it. */
async function paintGround(map: GameMap) {
  const terrain = useTerrainStore.getState();
  await terrain.load();
  const palette = useTerrainStore.getState().palette;
  if (!palette) throw new Error(`The project's terrain palette could not be loaded: ${useTerrainStore.getState().loadError}`);
  const ground = new MapGroundTexture(map.width, map.height);
  ground.update(map, await loadGroundPalette(palette), useEditorStore.getState().project?.tileSize ?? DEFAULT_TILE_SIZE);
  return ground;
}

async function png(data: Uint8ClampedArray, width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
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
