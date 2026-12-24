import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { outlineFaces } from '../../../lib/buildings/exteriorBake';
import type { GameLight } from '../../../lib/gameLight';
import { RockBaker, rockHeights, shownPositions, mappedGeometry, withinMap, type RockBounds, type RockImage, type RockScene } from '../../../lib/rockDraw';
import { fileSystem } from '../../../lib/fileSystem';
import { loadGroundPalette } from '../../../lib/groundArt';
import { MapGroundTexture } from '../../../lib/mapGroundTexture';
import { buildRockGeometry, ROCK_TEXELS, type RockGround } from '../../../lib/rockArt';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { type RockSurface } from '../../../lib/rockMesh';
import { rockSurface } from '../../../lib/rockSurfaces';
import { mountainsOf } from '../../../lib/rockMountains';
import { cropImage, cutRock, type RockCut } from '../../../lib/rockCut';
import { buildRockPieces } from '../../../lib/rockPieces';
import type { Map as GameMap } from '../../../types/schema';

/** The rock baked for the game view: its surfaces mapped onto the lit image. */
export interface BakedRock {
  geometry: THREE.BufferGeometry;
  texture: THREE.Texture;
}

/** A bake's lit image, rows from the top. */
export function bakedTexture(pixels: Uint8ClampedArray, width: number, height: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export { compileRockShaders } from '../../../lib/rockDraw';

/** A bake's surfaces and image as the view draws them. */
export function bakedRock({ positions, uvs, pixels, width, height }: RockImage): BakedRock {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return { geometry, texture: bakedTexture(pixels, width, height) };
}

/** Bakes a whole rock once for the editor; see `RockBaker.bake`. */
export async function bakeRock(rockGeometry: THREE.BufferGeometry, rock: RockSurface, light: GameLight, ground: RockGround | null) {
  const baker = new RockBaker();
  try {
    return bakedRock(await baker.bake({ geometry: rockGeometry }, { rock, ground, vegetation: null, pieces: [] }, light));
  } finally {
    baker.dispose();
  }
}

/**
 * Writes the map's rock for the game into `<folder>/`, as the building bake writes a building. Each mountain is drawn on
 * its own, and a large one cut into pieces (`cutRock`), and each rock placed on its own is a piece too; a piece has `rock_<number>.png`, the rock types' art through the
 * game camera without light, its broad tops showing the ground painted under them as the game paints it;
 * `rock_<number>_normal.png`, each pixel's normal; and `rock_<number>.glb`, the shown surfaces in the map's space from
 * its south-west corner, mapped onto those images. `rock_height.png` is the whole rock's top over each texel in levels
 * from level 0, and `rock.vrock` the bake's description, which lists the pieces. The last bake's files that this one
 * does not write are deleted. Does nothing for a map without rock.
 */
export async function exportRock(map: GameMap, folder: string) {
  if (!map.relief?.rockHeights && !map.relief?.rockPieces?.length) return;
  // Painting the ground loads the terrain palette, which holds the rock types.
  const painted = await paintGround(map);
  const ground = { texture: painted.texture, width: map.width, height: map.height };
  const rock = rockSurface(map);
  const placed = buildRockPieces(map.relief.rockPieces, useTerrainStore.getState().palette!.rockTypes ?? []);
  const vegetation = map.relief.rockVegetation ? { values: map.relief.rockVegetation, width: map.width, height: map.height } : null;
  const scene: RockScene = { rock, ground, vegetation, pieces: placed };
  const baker = new RockBaker();
  try {
    const pieces: string[] = [];
    const bounds: RockBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    const mountains = rock ? mountainsOf(rock).points.length - 1 : 0;
    for (let i = 0; i < mountains + placed.length; i++) {
      const piece = placed[i - mountains];
      const geometry = piece?.geometry ?? buildRockGeometry(rock!, i + 1);
      const { view, color, surface, inked, depth, normal, bounds: own } = await baker.draw(piece ? { geometry, piece } : { geometry, mountain: i + 1 }, scene);
      const positions = shownPositions(geometry, outlineFaces(view, surface, inked, depth));
      if (!piece) geometry.dispose();
      for (const side of ['minX', 'minZ'] as const) bounds[side] = Math.min(bounds[side], own[side]);
      for (const side of ['maxX', 'maxZ'] as const) bounds[side] = Math.max(bounds[side], own[side]);
      for (const cut of cutRock(positions, view)) {
        const art = cropImage(color, view, cut.view);
        // A speck of rock may be left out of the art whole.
        if (!art.some((value, at) => at % 4 === 3 && value > 0)) continue;
        const name = `rock_${pieces.length + 1}`;
        pieces.push(name);
        await Promise.all([
          png(art, cut.view.width, cut.view.height).then((image) => fileSystem.saveProjectFile(`${folder}/${name}.png`, image)),
          png(cropImage(normal, view, cut.view), cut.view.width, cut.view.height)
            .then((image) => fileSystem.saveProjectFile(`${folder}/${name}_normal.png`, image)),
          glb(cut).then((mesh) => fileSystem.saveProjectFile(`${folder}/${name}.glb`, mesh)),
        ]);
      }
    }
    const heights = rockHeights(scene, withinMap(bounds, map));
    await fileSystem.saveProjectFile(`${folder}/rock_height.png`, await png(heights.data, heights.width, heights.height));
    const last = await lastPieces(folder);
    const manifest = { mapId: map.id, pixelsPerTile: ROCK_TEXELS, heights: heights.corner, pieces };
    await fileSystem.saveProjectFile(`${folder}/rock.vrock`,
      new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }));
    for (const name of last)
      if (!pieces.includes(name))
        for (const file of [`${name}.png`, `${name}_normal.png`, `${name}.glb`]) await fileSystem.deleteProjectFile(`${folder}/${file}`);
  } finally {
    baker.dispose();
    for (const { geometry } of placed) geometry.dispose();
    painted.dispose();
  }
}

/** The names of the pieces a folder's bake is made of; none before the first bake. */
async function lastPieces(folder: string): Promise<string[]> {
  let text: string;
  try {
    text = await (await fileSystem.loadAsset(`${folder}/rock.vrock`)).text();
  } catch {
    return [];
  }
  return (JSON.parse(text) as { pieces?: string[] }).pieces ?? [];
}

/** A piece's triangles as a glTF file, mapped onto its image. */
async function glb({ positions, view }: RockCut) {
  const separate = mappedGeometry(positions, view);
  // Neighbouring triangles share their corners, which makes the file several times smaller.
  const shown = mergeVertices(separate);
  separate.dispose();
  const file = await new GLTFExporter().parseAsync(new THREE.Mesh(shown), { binary: true }) as ArrayBuffer;
  shown.dispose();
  return new Blob([file]);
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
