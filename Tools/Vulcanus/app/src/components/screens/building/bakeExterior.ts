import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Building } from '../../../types/building';
import { assembleArchitectureShell, kitInSeason, kitSeasons, type ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { inkBuildingSilhouette, inkGeometryEdges, shadeFacade, type GeometryPasses } from '../../../lib/buildings/buildingArt';
import { blockHeight, exteriorTiles } from '../../../lib/buildings/exterior';
import {
  exteriorBakeManifest,
  standingExtent,
  gameLit,
  heightImage,
  normalImage,
  outlineFaces,
  pixelDistances,
  standingHeights,
  screenUv,
  type BakeView,
} from '../../../lib/buildings/exteriorBake';
import { fileSystem } from '../../../lib/fileSystem';
import type { GameLight } from '../../../lib/gameLight';
import type { Season } from '../../../lib/seasons';
import { resourceIdToFileStem } from '../../../lib/resourceIds';
import { useEditorStore } from '../../../store/useEditorStore';
import { drawGeometry } from '../../../lib/buildings/drawGeometry';
import {
  gameCamera,
  gameCameraUvs,
  loadArchitectureScene,
  showBuilding,
  type ExteriorPickPixels,
  type PreviewScene,
} from './ArchitecturePreview';

/** Swaps every lit material for one showing its texture and tint as they are, and returns how to swap them back. */
function withoutLight(model: THREE.Group) {
  const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const unlit = (material: THREE.Material) => {
    if (!(material instanceof THREE.MeshLambertMaterial)) return material;
    return new THREE.MeshBasicMaterial({ map: material.map, alphaMap: material.alphaMap, alphaTest: material.alphaTest,
      color: material.color, side: material.side });
  };
  for (const part of model.children) {
    if (!(part instanceof THREE.Mesh)) continue;
    swapped.push([part, part.material]);
    part.material = Array.isArray(part.material) ? part.material.map(unlit) : unlit(part.material);
  }
  return () => {
    for (const [part, material] of swapped) {
      for (const shown of [part.material].flat()) if (![material].flat().includes(shown)) shown.dispose();
      part.material = material;
    }
  };
}

/** The shown surfaces as one mesh in scene space, each vertex mapped to its pixel on the bake's image. */
function screenMesh(model: THREE.Group, view: BakeView, outline: Float32Array) {
  const parts: THREE.BufferGeometry[] = [];
  const add = (positions: THREE.BufferAttribute) => {
    const uv = new Float32Array(positions.count * 2);
    for (let i = 0; i < positions.count; i++)
      uv.set(screenUv(view, positions.getX(i), positions.getY(i), positions.getZ(i)), 2 * i);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', positions);
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    parts.push(geometry);
  };
  for (const { positions } of shownTriangles(model)) add(positions);
  if (outline.length) add(new THREE.BufferAttribute(outline, 3));
  const merged = mergeGeometries(parts);
  parts.forEach((geometry) => geometry.dispose());
  return merged;
}

async function png(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(data, width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

/** The shown, depth-writing parts' triangles in scene space, each as `positions` of three vertices. */
function shownTriangles(model: THREE.Group) {
  model.updateWorldMatrix(true, true);
  return model.children.flatMap((part) => {
    // Overlays such as contact shadows lie on surfaces and add none of their own.
    if (!part.visible || !(part instanceof THREE.Mesh) || ![part.material].flat().some((material) => material.depthWrite)) return [];
    const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    const positions = (source.getAttribute('position') as THREE.BufferAttribute).clone().applyMatrix4(part.matrixWorld);
    if (source !== part.geometry) source.dispose();
    return [{ part, positions }];
  });
}

/**
 * The height image over the whole building, features beside the footprint included (see `standingHeights`), from the
 * shown parts' triangles, and its north-west corner in the scene, on whole tiles.
 */
type ExteriorVolume = Pick<NonNullable<Building['massing']>, 'blocks' | 'holes'>;

function heightsOver(model: THREE.Group, massing: ExteriorVolume | undefined, kit: ArchitectureKit) {
  const { pixelsPerTile } = kit;
  const surfaces = shownTriangles(model).map(({ part, positions }) =>
    ({ positions: positions.array as Float32Array, roof: !!part.userData.roof }));
  if (!surfaces.length) return { image: new Uint8ClampedArray(0), width: 0, height: 0, corner: { x: 0, z: 0 } };
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const { positions } of surfaces)
    for (let i = 0; i < positions.length; i += 3) {
      bounds.minX = Math.min(bounds.minX, positions[i]); bounds.maxX = Math.max(bounds.maxX, positions[i]);
      bounds.minZ = Math.min(bounds.minZ, positions[i + 2]); bounds.maxZ = Math.max(bounds.maxZ, positions[i + 2]);
    }
  const corner = { x: Math.floor(bounds.minX), z: Math.floor(bounds.minZ) };
  const [width, height] = [(Math.ceil(bounds.maxX) - corner.x) * pixelsPerTile, (Math.ceil(bounds.maxZ) - corner.z) * pixelsPerTile];
  // The scene's origin is the blocks' south-west corner, so the footprint's north edge lies that far north.
  const north = massing?.blocks.length ? Math.max(...massing.blocks.map((block) => block.y + block.depth)) : 0;
  // Each walled tile's own top: the ridge of the tallest block over it, counted from the corner.
  const walled = massing?.blocks.length ? exteriorTiles(massing).map(({ x, y }) => ({ x: x - corner.x, y: y - north - corner.z, top: Math.max(...massing.blocks
    .filter((block) => x >= block.x && x < block.x + block.width && y >= block.y && y < block.y + block.depth)
    .map((block) => blockHeight(block, kit) + ('rise' in block.roof ? block.roof.rise : 0))) })) : [];
  const { top, bottom } = standingHeights(surfaces, width, height, pixelsPerTile, corner, walled);
  return { image: heightImage(top, bottom, width, height), width, height, corner };
}

/**
 * The exterior through the game camera without light: its colour and normal images, each pixel's distance from the
 * camera (see `pixelDistances`) and the height image. With `sun`, the view leaves room for the shadow cast away from it.
 */
function drawUnlit(preview: PreviewScene, massing: ExteriorVolume | undefined, kit: ArchitectureKit, sun?: THREE.Vector3, pickExterior = false) {
  const { pixelsPerTile } = kit;
  const { scene, model, appearance } = preview;
  showBuilding(preview);
  // The orbit view uses gradient planes. They would obscure the actual depth of window recesses
  // and double the shading below beams in the game view.
  for (const part of model.children) if (part.userData.contactShadow) part.visible = false;
  const { camera, focus, width, height } = gameCamera(preview, pixelsPerTile, sun);
  const view: BakeView = { left: focus.x + camera.left, top: focus.y + camera.top, pixel: 1 / pixelsPerTile, width, height };
  const restoreMaterials = withoutLight(model);
  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    const restoreUvs = gameCameraUvs(model);
    let geometry: GeometryPasses & { normal: Float32Array; picking?: ExteriorPickPixels };
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    try {
      renderer.setSize(width, height);
      renderer.render(scene, camera);
      context.drawImage(renderer.domElement, 0, 0);
      geometry = drawGeometry(renderer, scene, camera, width, height, true, pickExterior);
    } finally {
      // Release the uploaded projected UV buffers before restoring the orbit coordinates.
      for (const part of model.children) (part as THREE.Mesh).geometry.dispose();
      restoreUvs();
    }
    const color = context.getImageData(0, 0, width, height);
    const opaque = (image: ImageData) => image.data.filter((_, index) => index % 4 === 3).map((alpha) => alpha === 255 ? 1 : 0);
    const surface = opaque(color);
    shadeFacade(color, geometry, appearance.shadows);
    const lines = appearance.grade.innerOutline ? geometry : undefined;
    if (lines) inkGeometryEdges(color, lines, appearance.grade);
    inkBuildingSilhouette(color, appearance.grade, geometry);
    const inked = opaque(color);
    return {
      view, color, surface, inked, depth: geometry.depth,
      picking: geometry.picking,
      distances: pixelDistances(width, height, surface, inked, geometry.depth),
      normal: normalImage(geometry.normal, inked, width, height),
      heights: heightsOver(model, massing, kit),
    };
  } finally {
    restoreMaterials();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** The exterior through the game camera without light, as `drawUnlit` draws it, and its mesh as glb. */
async function drawExterior(preview: PreviewScene, building: Building, kit: ArchitectureKit) {
  const { view, color, surface, inked, depth, normal, heights } = drawUnlit(preview, building.massing!, kit);
  const mesh = screenMesh(preview.model, view, outlineFaces(view, surface, inked, depth));
  try {
    const glb = await new GLTFExporter().parseAsync(new THREE.Mesh(mesh), { binary: true }) as ArrayBuffer;
    return { view, color, normal, heights, glb };
  } finally {
    mesh.dispose();
  }
}

/**
 * Draws the exterior on `canvas`, shown at twice its size, as the game lights it under `light` (see `gameLit`), with
 * the shadow it casts on the ground.
 */
export function drawLitExterior(canvas: HTMLCanvasElement, preview: PreviewScene, massing: ExteriorVolume | undefined, kit: ArchitectureKit,
  light: GameLight, pickExterior = false) {
  // Towards the sun in the scene (x east, y up, z south): opposite the shadows, which reach east and north.
  const sun = new THREE.Vector3(-light.shadowEast, 1, light.shadowNorth);
  const { view, color, normal, distances, heights, picking } = drawUnlit(preview, massing, kit, sun, pickExterior);
  const lit = gameLit(color.data, normal, distances, view,
    { data: heights.image, width: heights.width, height: heights.height, pixelsPerTile: kit.pixelsPerTile, corner: heights.corner },
    light);
  canvas.width = view.width;
  canvas.height = view.height;
  canvas.style.width = `${view.width * 2}px`;
  canvas.style.height = `${view.height * 2}px`;
  canvas.getContext('2d')!.putImageData(new ImageData(lit, view.width, view.height), 0, 0);
  return { view, picking };
}

/**
 * The building's colour image in each of the kit's seasons (see `kitSeasons`) that looks different from `own`, the
 * colour image with the materials' own textures.
 */
async function seasonColors(building: Building, kit: ArchitectureKit, own: ImageData) {
  const colors: { season: Season; color: ImageData }[] = [];
  for (const season of kitSeasons(kit)) {
    const seasonal = kitInSeason(kit, season);
    const preview = await loadArchitectureScene(seasonal, assembleArchitectureShell(building, seasonal), building, () => true);
    if (!preview) throw new Error(`${building.name} could not be drawn in ${season}.`);
    try {
      const { color } = drawUnlit(preview, building.massing!, seasonal);
      if (color.data.some((value, index) => value !== own.data[index])) colors.push({ season, color });
    } finally {
      preview.dispose();
    }
  }
  return colors;
}

/**
 * Bakes the building's exterior for the game into `buildings/baked/<building>/`: `exterior.png`, the colours and lines
 * through the game camera without light; `exterior_<season>.png` the same in each season whose material textures change
 * it; `exterior_normal.png`, each pixel's surface normal; `exterior.glb`, the shown surfaces with texture coordinates on
 * those images; `exterior_height.png`, what stands over the ground seen from above; and `exterior.vbake`, the bake's
 * description. Returns the folder.
 */
export async function bakeExterior(building: Building, kit: ArchitectureKit) {
  const preview = await loadArchitectureScene(kit, assembleArchitectureShell(building, kit), building, () => true);
  if (!preview) throw new Error(`${building.name} could not be drawn.`);
  try {
    const { view, color, normal, heights, glb } = await drawExterior(preview, building, kit);
    const seasons = await seasonColors(building, kit, color);
    const prefix = useEditorStore.getState().project?.idPrefix;
    const folder = `buildings/baked/${resourceIdToFileStem(building.id, prefix)}`;
    const north = Math.max(...building.massing!.blocks.map((block) => block.y + block.depth));
    const extent = standingExtent(heights.image, heights.width, heights.height, kit.pixelsPerTile, heights.corner, north);
    const manifest = exteriorBakeManifest(building, view, kit.pixelsPerTile, heights.corner, extent,
      seasons.map(({ season }) => season));
    await fileSystem.saveProjectFile(`${folder}/exterior.png`, await png(color.data, view.width, view.height));
    for (const { season, color: seasonal } of seasons)
      await fileSystem.saveProjectFile(`${folder}/exterior_${season}.png`, await png(seasonal.data, view.width, view.height));
    await fileSystem.saveProjectFile(`${folder}/exterior_normal.png`, await png(normal, view.width, view.height));
    await fileSystem.saveProjectFile(`${folder}/exterior_height.png`, await png(heights.image, heights.width, heights.height));
    await fileSystem.saveProjectFile(`${folder}/exterior.glb`, new Blob([glb]));
    await fileSystem.saveProjectFile(`${folder}/exterior.vbake`,
      new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }));
    return folder;
  } finally {
    preview.dispose();
  }
}
