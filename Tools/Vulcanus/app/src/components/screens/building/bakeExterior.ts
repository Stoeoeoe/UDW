import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Building } from '../../../types/building';
import { assembleArchitectureShell, type ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { buildingColorFilter, inkBuildingSilhouette, inkGeometryEdges, type GeometryPasses } from '../../../lib/buildings/buildingArt';
import {
  exteriorBakeManifest,
  normalImage,
  outlineFaces,
  screenUv,
  type BakeView,
} from '../../../lib/buildings/exteriorBake';
import { fileSystem } from '../../../lib/fileSystem';
import { resourceIdToFileStem } from '../../../lib/resourceIds';
import { useEditorStore } from '../../../store/useEditorStore';
import {
  drawGeometry,
  gameCamera,
  gameCameraUvs,
  loadArchitectureScene,
  showBuilding,
  type PreviewScene,
} from './ArchitecturePreview';

/** Swaps every lit material for one showing its texture and tint as they are, and returns how to swap them back. */
function withoutLight(model: THREE.Group) {
  const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const unlit = (material: THREE.Material) => {
    if (!(material instanceof THREE.MeshLambertMaterial)) return material;
    // The roof's vertex colours light its faces, so they are left out.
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
  model.updateWorldMatrix(true, true);
  for (const part of model.children) {
    if (!part.visible || !(part instanceof THREE.Mesh)) continue;
    // Overlays such as contact shadows lie on surfaces and add none of their own.
    if (![part.material].flat().some((material) => material.depthWrite)) continue;
    const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    add((source.getAttribute('position') as THREE.BufferAttribute).clone().applyMatrix4(part.matrixWorld));
    if (source !== part.geometry) source.dispose();
  }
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

/** The exterior through the game camera without light: its colour and normal images and its mesh. */
async function drawExterior(preview: PreviewScene, pixelsPerTile: number) {
  const { scene, model, appearance } = preview;
  showBuilding(preview);
  const { camera, focus, width, height } = gameCamera(preview, pixelsPerTile, false);
  const view: BakeView = { left: focus.x + camera.left, top: focus.y + camera.top, pixel: 1 / pixelsPerTile, width, height };
  const restoreMaterials = withoutLight(model);
  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    const restoreUvs = gameCameraUvs(model);
    let geometry: GeometryPasses & { normal: Float32Array };
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    try {
      renderer.setSize(width, height);
      renderer.render(scene, camera);
      context.filter = buildingColorFilter(appearance.grade);
      context.drawImage(renderer.domElement, 0, 0);
      geometry = drawGeometry(renderer, scene, camera, width, height, true);
    } finally {
      // Release the uploaded projected UV buffers before restoring the orbit coordinates.
      for (const part of model.children) (part as THREE.Mesh).geometry.dispose();
      restoreUvs();
    }
    const color = context.getImageData(0, 0, width, height);
    const opaque = (image: ImageData) => image.data.filter((_, index) => index % 4 === 3).map((alpha) => alpha === 255 ? 1 : 0);
    const surface = opaque(color);
    const lines = appearance.grade.innerOutline ? geometry : undefined;
    if (lines) inkGeometryEdges(color, lines, appearance.grade);
    inkBuildingSilhouette(color, appearance.grade, lines);
    const inked = opaque(color);
    const mesh = screenMesh(model, view, outlineFaces(view, surface, inked, geometry.depth));
    try {
      const glb = await new GLTFExporter().parseAsync(new THREE.Mesh(mesh), { binary: true }) as ArrayBuffer;
      return { view, color, normal: normalImage(geometry.normal, inked, width, height), glb };
    } finally {
      mesh.dispose();
    }
  } finally {
    restoreMaterials();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/**
 * Bakes the building's exterior for the game into `buildings/baked/<building>/`: `exterior.png`, the colours and lines
 * through the game camera without light; `exterior_normal.png`, each pixel's surface normal; `exterior.glb`, the
 * shown surfaces with texture coordinates on those images; and `exterior.vbake`, the bake's description. Returns the
 * folder.
 */
export async function bakeExterior(building: Building, kit: ArchitectureKit) {
  const preview = await loadArchitectureScene(kit, assembleArchitectureShell(building, kit), building, () => true);
  if (!preview) throw new Error(`${building.name} could not be drawn.`);
  try {
    const { view, color, normal, glb } = await drawExterior(preview, kit.pixelsPerTile);
    const prefix = useEditorStore.getState().project?.idPrefix;
    const folder = `buildings/baked/${resourceIdToFileStem(building.id, prefix)}`;
    const manifest = exteriorBakeManifest(building, view, kit.pixelsPerTile);
    await fileSystem.saveProjectFile(`${folder}/exterior.png`, await png(color.data, view.width, view.height));
    await fileSystem.saveProjectFile(`${folder}/exterior_normal.png`, await png(normal, view.width, view.height));
    await fileSystem.saveProjectFile(`${folder}/exterior.glb`, new Blob([glb]));
    await fileSystem.saveProjectFile(`${folder}/exterior.vbake`,
      new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }));
    return folder;
  } finally {
    preview.dispose();
  }
}
