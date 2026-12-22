import { Box, Button, ButtonGroup, Flex, Text } from '@chakra-ui/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Building } from '../../../types/building';
import { fileSystem } from '../../../lib/fileSystem';
import { loadKitImage } from '../../../lib/buildings/kitAssets';
import {
  architecturePlanProblems,
  assembleArchitectureShell,
  kitInSeason,
  kitSeasons,
  type ArchitectureKit,
  type ShellPiece,
} from '../../../lib/buildings/architectureKit';
import { configurePixelArtTexture } from '../map/mapThreeUtils';
import { stairPlanIssues } from '../../../lib/buildings/stairs';
import { exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import { assembleModuleExterior, moduleExteriorShape } from '../../../lib/buildings/exterior';
import { planSize } from '../../../lib/buildings/plan';
import { DRAWN_ART, type GeometryPasses } from '../../../lib/buildings/buildingArt';
import { weatherRoof } from '../../../lib/buildings/roofWear';
import { appearanceProblems, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import type { FurnishingObject, PlacedObject } from '../../../lib/buildings/furnish';
import { useEditorStore } from '../../../store/useEditorStore';
import { drawInteriorPreview } from './interiorPreview';
import { drawLitExterior } from './bakeExterior';
import { ExteriorSelectionOverlay, type ExteriorEditing } from './ExteriorSelectionOverlay';
import { projectGameLight } from '../../../lib/gameLight';
import { SEASON_NAMES, type Season } from '../../../lib/seasons';
import { CompactSelect } from '../../common/Fields';

const loader = new GLTFLoader();
const unitPiece = (id: string): ShellPiece => ({ id, position: [0, 0, 0] });

/** A material's texture: its repeating tile, or with `whole` its whole image including any border ring. */
async function textureFor(
  kit: ArchitectureKit,
  asset: ArchitectureKit['materials'][number] | ArchitectureKit['sprites'][number],
  whole = false,
  wearSeed?: string,
) {
  const image = await loadKitImage(asset.file);
  const source = await createImageBitmap(image);
  const [width, height] = [source.width, source.height];
  source.close();
  if (width !== asset.pixels[0] || height !== asset.pixels[1])
    throw new Error(
      `Image ${asset.id} must be ${asset.pixels.join(' × ')} pixels as declared in the kit.`,
    );
  const ring = whole || !('borderPixels' in asset) ? 0 : asset.borderPixels ?? 0;
  const bitmap = await createImageBitmap(image, ring, ring, width - 2 * ring, height - 2 * ring, {
    imageOrientation: 'flipY',
  });
  const texture = new THREE.Texture(bitmap);
  if (wearSeed !== undefined) {
    // Repeat the original art at its native scale. Weather the larger area once so neighbouring
    // repetitions of the same tile have different chips and moss.
    const repeatsX = Math.max(2, Math.ceil(192 / bitmap.width));
    const repeatsY = Math.max(2, Math.ceil(192 / bitmap.height));
    const canvas = new OffscreenCanvas(repeatsX * bitmap.width, repeatsY * bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = ctx.createPattern(bitmap, 'repeat')!;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const { mossAmount, chipAmount, fineWear } = kit.appearance.roof;
    weatherRoof(pixels, wearSeed, mossAmount, chipAmount, fineWear, 'roofWear' in asset ? asset.roofWear : undefined);
    ctx.putImageData(pixels, 0, 0);
    texture.image = canvas.transferToImageBitmap();
    bitmap.close();
    texture.repeat.set(1 / repeatsX, 1 / repeatsY);
  }
  configurePixelArtTexture(texture);
  if ('repeatTiles' in asset) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  return texture;
}

/** Marks the transparent texels above the art in each column, such as the corners above an arch. */
function shoulderMask(bitmap: ImageBitmap) {
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const pixels = context.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height * 4);
  // The bitmap is already flipped, so the last row is the top of the art.
  for (let x = 0; x < width; x++)
    for (let y = height - 1; y >= 0 && !pixels[4 * (y * width + x) + 3]; y--)
      mask.fill(255, 4 * (y * width + x), 4 * (y * width + x) + 4);
  const texture = new THREE.DataTexture(mask, width, height);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.channel = 1;
  texture.needsUpdate = true;
  return texture;
}

function wallSpriteGeometry(
  { pixels: [width, height], anchorPixels: [x, y] }: ArchitectureKit['sprites'][number],
  density: number,
) {
  return new THREE.PlaneGeometry(width / density, height / density).translate(
    (width / 2 - x) / density,
    (y + 1 - height / 2) / density,
    0,
  );
}

/** Resized box faces keep their texture repeat rate in each local planar direction. */
function scaleUvs(geometry: THREE.BufferGeometry, scale: NonNullable<ShellPiece['scale']>) {
  const normals = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const x = Math.abs(normals.getX(i));
    const y = Math.abs(normals.getY(i));
    const z = Math.abs(normals.getZ(i));
    const u = x > y && x > z ? scale[2] : scale[0];
    const v = y >= x && y >= z ? scale[2] : scale[1];
    uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  }
}

/** Give edge faces, such as the vertical roof ends, their own material and texture coordinates. */
function splitEdgeFaces(geometry: THREE.BufferGeometry, isEdge: (normal: THREE.Vector3) => boolean) {
  const normals = geometry.getAttribute('normal');
  const endFaces = new Uint8Array(normals.count);
  const normal = new THREE.Vector3();
  geometry.clearGroups();
  for (let i = 0; i < normals.count; i += 3) {
    const end = isEdge(normal.fromBufferAttribute(normals, i));
    const material = end ? 1 : 0;
    if (end) endFaces.fill(1, i, i + 3);
    const group = geometry.groups.at(-1);
    if (group?.materialIndex === material) group.count += 3;
    else geometry.addGroup(i, 3, material);
  }
  geometry.userData.edgeFaces = endFaces;
}

function contactShadowMesh([width, height]: [number, number], shadows: KitAppearance['shadows']) {
  const geometry = new THREE.PlaneGeometry(width, height, 1, 3);
  const positions = geometry.getAttribute('position');
  const colors = new THREE.BufferAttribute(new Float32Array(positions.count * 4), 4);
  for (let i = 0; i < positions.count; i++) {
    const weight = positions.getY(i) / height + 0.5;
    colors.setXYZW(i, 1, 1, 1, shadows.contactOpacity * weight ** 2);
  }
  geometry.setAttribute('color', colors);
  return new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: shadows.contactColor,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    }),
  );
}

export async function loadArchitectureScene(
  kit: ArchitectureKit,
  pieces: ShellPiece[],
  building: Building | undefined,
  isCurrent: () => boolean,
) {
  const scene = new THREE.Scene();
  const { appearance } = kit;
  const model = new THREE.Group();
  scene.add(model);
  const addPiece = (mesh: THREE.Mesh, piece: ShellPiece) => {
    mesh.userData.pieceId = piece.id;
    mesh.userData.pickId = piece.pickId;
    mesh.userData.pickRanges = piece.surface?.pickRanges;
    if (piece.interiorOnly) mesh.userData.interiorOnly = true;
    if (piece.exteriorOnly) mesh.userData.exteriorOnly = true;
    model.add(mesh);
  };
  const meshes = new Map<string, THREE.BufferGeometry>();
  const textures = new Map<string, THREE.Texture>();
  const masks: THREE.Texture[] = [];
  const dispose = () => {
    masks.forEach((mask) => mask.dispose());
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
        else object.material.dispose();
      }
    });
    meshes.forEach((geometry) => geometry.dispose());
    textures.forEach((texture) => {
      (texture.image as ImageBitmap).close();
      texture.dispose();
    });
  };
  const pixelData = new Map<string, ImageData>();
  /** A material's texels as drawn, top row first. */
  const texels = async (asset: ArchitectureKit['materials'][number]) => {
    if (!pixelData.has(asset.id)) {
      const bitmap = await createImageBitmap(await loadKitImage(asset.file));
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      pixelData.set(asset.id, context.getImageData(0, 0, context.canvas.width, context.canvas.height));
    }
    return pixelData.get(asset.id)!;
  };
  const texture = async (asset: Parameters<typeof textureFor>[1], whole = false, wearSeed?: string) => {
    const key = 'repeatTiles' in asset ? `material:${asset.id}${whole ? ':whole' : ''}${wearSeed === undefined ? '' : ':weathered'}` : `sprite:${asset.id}`;
    if (!textures.has(key)) textures.set(key, await textureFor(kit, asset, whole, wearSeed));
    return textures.get(key)!;
  };
  try {
        for (const piece of pieces) {
      if (piece.wallTint) {
        const tint = piece.wallTint;
        const asset = kit.materials.find(({ id }) => id === piece.material);
        if (!asset) throw new Error(`The kit has no material ${piece.material} for ${piece.id}.`);
        const source = await texels(asset);
        if (!isCurrent()) {
          dispose();
          return;
        }
        // Each weathered texel is the wall's own texel there, darkened by whole shade steps, and lit like the wall.
        const { shadeStep } = appearance.adornments.weathering;
        const { width, height, shades } = tint;
        const wrap = (value: number, size: number) => ((value % size) + size) % size;
        const pixels = new Uint8Array(4 * shades.length);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const index = y * width + x;
            if (!shades[index]) continue;
            const along = tint.left + (tint.reverse ? width - x - 1 : x) + tint.texelOffset;
            // The wall's texture starts at its foot, so its first texel row is the image's last.
            const row = source.height - 1 - wrap(tint.bottom + y, source.height);
            const from = 4 * (row * source.width + wrap(along, source.width));
            const darken = Math.max(0, 1 - shades[index] * shadeStep);
            for (let channel = 0; channel < 3; channel++)
              pixels[4 * index + channel] = Math.round(source.data[from + channel] * darken);
            pixels[4 * index + 3] = 255;
          }
        }
        const map = new THREE.DataTexture(pixels, width, height);
        map.colorSpace = THREE.SRGBColorSpace;
        map.magFilter = THREE.NearestFilter;
        map.minFilter = THREE.NearestFilter;
        map.needsUpdate = true;
        masks.push(map);
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(width / kit.pixelsPerTile, height / kit.pixelsPerTile),
          new THREE.MeshLambertMaterial({ map, alphaTest: 0.5 }),
        );
        mesh.position.fromArray(piece.position);
        mesh.rotation.y = (piece.turn ?? 0) * Math.PI / 2;
        mesh.userData.weather = true;
        addPiece(mesh, piece);
        continue;
      }
      if (piece.contactShadow) {
        const mesh = contactShadowMesh(piece.contactShadow, appearance.shadows);
        mesh.userData.contactShadow = true;
        mesh.position.fromArray(piece.position);
        if (piece.turn) mesh.rotation.y = piece.turn * Math.PI / 2;
        if (piece.roll) mesh.rotation.z = piece.roll;
        if (piece.flat) mesh.rotation.x = -Math.PI / 2;
        if (piece.roof) mesh.userData.roof = true;
        mesh.userData.exteriorOnly = true;
        addPiece(mesh, piece);
        continue;
      }
      if (piece.sprite && piece.shoulders) {
        const sprite = kit.sprites.find(({ id }) => id === piece.id)!;
        const materialAsset = kit.materials.find(({ id }) => id === piece.shoulders);
        if (!materialAsset) throw new Error(`The kit has no material ${piece.shoulders}.`);
        const art = await texture(sprite);
        const map = await texture(materialAsset);
        if (!isCurrent()) {
          dispose();
          return;
        }
        const mask = shoulderMask(art.image as ImageBitmap);
        masks.push(mask);
        const geometry = wallSpriteGeometry(sprite, kit.pixelsPerTile);
        geometry.setAttribute('uv1', geometry.getAttribute('uv').clone());
        // Tile the material in world units in the orbit view; the game view reprojects it.
        const positions = geometry.getAttribute('position');
        const uv = geometry.getAttribute('uv');
        for (let i = 0; i < uv.count; i++)
          uv.setXY(i, positions.getX(i) / materialAsset.repeatTiles[0], positions.getY(i) / materialAsset.repeatTiles[1]);
        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshLambertMaterial({ map, alphaMap: mask, alphaTest: 0.5 }),
        );
        mesh.position.fromArray(piece.position);
        if (piece.turn) mesh.rotation.y = piece.turn * Math.PI / 2;
        mesh.userData.exteriorOnly = true;
        mesh.userData.repeatTiles = materialAsset.repeatTiles;
        addPiece(mesh, piece);
        continue;
      }
      if (piece.sprite) {
        const sprite = kit.sprites.find(({ id }) => id === piece.id)!;
        const map = await texture(sprite);
        if (!isCurrent()) {
          dispose();
          return;
        }
        // Wear such as cracks is drawn in the wall's own colours, so it is lit and shaded like the wall.
        const wear = sprite.category === 'wear';
        const mesh = new THREE.Mesh(
          wallSpriteGeometry(sprite, kit.pixelsPerTile),
          wear ? new THREE.MeshLambertMaterial({ map, alphaTest: 0.5 })
            : new THREE.MeshBasicMaterial({ map, alphaTest: 0.5, color: piece.tint ?? 0xffffff }),
        );
        if (wear) mesh.userData.weather = true;
        else mesh.userData.drawnArt = true;
        mesh.position.fromArray(piece.position);
        if (piece.turn) mesh.rotation.y = piece.turn * Math.PI / 2;
        if (piece.roof) mesh.userData.roof = true;
        if (piece.castShadow) mesh.userData.castShadow = true;
        mesh.userData.exteriorOnly = true;
        addPiece(mesh, piece);
        continue;
      }
      if (piece.surface) {
        const asset = kit.materials.find(({ id }) => id === piece.material);
        if (!asset) throw new Error(`The kit has no material ${piece.material} for ${piece.id}.`);
        const { texels } = piece.surface;
        if (texels && !asset.borderPixels) throw new Error(`Material ${asset.id} has no border for ${piece.id}.`);
        const roof = appearance.roof;
        const tiled = (asset.roofWear ?? 'tile') === 'tile';
        const pitchedSurface = piece.id === 'exterior-roof' || piece.id === 'exterior-valley';
        const deckSurface = piece.id === 'exterior-deck';
        const wearEligible = pitchedSurface || deckSurface;
        const wearSeed = wearEligible && roof.wearMaterials.includes(asset.id)
          && (roof.fineWear || ((tiled || asset.roofWear === 'mineral') && (roof.mossAmount || roof.chipAmount)))
          ? building?.id : undefined;
        const map = await texture(asset, texels, wearSeed);
        if (!isCurrent()) {
          dispose();
          return;
        }
        const scale = texels ? asset.pixels : asset.repeatTiles;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(piece.surface.vertices, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(piece.surface.tiles.map(
          (coordinate, index) => coordinate / scale[index % 2],
        ), 2));
        geometry.computeVertexNormals();
        if (wearSeed !== undefined && pitchedSurface) {
          const uv = geometry.getAttribute('uv');
          const normals = geometry.getAttribute('normal');
          // Offset opposing slopes by whole repeats of the original tiles so only the wear differs.
          for (let i = 0; i < uv.count; i++)
            uv.setXY(i, uv.getX(i) + (normals.getX(i) > 0.01 ? 1 : 0), uv.getY(i) + (normals.getZ(i) > 0.01 ? 1 : 0));
        }
        // Trim with an inked border shows its painted colours, without the roof's tint on its faces.
        const drawn = Boolean(texels && asset.inkedBorder);
        const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
          map, color: piece.tint ?? 0xffffff, side: THREE.DoubleSide,
        }));
        mesh.userData.exteriorSurface = true;
        if (piece.roof) mesh.userData.roof = true;
        if (drawn) mesh.userData.drawnArt = true;
        if (piece.sunlit) mesh.userData.sunlit = true;
        addPiece(mesh, piece);
        continue;
      }
      const entry = kit.geometry.find(({ id }) => id === piece.id);
      if (!entry) throw new Error(`The kit has no piece ${piece.id}.`);
      const loadMesh = async () => {
        if (meshes.has(piece.id)) return;
        const data = await (await fileSystem.loadAsset(entry.file)).arrayBuffer();
        const gltf = await loader.parseAsync(data, '');
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          meshes.set(piece.id, object.geometry);
          const material = object.material as THREE.MeshStandardMaterial;
          material.map?.dispose();
          material.dispose();
        });
        if (!meshes.has(piece.id)) throw new Error(`Piece ${piece.id} has no mesh.`);
      };
      // Features and individual kit previews reference the mesh directly.
      if (piece.painted || entry.texture) {
        if (!entry.texture) throw new Error(`Piece ${piece.id} is not painted.`);
        const key = `painted:${entry.texture}`;
        // glTF texture coordinates start at the image's top left, so the image is not flipped.
        if (!textures.has(key)) {
          const map = new THREE.Texture(await createImageBitmap(await loadKitImage(entry.texture)));
          configurePixelArtTexture(map);
          map.flipY = false;
          textures.set(key, map);
        }
        await loadMesh();
        if (!isCurrent()) {
          dispose();
          return;
        }
        const mesh = new THREE.Mesh(meshes.get(piece.id)!.clone(),
          new THREE.MeshLambertMaterial({ map: textures.get(key)!, alphaTest: 0.5 }));
        mesh.position.fromArray(piece.position);
        if (piece.turn) mesh.rotation.y = (piece.turn * Math.PI) / 2;
        if (piece.exteriorOnly) mesh.userData.exteriorOnly = true;
        mesh.userData.painted = true;
        addPiece(mesh, piece);
        continue;
      }
      const materialId = piece.material ?? entry.material;
      const materialAsset = kit.materials.find(({ id }) => id === materialId);
      if (!materialAsset) throw new Error(`The kit has no material ${materialId}.`);
      const map = await texture(materialAsset);
      const edgeAsset = piece.edgeMaterial ? kit.materials.find(({ id }) => id === piece.edgeMaterial) : undefined;
      if (piece.edgeMaterial && !edgeAsset) throw new Error(`The kit has no edge material ${piece.edgeMaterial}.`);
      const edgeMap = edgeAsset && await texture(edgeAsset);
      await loadMesh();
      if (!isCurrent()) {
        dispose();
        return;
      }
      const sourceGeometry = meshes.get(piece.id)!;
      const geometry = edgeAsset && sourceGeometry.index ? sourceGeometry.toNonIndexed() : sourceGeometry.clone();
      if (edgeAsset) splitEdgeFaces(geometry, (normal) => Math.abs(normal.y) < 0.5);
      const material = new THREE.MeshLambertMaterial({ map, color: piece.tint ?? 0xffffff, side: THREE.DoubleSide });
      const edge = edgeMap && new THREE.MeshLambertMaterial({ map: edgeMap, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, edge ? [material, edge] : material);
      mesh.position.fromArray(piece.position);
      if (piece.roof) mesh.userData.roof = true;
      if (piece.exteriorOnly) mesh.userData.exteriorOnly = true;
      mesh.userData.floor = piece.floor;
      mesh.userData.repeatTiles = materialAsset.repeatTiles;
      mesh.userData.verticalCourses = entry.category === 'roof' && materialAsset.verticalCourses;
      if (piece.turn) mesh.rotation.y = (piece.turn * Math.PI) / 2;
      if (piece.roll) mesh.rotation.z = piece.roll;
      if (piece.scale) {
        mesh.scale.fromArray(piece.scale);
        scaleUvs(geometry, piece.scale);
      }
      if (edgeAsset) mesh.userData.edgeRepeat = edgeAsset.repeatTiles;
      addPiece(mesh, piece);
    }

    const lights = new THREE.Group();
    lights.add(new THREE.AmbientLight(appearance.orbitAmbient.color, appearance.orbitAmbient.intensity));
    const sun = new THREE.DirectionalLight(appearance.orbitSun.color, appearance.orbitSun.intensity);
    sun.position.set(appearance.orbitSun.x, appearance.orbitSun.y, appearance.orbitSun.z);
    lights.add(sun);
    scene.add(lights);
    return { scene, model, lights, appearance, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

export type PreviewScene = NonNullable<Awaited<ReturnType<typeof loadArchitectureScene>>>;
function projectedExteriorUvs(mesh: THREE.Mesh) {
  const vertex = new THREE.Vector3();
  const positions = mesh.geometry.getAttribute('position');
  const [repeatX, repeatY]: [number, number] = mesh.userData.repeatTiles;
  const edgeFaces: Uint8Array | undefined = mesh.geometry.userData.edgeFaces;
  const edgeRepeat: [number, number] | undefined = mesh.userData.edgeRepeat;
  const projected = new THREE.BufferAttribute(new Float32Array(positions.count * 2), 2);
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
    const screenY = vertex.y - vertex.z;
    const edge = edgeRepeat && edgeFaces?.[i] ? edgeRepeat : undefined;
    if (edge) {
      projected.setXY(i, vertex.x / edge[0], screenY / edge[1]);
    } else if (mesh.userData.verticalCourses) {
      // Let shingle rows bend around a roof and narrow towards its crown.
      // Retain some screen height to keep the far side of a dome readable.
      const local = vertex.sub(mesh.position);
      projected.setXY(i, (local.y - 0.65 * local.z) / repeatX, local.x * (0.8 + 0.12 * local.y) / repeatY);
    } else {
      projected.setXY(i, vertex.x / repeatX, screenY / repeatY);
    }
  }
  return projected;
}

export function gameCameraUvs(model: THREE.Group) {
  model.updateWorldMatrix(true, true);
  const restore = model.children.flatMap((part) => {
    const mesh = part as THREE.Mesh;
    if (!mesh.userData.repeatTiles) return [];
    const original = mesh.geometry.getAttribute('uv');
    mesh.geometry.setAttribute('uv', projectedExteriorUvs(mesh));
    return [() => mesh.geometry.setAttribute('uv', original)];
  });
  return () => restore.forEach((reset) => reset());
}

/**
 * The scene's geometry through the game camera, pixel by pixel, row by row from the top: each pixel's distance from the
 * camera in tiles, the way its surface faces in view space, and which mesh it shows, counted from one. Cut-out sprites
 * keep their shapes.
 */
export type ExteriorPickPixels = { ids: string[]; pixels: Uint32Array };

export function drawGeometry(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera,
  width: number, height: number): GeometryPasses;
export function drawGeometry(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera,
  width: number, height: number, worldNormals: true, pickExterior?: boolean): GeometryPasses & {
    normal: Float32Array; picking?: ExteriorPickPixels;
  };
/** With `worldNormals`, also each pixel's surface normal in world space, turned toward the camera. */
export function drawGeometry(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera,
  width: number, height: number, worldNormals = false, pickExterior = false): GeometryPasses & {
    normal?: Float32Array; picking?: ExteriorPickPixels;
  } {
  const target = new THREE.WebGLRenderTarget(width, height);
  const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
  const passMaterials: THREE.ShaderMaterial[] = [];
  const featureIds = new Map<string, number>();
  const featureGeometries: THREE.BufferGeometry[] = [];
  const featureNumber = (id: string) => {
    const index = featureIds.get(id) ?? featureIds.size + 1;
    featureIds.set(id, index);
    return index;
  };
  scene.traverseVisible((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const { map, alphaMap, alphaTest } = part.material as THREE.MeshLambertMaterial;
    map?.updateMatrix();
    const index = part.userData.drawnArt ? DRAWN_ART : passMaterials.length + 1;
    const feature = pickExterior && part.userData.pickId ? featureNumber(part.userData.pickId) : 0;
    const ranges = pickExterior ? part.userData.pickRanges as NonNullable<ShellPiece['surface']>['pickRanges'] : undefined;
    if (ranges) {
      const numbers = new Float32Array(part.geometry.getAttribute('position').count);
      for (const { from, to, id } of ranges) numbers.fill(featureNumber(id), from, to);
      part.geometry.setAttribute('featureNumber', new THREE.BufferAttribute(numbers, 1));
      featureGeometries.push(part.geometry);
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { map: { value: map }, alphaMap: { value: alphaMap }, uvTransform: { value: map?.matrix ?? new THREE.Matrix3() },
        alphaTest: { value: map ? alphaTest : 0 }, pass: { value: 0 }, feature: { value: feature },
        piece: { value: new THREE.Vector3(index >> 16, (index >> 8) & 255, index & 255).divideScalar(255) } },
      defines: { ...(map && { USE_CUTOUT: '' }), ...(alphaMap && { USE_ALPHA_MASK: '' }),
        ...(ranges && { USE_FEATURE_RANGES: '' }) },
      side: (part.material as THREE.Material).side,
      // Each pixel's facing comes from its surface as drawn, so models without stored normals crease too.
      vertexShader: `uniform mat3 uvTransform;
        uniform float feature;
        varying float pickedFeature;
        #ifdef USE_FEATURE_RANGES
          attribute float featureNumber;
        #endif
        varying vec2 cutoutUv;
        varying vec3 viewPosition;
        varying vec3 worldPosition;
        void main() {
          #ifdef USE_FEATURE_RANGES
            pickedFeature = featureNumber;
          #else
            pickedFeature = feature;
          #endif
          cutoutUv = (uvTransform * vec3(uv, 1.0)).xy;
          worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          viewPosition = view.xyz;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `uniform sampler2D map;
        uniform sampler2D alphaMap;
        uniform float alphaTest;
        uniform int pass;
        uniform vec3 piece;
        varying float pickedFeature;
        varying vec2 cutoutUv;
        varying vec3 viewPosition;
        varying vec3 worldPosition;
        void main() {
          #ifdef USE_CUTOUT
            float alpha = texture2D(map, cutoutUv).a;
            #ifdef USE_ALPHA_MASK
              alpha *= texture2D(alphaMap, cutoutUv).g;
            #endif
            if (alpha < alphaTest) discard;
          #endif
          if (pass == 0) {
            float scaled = gl_FragCoord.z * 255.0;
            gl_FragColor = vec4(floor(scaled) / 255.0, fract(scaled), 0.0, 1.0);
          } else if (pass == 1) {
            vec3 normal = normalize(cross(dFdx(viewPosition), dFdy(viewPosition)));
            gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
          } else if (pass == 2) {
            gl_FragColor = vec4(piece, 1.0);
          } else if (pass == 3) {
            // The game camera looks along -(0, 1, 1): up and south face it.
            vec3 normal = normalize(cross(dFdx(worldPosition), dFdy(worldPosition)));
            if (dot(normal, vec3(0.0, 1.0, 1.0)) < 0.0) normal = -normal;
            gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
          } else {
            float id = floor(pickedFeature + 0.5);
            gl_FragColor = vec4(vec3(floor(id / 65536.0), mod(floor(id / 256.0), 256.0), mod(id, 256.0)) / 255.0, 1.0);
          }
        }`,
    });
    swapped.push([part, part.material]);
    passMaterials.push(material);
    part.material = material;
  });
  const draw = (pass: number) => {
    for (const material of passMaterials) material.uniforms.pass.value = pass;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const bytes = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, bytes);
    return bytes;
  };
  try {
    const [depthBytes, facingBytes, pieceBytes] = [draw(0), draw(1), draw(2)];
    const normalBytes = worldNormals ? draw(3) : undefined;
    const featureBytes = featureIds.size ? draw(4) : undefined;
    const range = camera.far - camera.near;
    const depth = new Float32Array(width * height);
    const facing = new Float32Array(width * height * 3);
    const piece = new Uint32Array(width * height);
    const normal = normalBytes && new Float32Array(width * height * 3);
    const featurePixels = featureBytes && new Uint32Array(width * height);
    // The render target's rows run from the bottom.
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const offset = 4 * ((height - 1 - y) * width + x);
        const pixel = y * width + x;
        depth[pixel] = camera.near + range * (depthBytes[offset] + depthBytes[offset + 1] / 255) / 255;
        for (let axis = 0; axis < 3; axis++) facing[3 * pixel + axis] = facingBytes[offset + axis] / 127.5 - 1;
        if (normal && normalBytes[offset + 3])
          for (let axis = 0; axis < 3; axis++) normal[3 * pixel + axis] = normalBytes[offset + axis] / 127.5 - 1;
        piece[pixel] = (pieceBytes[offset] << 16) | (pieceBytes[offset + 1] << 8) | pieceBytes[offset + 2];
        if (featurePixels && featureBytes)
          featurePixels[pixel] = (featureBytes[offset] << 16) | (featureBytes[offset + 1] << 8) | featureBytes[offset + 2];
      }
    return { depth, facing, piece, pixel: (camera.right - camera.left) / camera.zoom / width, normal,
      picking: featurePixels && { ids: [...featureIds.keys()], pixels: featurePixels } };
  } finally {
    for (const [part, material] of swapped) part.material = material;
    for (const material of passMaterials) material.dispose();
    for (const geometry of featureGeometries) {
      geometry.dispose();
      geometry.deleteAttribute('featureNumber');
    }
    renderer.setRenderTarget(null);
    target.dispose();
  }
}

/**
 * The game camera on the shown model: Unity's view, with a tile round the model and, given the direction towards the
 * `sun`, room for the shadow it casts. `focus` is the view's centre, in tiles across and up the screen.
 */
export function gameCamera({ model }: Pick<PreviewScene, 'model'>, pixelsPerTile: number, sun?: THREE.Vector3) {
  const viewBounds = new THREE.Box2();
  const bounds = new THREE.Box3();
  // The orbit view may have rendered the model at interior scale. Measure at the current scale.
  model.updateWorldMatrix(true, true);
  for (const part of model.children) {
    if (part.visible) bounds.union(new THREE.Box3().setFromObject(part));
  }
  viewBounds.expandByPoint(new THREE.Vector2(bounds.min.x, bounds.min.y - bounds.max.z));
  viewBounds.expandByPoint(new THREE.Vector2(bounds.max.x, bounds.max.y - bounds.min.z));
  const houseHeight = bounds.max.y - bounds.min.y;
  if (sun) {
    const cast = (-houseHeight * sun.z) / sun.y;
    viewBounds.min.y -= Math.max(0, cast);
    viewBounds.max.y += Math.max(0, -cast);
  }
  const size = viewBounds.getSize(new THREE.Vector2()).addScalar(2);
  if (sun)
    size.x += (2 * houseHeight * Math.abs(sun.x)) / sun.y;
  const focus = viewBounds
    .getCenter(new THREE.Vector2())
    .multiplyScalar(pixelsPerTile)
    .round()
    .divideScalar(pixelsPerTile);
  const width = 2 * Math.ceil((size.x * pixelsPerTile) / 2);
  const height = 2 * Math.ceil((size.y * pixelsPerTile) / 2);
  const camera = new THREE.OrthographicCamera(
    -width / (2 * pixelsPerTile),
    width / (2 * pixelsPerTile),
    height / (2 * pixelsPerTile),
    -height / (2 * pixelsPerTile),
    0,
    200,
  );
  // Supply the Unity view directly. Three's camera update strips the view's scale.
  camera.matrixWorldInverse.set(1, 0, 0, -focus.x, 0, 1, -1, -focus.y, 0, 1, 1, -100, 0, 0, 0, 1);
  camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
  camera.matrixWorldAutoUpdate = false;
  return { camera, focus, width, height };
}

/** Draws a single piece, with no building, through the game camera under the scene's own lights. */
export function drawGameCamera(
  canvas: HTMLCanvasElement,
  preview: PreviewScene,
  pixelsPerTile: number,
) {
  const { scene, model } = preview;
  const { camera, width, height } = gameCamera(preview, pixelsPerTile);
  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    const restoreUvs = gameCameraUvs(model);
    try {
      renderer.setSize(width, height);
      renderer.render(scene, camera);
    } finally {
      // Release the uploaded projected UV buffers before restoring the orbit coordinates.
      for (const part of model.children) (part as THREE.Mesh).geometry.dispose();
      restoreUvs();
    }
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width * 2}px`;
    canvas.style.height = `${height * 2}px`;
    canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** A WebGL view of the scene in `host` that the user orbits by dragging; `frame` fits the camera to what shows. */
export function mountOrbitView(host: HTMLDivElement, scene: THREE.Scene, label = '3D orbit preview') {
  const camera = new THREE.PerspectiveCamera(40);
  camera.position.set(1, 0.75, 1);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', label);
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';
  renderer.setPixelRatio(window.devicePixelRatio);
  host.appendChild(canvas);

  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  const render = () => renderer.render(scene, camera);
  const frame = () => {
    const bounds = new THREE.Box3();
    scene.traverseVisible((part) => {
      if (part instanceof THREE.Mesh) bounds.union(new THREE.Box3().setFromObject(part));
    });
    const { center, radius } = bounds.getBoundingSphere(new THREE.Sphere());
    const direction = camera.position.clone().sub(controls.target).normalize();
    const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(camera.aspect, 1));
    controls.target.copy(center);
    controls.minDistance = radius * 0.3;
    controls.maxDistance = radius * 15;
    camera.near = radius / 100;
    camera.far = radius * 30;
    camera.position.copy(center).addScaledVector(direction, (radius * 1.08) / Math.sin(halfFov));
    camera.updateProjectionMatrix();
    controls.update();
    render();
  };
  const resize = () => {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  };
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  frame();

  const dispose = () => {
    observer.disconnect();
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
  return { render, frame, dispose, camera, canvas, controls };
}

export function showBuilding({ model }: PreviewScene, floor?: number) {
  for (const part of model.children)
    part.visible = floor === undefined ? !part.userData.interiorOnly :
      (!part.userData.roof && !part.userData.exteriorOnly && part.userData.floor <= floor);
}

export function ArchitecturePreview({
  kit: baseKit,
  building,
  module,
  floor = 0,
  pieceId,
  fitGameCamera = false,
  exteriorEditing,
  placed,
  furnishing,
}: {
  kit: ArchitectureKit;
  building?: Building;
  module?: KitAppearance['modules'][number];
  floor?: number;
  pieceId?: string;
  fitGameCamera?: boolean;
  exteriorEditing?: ExteriorEditing;
  /** The shown floor's furniture as a bake would place it, and the objects it was chosen from, for the Furnished view. */
  placed?: PlacedObject[];
  furnishing?: FurnishingObject[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const gameScroll = useRef<HTMLDivElement>(null);
  const centeredFor = useRef<string>();
  const interiorCanvas = useRef<HTMLCanvasElement>(null);
  const orbitHost = useRef<HTMLDivElement>(null);
  const orbit = useRef<ReturnType<typeof mountOrbitView>>();
  const [mode, setMode] = useState<'game' | 'orbit' | 'interior'>('game');
  const [selectEnabled, setSelectEnabled] = useState(true);
  const [selectionFrame, setSelectionFrame] = useState<ReturnType<typeof drawLitExterior> & {
    modelDepth: number; source: ShellPiece[];
  }>();
  const canSelect = Boolean(exteriorEditing);
  const pickExterior = canSelect && selectEnabled;
  // The season the kit's materials are shown in; none shows their own textures.
  const [season, setSeason] = useState<Season>();
  const seasons = useMemo(() => kitSeasons(baseKit), [baseKit]);
  const kit = useMemo(() => season ? kitInSeason(baseKit, season) : baseKit, [baseKit, season]);
  // The Furnished view sits centred and is dragged to pan.
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panStart = useRef<{ x: number; y: number; from: { x: number; y: number } }>();
  const objects = useEditorStore((state) => state.objects);
  const project = useEditorStore((state) => state.project);
  const tilesets = useEditorStore((state) => state.tilesets);
  const sprites = useEditorStore((state) => state.loadedSprites);
  const [showRoof, setShowRoof] = useState(true);
  const [preview, setPreview] = useState<PreviewScene>();
  // A change to the source pieces disposes the current scene before its replacement loads.
  const loadedPieces = useRef<ShellPiece[]>();
  const [error, setError] = useState('');
  const { pieces, problems } = useMemo((): { pieces: ShellPiece[]; problems: string[] } => {
    const problems = building || module ? appearanceProblems(kit.appearance, kit) : [];
    if (building) {
      problems.push(...architecturePlanProblems(building, kit), ...stairPlanIssues(building, false).map(({ message }) => message));
    }
    if (problems.length) return { pieces: [], problems };
    try {
      const pieces = building ? assembleArchitectureShell(building, kit) :
        module ? assembleModuleExterior(module, kit) : pieceId ? [unitPiece(pieceId)] : [];
      return { pieces, problems };
    } catch (failure) {
      return { pieces: [], problems: [failure instanceof Error ? failure.message : String(failure)] };
    }
  }, [building, kit, module, pieceId]);
  useEffect(() => {
    setPreview(undefined);
    setError('');
    if (!pieces.length) return;
    let active = true;
    let dispose: (() => void) | undefined;
    void loadArchitectureScene(kit, pieces, building, () => active)
      .then((result) => {
        if (!result) return;
        if (!active) {
          result.dispose();
          return;
        }
        dispose = result.dispose;
        loadedPieces.current = pieces;
        setPreview(result);
      })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [kit, pieces, building]);
  useEffect(() => {
    if (!preview || loadedPieces.current !== pieces) return;
    setError('');
    try {
      if (mode === 'orbit' && orbitHost.current) {
        showBuilding(preview);
        orbit.current = mountOrbitView(orbitHost.current, preview.scene);
        return () => {
          orbit.current?.dispose();
          orbit.current = undefined;
        };
      }
      if (mode === 'game' && canvas.current) {
        if (building || module) {
          const massing = module ? moduleExteriorShape(module) : building!.massing!;
          const frame = drawLitExterior(canvas.current, preview, massing, kit, projectGameLight(project), pickExterior);
          if (pickExterior) setSelectionFrame({ ...frame, source: pieces,
            modelDepth: module ? module.depth : Math.max(...massing.blocks.map(({ y, depth }) => y + depth)) });
        }
        else {
          showBuilding(preview);
          drawGameCamera(canvas.current, preview, kit.pixelsPerTile);
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [mode, preview, pieces, building, module, kit, project, pickExterior]);
  useEffect(() => {
    if (!preview || mode !== 'orbit') return;
    showBuilding(preview, showRoof ? undefined : floor);
    orbit.current?.frame();
  }, [mode, preview, showRoof, floor]);

  // The Furnished view draws the shown floor as its bake would, furniture included, without baking.
  useEffect(() => {
    if (mode !== 'interior' || !building || !placed || !furnishing || problems.length || !interiorCanvas.current) return;
    let active = true;
    setError('');
    const art = (objectId: string) => {
      const object = objects.find(({ id }) => id === objectId);
      const tileset = object && tilesets.get(object.tilesetId);
      const sprite = tileset && sprites.get(tileset.spriteSheet);
      return object && tileset && sprite ? { sprite, columns: tileset.columns, tiles: object.tiles } : undefined;
    };
    drawInteriorPreview({ canvas: interiorCanvas.current, building, kit, floor, placed, objects: furnishing, art,
      active: () => active })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      active = false;
    };
  }, [mode, building, kit, floor, placed, furnishing, problems, objects, tilesets, sprites]);

  const exterior = building?.massing && exteriorFootprint(building.massing);

  useEffect(() => {
    if (mode !== 'game' || fitGameCamera || !selectionFrame) return;
    const key = `${building?.id ?? module?.id ?? pieceId ?? ''}:${mode}`;
    if (centeredFor.current === key) return;
    const el = gameScroll.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
      el.scrollTop = Math.max(0, (el.scrollHeight - el.clientHeight) / 2);
      centeredFor.current = key;
    });
    return () => cancelAnimationFrame(frame);
  }, [building?.id, module?.id, pieceId, mode, fitGameCamera, selectionFrame]);

  return (
    <Flex p={3} h="full" minH={0} direction="column" gap={2}>
      <Flex gap={2} wrap="wrap" align="center">
        <ButtonGroup size="xs" variant="outline" isAttached>
          <Button
            aria-pressed={mode === 'game'}
            isActive={mode === 'game'}
            onClick={() => setMode('game')}
          >
            Game camera
          </Button>
          <Button
            aria-pressed={mode === 'orbit'}
            isActive={mode === 'orbit'}
            onClick={() => setMode('orbit')}
          >
            3D orbit
          </Button>
          {placed && (
            <Button
              aria-pressed={mode === 'interior'}
              isActive={mode === 'interior'}
              onClick={() => setMode('interior')}
            >
              Furnished
            </Button>
          )}
        </ButtonGroup>
        {mode === 'game' && canSelect && (
          <Button size="xs" variant="outline" aria-pressed={selectEnabled} isActive={selectEnabled}
            onClick={() => setSelectEnabled(!selectEnabled)}>Select</Button>
        )}
        {building && mode === 'orbit' && (
          <Button size="xs" variant="outline" onClick={() => setShowRoof(!showRoof)}>
            {building.floors.length > 1
              ? showRoof
                ? 'Cutaway'
                : 'Show whole building'
              : showRoof
                ? 'Hide roof'
                : 'Show roof'}
          </Button>
        )}
        {seasons.length > 0 && (
          <CompactSelect aria-label="Season" w="auto" value={season ?? ''}
            onChange={(event) => setSeason((event.target.value || undefined) as Season | undefined)}>
            <option value="">Own textures</option>
            {seasons.map((entry) => <option key={entry} value={entry}>{SEASON_NAMES[entry]}</option>)}
          </CompactSelect>
        )}
        <Box flex={1} />
        {building && exterior && (
          <Text fontSize="xs" color="editorMutedText">
            {mode === 'interior' || (mode === 'orbit' && !showRoof)
              ? `Interior · ${planSize(building).width} × ${planSize(building).depth} tiles`
              : `Exterior · ${exterior.width} × ${exterior.depth} tiles`}
          </Text>
        )}
      </Flex>
      {problems.length > 0 ? (
        <Text>{problems.join(' ')}</Text>
      ) : mode === 'orbit' ? (
        <Box ref={orbitHost} flex={1} minH={0} />
      ) : mode === 'interior' ? (
        <Box
          flex={1}
          minH={0}
          overflow="hidden"
          position="relative"
          // The game clears round an interior to black.
          bg="black"
          cursor="grab"
          _active={{ cursor: 'grabbing' }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            panStart.current = { x: event.clientX, y: event.clientY, from: pan };
          }}
          onPointerMove={(event) => {
            const start = panStart.current;
            if (start) setPan({ x: start.from.x + event.clientX - start.x, y: start.from.y + event.clientY - start.y });
          }}
          onLostPointerCapture={() => {
            panStart.current = undefined;
          }}
        >
          <Box
            as="canvas"
            ref={interiorCanvas}
            aria-label="Interior preview"
            position="absolute"
            left="50%"
            top="50%"
            transform={`translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))`}
            style={{ imageRendering: 'pixelated' }}
          />
        </Box>
      ) : (
        <Box ref={gameScroll} flex={1} minH={0} overflow={fitGameCamera ? 'hidden' : 'auto'}
          display="grid" placeItems="center">
          <Box display={canSelect ? 'inline-block' : 'contents'} position="relative">
            <Box
              as="canvas"
              ref={canvas}
              aria-label="Game camera preview"
              display={canSelect ? 'block' : undefined}
              maxW={fitGameCamera ? 'full' : undefined}
              maxH={fitGameCamera ? 'full' : undefined}
              objectFit={fitGameCamera ? 'contain' : undefined}
              style={{ imageRendering: 'pixelated' }}
            />
            {pickExterior && exteriorEditing && selectionFrame && (
              <ExteriorSelectionOverlay editing={exteriorEditing} view={selectionFrame.view} pixels={selectionFrame.picking}
                modelDepth={selectionFrame.modelDepth} ready={selectionFrame.source === pieces} />
            )}
          </Box>
        </Box>
      )}
      {error && (
        <Text role="alert" color="editorDangerText">
          {error}
        </Text>
      )}
    </Flex>
  );
}
