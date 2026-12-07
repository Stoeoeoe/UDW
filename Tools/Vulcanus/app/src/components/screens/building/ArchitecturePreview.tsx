import { Box, Button, ButtonGroup, Flex, Text } from '@chakra-ui/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Building } from '../../../types/building';
import { fileSystem } from '../../../lib/fileSystem';
import {
  architecturePlanProblems,
  assembleArchitectureShell,
  type ArchitectureKit,
  type ShellPiece,
} from '../../../lib/buildings/architectureKit';
import { configurePixelArtTexture } from '../map/mapThreeUtils';
import { stairPlanIssues } from '../../../lib/buildings/stairs';
import { compactWing, exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import { buildingColorFilter, inkBuildingSilhouette } from '../../../lib/buildings/buildingArt';
import { appearanceProblems, type KitAppearance } from '../../../lib/buildings/kitAppearance';

const loader = new GLTFLoader();
const unitPiece = (id: string): ShellPiece => ({ id, position: [0, 0, 0] });

async function textureFor(
  kit: ArchitectureKit,
  asset: ArchitectureKit['materials'][number] | ArchitectureKit['sprites'][number],
) {
  const bitmap = await createImageBitmap(await fileSystem.loadAsset(kit.root + asset.file), {
    imageOrientation: 'flipY',
  });
  if (bitmap.width !== asset.pixels[0] || bitmap.height !== asset.pixels[1]) {
    bitmap.close();
    throw new Error(
      `Image ${asset.id} must be ${asset.pixels.join(' × ')} pixels as declared in the kit.`,
    );
  }
  const texture = new THREE.Texture(bitmap);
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
  exteriorScaleX: number,
) {
  // Compensate for the exterior width so the sprite still covers one art pixel per texel.
  const across = density * exteriorScaleX;
  return new THREE.PlaneGeometry(width / across, height / density).translate(
    (width / 2 - x) / across,
    (y + 1 - height / 2) / density,
    0,
  );
}

function gableGeometry(
  [width, rise]: [number, number], pixelsPerTile: number, shadows: KitAppearance['shadows'], shed = false,
) {
  const half = width / 2;
  // Clip the rake shadow to the gable face, and fade it vertically away from both boards.
  const shadowDrop = Math.min(shadows.gablePixels / pixelsPerTile, rise);
  const innerHalf = half * (1 - shadowDrop / rise);
  const shade = new THREE.Color(shadowDrop ? shadows.gableColor : '#ffffff');
  const points = [
    [-half, 0],
    [half, 0],
    [0, rise],
    [-innerHalf, 0],
    [innerHalf, 0],
    [0, rise - shadowDrop],
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(points.flatMap(([x, y]) => [shed ? x - half * y / rise : x, y, 0]), 3),
  );
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute(points.flatMap(([x, y]) => [(x + half) / 2, y / 2]), 2),
  );
  geometry.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(
      points.flatMap((_, i) => (i < 3 ? [shade.r, shade.g, shade.b] : [1, 1, 1])),
      3,
    ),
  );
  geometry.setIndex([0, 3, 5, 0, 5, 2, 2, 5, 1, 5, 4, 1, 3, 4, 5]);
  geometry.computeVertexNormals();
  return geometry;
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

/** Give the two roof planes distinct tones that survive native-resolution rendering. */
function colorRoof(geometry: THREE.BufferGeometry, roof: KitAppearance['roof']) {
  const normals = geometry.getAttribute('normal');
  const colors = new THREE.BufferAttribute(new Float32Array(3 * normals.count), 3);
  const [underside, shade, light] = [roof.underside, roof.shadeFace, roof.lightFace].map(
    (color) => new THREE.Color(color),
  );
  for (let i = 0; i < normals.count; i++) {
    const color = normals.getY(i) <= 0.1 ? underside : normals.getX(i) > 0 ? shade : light;
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  geometry.setAttribute('color', colors);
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

function shadeRidge(
  material: THREE.MeshLambertMaterial,
  width: number,
  shadows: KitAppearance['shadows'],
) {
  const tint = new THREE.Color(shadows.ridgeColor);
  // A baked-in contact shadow on the slate stays seated against the cap in both camera views.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.ridgeShadowWidth = { value: width };
    shader.uniforms.ridgeShadowTint = { value: tint };
    shader.uniforms.ridgeShadowOpacity = { value: shadows.ridgeOpacity };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRidge;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRidge = vec2(position.x, normal.y);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vRidge;
        uniform float ridgeShadowWidth;
        uniform vec3 ridgeShadowTint;
        uniform float ridgeShadowOpacity;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float contact = 1.0 - smoothstep(0.0, ridgeShadowWidth, abs(vRidge.x));
        diffuseColor.rgb *= mix(vec3(1.0), ridgeShadowTint,
          contact * ridgeShadowOpacity * step(0.1, vRidge.y));`);
  };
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

async function loadArchitectureScene(
  kit: ArchitectureKit,
  pieces: ShellPiece[],
  building: Building | undefined,
  isCurrent: () => boolean,
) {
  const scene = new THREE.Scene();
  const { appearance } = kit;
  const model = new THREE.Group();
  scene.add(model);
  const exteriorScale = new THREE.Vector3(1, 1, 1);
  const exteriorOffset = new THREE.Vector3();
  if (building) {
    const { width, depth } = exteriorFootprint(building);
    exteriorScale.set(width / building.width, 1, depth / building.depth);
    exteriorOffset.set((building.width - width) / 2, 0, (depth - building.depth) / 2);
  }
  const wing = building && compactWing(building);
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
  const texture = async (asset: Parameters<typeof textureFor>[1]) => {
    const key = 'repeatTiles' in asset ? `material:${asset.id}` : `sprite:${asset.id}`;
    if (!textures.has(key)) textures.set(key, await textureFor(kit, asset));
    return textures.get(key)!;
  };
  try {
    const hasRidge = pieces.some((piece) => piece.ridge);
    for (const piece of pieces) {
      const across = Math.abs(piece.turn ?? 0) === 1 ? exteriorScale.z : exteriorScale.x;
      if (piece.wallTint) {
        const { width, height, alpha } = piece.wallTint;
        const pixels = new Uint8Array(4 * alpha.length);
        alpha.forEach((value, index) => { pixels[4 * index + 1] = value; });
        const mask = new THREE.DataTexture(pixels, width, height);
        mask.needsUpdate = true;
        masks.push(mask);
        const weathering = appearance.adornments.weathering;
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(width / (kit.pixelsPerTile * across), height / kit.pixelsPerTile),
          new THREE.MeshBasicMaterial({
            color: weathering.color, opacity: weathering.strength, alphaMap: mask,
            transparent: true, depthWrite: false,
          }),
        );
        mesh.position.fromArray(piece.position);
        mesh.rotation.y = (piece.turn ?? 0) * Math.PI / 2;
        mesh.renderOrder = -1;
        mesh.userData.exteriorOnly = true;
        model.add(mesh);
        continue;
      }
      if (piece.contactShadow) {
        const mesh = contactShadowMesh(piece.contactShadow, appearance.shadows);
        mesh.position.fromArray(piece.position);
        if (piece.roll) mesh.rotation.z = piece.roll;
        if (piece.flat) mesh.rotation.x = -Math.PI / 2;
        if (piece.roof) mesh.userData.roof = true;
        mesh.userData.exteriorOnly = true;
        model.add(mesh);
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
        const geometry = wallSpriteGeometry(sprite, kit.pixelsPerTile, exteriorScale.x);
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
        mesh.userData.exteriorOnly = true;
        mesh.userData.repeatTiles = materialAsset.repeatTiles;
        model.add(mesh);
        continue;
      }
      if (piece.sprite) {
        const sprite = kit.sprites.find(({ id }) => id === piece.id)!;
        const map = await texture(sprite);
        if (!isCurrent()) {
          dispose();
          return;
        }
        const mesh = new THREE.Mesh(
          wallSpriteGeometry(sprite, kit.pixelsPerTile, across),
          new THREE.MeshBasicMaterial({ map, alphaTest: 0.5, color: piece.tint ?? 0xffffff }),
        );
        mesh.position.fromArray(piece.position);
        if (piece.turn) mesh.rotation.y = piece.turn * Math.PI / 2;
        mesh.userData.exteriorOnly = true;
        model.add(mesh);
        continue;
      }
      const entry = kit.geometry.find(({ id }) => id === piece.id);
      if (!entry) throw new Error(`The kit has no piece ${piece.id}.`);
      const materialId = piece.material ?? entry.material;
      const materialAsset = kit.materials.find(({ id }) => id === materialId);
      if (!materialAsset) throw new Error(`The kit has no material ${materialId}.`);
      const map = await texture(materialAsset);
      const roofShading = piece.roof === true && piece.id === 'gable_roof' && !piece.ridge;
      const edgeId = roofShading ? appearance.pieces.roofEdgeMaterial : piece.edgeMaterial;
      const edgeAsset = edgeId ? kit.materials.find(({ id }) => id === edgeId) : undefined;
      if (edgeId && !edgeAsset) throw new Error(`The kit has no edge material ${edgeId}.`);
      const edgeMap = edgeAsset && await texture(edgeAsset);
      if (!piece.gable && !meshes.has(piece.id)) {
        const data = await (await fileSystem.loadAsset(kit.root + entry.file)).arrayBuffer();
        const gltf = await loader.parseAsync(data, '');
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          meshes.set(piece.id, object.geometry);
          const material = object.material as THREE.MeshStandardMaterial;
          material.map?.dispose();
          material.dispose();
        });
        if (!meshes.has(piece.id)) throw new Error(`Piece ${piece.id} has no mesh.`);
      }
      if (!isCurrent()) {
        dispose();
        return;
      }
      const sourceGeometry = meshes.get(piece.id);
      const geometry = piece.gable
        ? gableGeometry(piece.gable, kit.pixelsPerTile, appearance.shadows, piece.shedWall)
        : edgeAsset && sourceGeometry!.index ? sourceGeometry!.toNonIndexed() : sourceGeometry!.clone();
      if (edgeAsset)
        splitEdgeFaces(geometry, roofShading ? (normal) => Math.abs(normal.z) > 0.99 : (normal) => Math.abs(normal.y) < 0.5);
      if (roofShading) colorRoof(geometry, appearance.roof);
      const material = new THREE.MeshLambertMaterial({
        map,
        side: THREE.DoubleSide,
        vertexColors: roofShading || Boolean(piece.gable),
      });
      if (roofShading && hasRidge && appearance.shadows.ridgePixels && appearance.shadows.ridgeOpacity) {
        const compactAcross = piece.turn ? exteriorScale.z : exteriorScale.x;
        const nativeWidth = appearance.shadows.ridgePixels / kit.pixelsPerTile;
        shadeRidge(material, nativeWidth / (piece.scale![0] * compactAcross), appearance.shadows);
      }
      const edge = edgeMap && new THREE.MeshLambertMaterial({
        map: edgeMap,
        side: THREE.DoubleSide,
        vertexColors: roofShading,
      });
      const mesh = new THREE.Mesh(geometry, edge ? [material, edge] : material);
      mesh.position.fromArray(piece.position);
      if (piece.roof) mesh.userData.roof = true;
      if (piece.exteriorOnly) mesh.userData.exteriorOnly = true;
      mesh.userData.floor = piece.floor;
      mesh.userData.repeatTiles = materialAsset.repeatTiles;
      mesh.userData.frontGableRoof = roofShading && !piece.turn;
      mesh.userData.sharedRoofUvs = roofShading || piece.ridge || piece.wing && piece.id === 'shed_roof';
      if (piece.turn) mesh.rotation.y = (piece.turn * Math.PI) / 2;
      if (piece.roll) mesh.rotation.z = piece.roll;
      if (piece.scale) {
        mesh.scale.fromArray(piece.scale);
        scaleUvs(geometry, piece.scale);
      }
      if (edgeAsset) mesh.userData.edgeRepeat = edgeAsset.repeatTiles;
      if (edgeAsset && roofShading) {
        const across = piece.turn ? exteriorScale.z : exteriorScale.x;
        const [roofSpan, roofHeight] = entry.sizeTiles;
        mesh.userData.roofEdgeSlope =
          (2 * roofHeight * appearance.roof.ridgeRiseRatio * mesh.scale.y) /
          (roofSpan * mesh.scale.x * across);
      }
      if (wing && piece.wing) {
        const full = building!.wing!;
        const scaleX = wing.width / (full.projection * exteriorScale.x);
        const scaleZ = wing.depth / (full.span * exteriorScale.z);
        const originX = building!.width;
        const originZ = full.offset - building!.depth;
        const compactZ = wing.y / exteriorScale.z - building!.depth;
        const position = mesh.position.clone();
        position.x = originX + (position.x - originX) * scaleX;
        position.z = compactZ + (position.z - originZ) * scaleZ;
        const scale = mesh.scale.clone();
        const sideways = piece.turn === 1;
        scale.x *= sideways ? scaleZ : scaleX;
        scale.z *= sideways ? scaleX : scaleZ;
        mesh.userData.wingTransform = {
          interiorPosition: mesh.position.clone(), interiorScale: mesh.scale.clone(), position, scale,
        };
      }
      model.add(mesh);
    }

    if (building) {
      // Bake the compact game's shingle layout once. Rotating the roof preserves its courses.
      model.scale.copy(exteriorScale);
      model.position.copy(exteriorOffset);
      model.children.forEach((part) => fitWing(part, true));
      model.updateWorldMatrix(true, true);
      for (const part of model.children) {
        const mesh = part as THREE.Mesh;
        if (mesh.userData.sharedRoofUvs)
          mesh.geometry.setAttribute('uv', projectedExteriorUvs(mesh, exteriorScale.x));
      }
      model.scale.setScalar(1);
      model.position.set(0, 0, 0);
      model.children.forEach((part) => fitWing(part, false));
    }
    const lights = new THREE.Group();
    lights.add(new THREE.AmbientLight(appearance.orbitAmbient.color, appearance.orbitAmbient.intensity));
    const sun = new THREE.DirectionalLight(appearance.orbitSun.color, appearance.orbitSun.intensity);
    sun.position.set(appearance.orbitSun.x, appearance.orbitSun.y, appearance.orbitSun.z);
    lights.add(sun);
    scene.add(lights);
    return { scene, model, lights, exteriorScale, exteriorOffset, house: Boolean(building), appearance, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

type PreviewScene = NonNullable<Awaited<ReturnType<typeof loadArchitectureScene>>>;
function lightGameHouse(
  { scene, model, lights, appearance }: PreviewScene, bounds: THREE.Box3, direction: THREE.Vector3,
) {
  const { center, radius } = bounds.getBoundingSphere(new THREE.Sphere());
  const sun = new THREE.DirectionalLight(appearance.sun.color, appearance.sun.intensity);
  sun.position
    .copy(center)
    .addScaledVector(direction, (3 * radius) / direction.length());
  sun.target.position.copy(center);
  sun.castShadow = true;
  const shadowCamera = sun.shadow.camera;
  shadowCamera.left = shadowCamera.bottom = -radius;
  shadowCamera.right = shadowCamera.top = radius;
  shadowCamera.near = radius;
  shadowCamera.far = radius * 5;
  shadowCamera.updateProjectionMatrix();
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.00015;
  sun.shadow.normalBias = 0.02;
  const ambient = new THREE.AmbientLight(appearance.ambient.color, appearance.ambient.intensity);
  // Bounce from the path keeps the player-facing doorway readable in backlight.
  const bounce = new THREE.DirectionalLight(appearance.bounce.color, appearance.bounce.intensity);
  bounce.position.set(appearance.bounce.x, appearance.bounce.y, appearance.bounce.z);
  const { groundColor, groundOpacity } = appearance.shadows;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(
      2 * radius * (1 + Math.abs(direction.x / direction.y)),
      2 * radius * (1 + Math.abs(direction.z / direction.y)),
    ),
    new THREE.ShadowMaterial({ color: groundColor, opacity: groundOpacity }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(center.x, bounds.min.y - 0.002, center.z);
  ground.receiveShadow = true;
  lights.visible = false;
  for (const part of model.children) {
    part.castShadow = part.receiveShadow = Boolean(part.userData.repeatTiles);
  }
  scene.add(ambient, sun, sun.target, bounce, ground);
  return () => {
    scene.remove(ambient, sun, sun.target, bounce, ground);
    lights.visible = true;
    ground.geometry.dispose();
    ground.material.dispose();
    sun.shadow.dispose();
  };
}

function projectedExteriorUvs(mesh: THREE.Mesh, exteriorScaleX: number) {
  const vertex = new THREE.Vector3();
  const positions = mesh.geometry.getAttribute('position');
  const normals = mesh.geometry.getAttribute('normal');
  const [repeatX, repeatY]: [number, number] = mesh.userData.repeatTiles;
  const edgeFaces: Uint8Array | undefined = mesh.geometry.userData.edgeFaces;
  const edgeRepeat: [number, number] | undefined = mesh.userData.edgeRepeat;
  const roofEdgeSlope: number | undefined = mesh.userData.roofEdgeSlope;
  const rotated = mesh.rotation.y !== 0;
  const edgeCenter = rotated ? -mesh.matrixWorld.elements[14] : mesh.matrixWorld.elements[12];
  const rakeSlope = Math.tan(mesh.rotation.z) / exteriorScaleX;
  const projected = new THREE.BufferAttribute(new Float32Array(positions.count * 2), 2);
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
    const screenY = vertex.y - vertex.z;
    const edge = edgeRepeat && edgeFaces?.[i] ? edgeRepeat : undefined;
    if (edge && roofEdgeSlope !== undefined) {
      const across = rotated ? -vertex.z : vertex.x;
      const thickness = vertex.y + Math.abs(across - edgeCenter) * roofEdgeSlope;
      projected.setXY(i, thickness / edge[0], across / edge[1]);
    } else if (edge) {
      projected.setXY(i, vertex.x / edge[0], screenY / edge[1]);
    } else if (rakeSlope) {
      // Sample one texel column along the board. Across a few pixels at a shallow pitch, plank
      // seams and grain would step into stray lines parallel to the rake.
      projected.setXY(i, 0.4, vertex.x / repeatY);
    } else {
      // The front-gable courses follow the slope while keeping native texels down the roof.
      const v = mesh.userData.frontGableRoof && normals.getY(i) > 0.1 ? -vertex.z : screenY;
      projected.setXY(i, vertex.x / repeatX, v / repeatY);
    }
  }
  return projected;
}

function gameCameraUvs(model: THREE.Group) {
  model.updateWorldMatrix(true, true);
  const restore = model.children.flatMap((part) => {
    const mesh = part as THREE.Mesh;
    if (!mesh.userData.repeatTiles || mesh.userData.sharedRoofUvs) return [];
    const original = mesh.geometry.getAttribute('uv');
    mesh.geometry.setAttribute('uv', projectedExteriorUvs(mesh, model.scale.x));
    return [() => mesh.geometry.setAttribute('uv', original)];
  });
  return () => restore.forEach((reset) => reset());
}

function drawGameCamera(
  canvas: HTMLCanvasElement,
  preview: PreviewScene,
  pixelsPerTile: number,
) {
  const { scene, model, house, appearance } = preview;
  const direction = new THREE.Vector3(appearance.sun.x, appearance.sun.y, appearance.sun.z);
  const viewBounds = new THREE.Box2();
  const bounds = new THREE.Box3().setFromObject(scene);
  viewBounds.expandByPoint(new THREE.Vector2(bounds.min.x, bounds.min.y - bounds.max.z));
  viewBounds.expandByPoint(new THREE.Vector2(bounds.max.x, bounds.max.y - bounds.min.z));
  const houseHeight = bounds.max.y - bounds.min.y;
  if (house) {
    const cast = (-houseHeight * direction.z) / direction.y;
    viewBounds.min.y -= Math.max(0, cast);
    viewBounds.max.y += Math.max(0, -cast);
  }
  const size = viewBounds.getSize(new THREE.Vector2()).addScalar(2);
  if (house)
    size.x += (2 * houseHeight * Math.abs(direction.x)) / direction.y;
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

  const renderer = new THREE.WebGLRenderer({ alpha: true });
  const restoreLighting = house ? lightGameHouse(preview, bounds, direction) : undefined;
  try {
    renderer.shadowMap.enabled = house;
    renderer.shadowMap.type = THREE.BasicShadowMap;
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
    const context = canvas.getContext('2d')!;
    if (house) context.filter = buildingColorFilter(appearance.grade);
    context.drawImage(renderer.domElement, 0, 0);
    if (house) {
      const image = context.getImageData(0, 0, width, height);
      inkBuildingSilhouette(image, appearance.grade);
      context.putImageData(image, 0, 0);
    }
  } finally {
    restoreLighting?.();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

function mountOrbitView(host: HTMLDivElement, scene: THREE.Scene) {
  const sphere = new THREE.Box3().setFromObject(scene).getBoundingSphere(new THREE.Sphere());
  const camera = new THREE.PerspectiveCamera(40, 1, sphere.radius / 100, sphere.radius * 30);
  const direction = new THREE.Vector3(1, 0.75, 1).normalize();
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '3D orbit preview');
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';
  renderer.setPixelRatio(window.devicePixelRatio);
  host.appendChild(canvas);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(sphere.center);
  controls.minDistance = sphere.radius * 0.3;
  controls.maxDistance = sphere.radius * 15;
  controls.enablePan = false;
  const render = () => renderer.render(scene, camera);
  const resize = () => {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  };
  const aspect = Math.max(host.clientWidth, 1) / Math.max(host.clientHeight, 1);
  const distance =
    (sphere.radius * 1.08) /
    Math.sin(Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(aspect, 1)));
  camera.position.copy(sphere.center).addScaledVector(direction, distance);
  controls.update();
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  const dispose = () => {
    observer.disconnect();
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
  return { render, dispose };
}

function fitWing(part: THREE.Object3D, compact: boolean) {
  const wing = part.userData.wingTransform;
  if (!wing) return;
  part.position.copy(compact ? wing.position : wing.interiorPosition);
  part.scale.copy(compact ? wing.scale : wing.interiorScale);
}

function showBuilding({ model, exteriorScale, exteriorOffset }: PreviewScene, floor?: number) {
  if (floor === undefined) {
    model.scale.copy(exteriorScale);
    model.position.copy(exteriorOffset);
  } else {
    model.scale.setScalar(1);
    model.position.set(0, 0, 0);
  }
  for (const part of model.children) {
    fitWing(part, floor === undefined);
    part.visible =
      floor === undefined ||
      (!part.userData.roof && !part.userData.exteriorOnly && part.userData.floor <= floor);
  }
}

export function ArchitecturePreview({
  kit,
  building,
  floor = 0,
  pieceId,
}: {
  kit: ArchitectureKit;
  building?: Building;
  floor?: number;
  pieceId?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const orbitHost = useRef<HTMLDivElement>(null);
  const orbit = useRef<ReturnType<typeof mountOrbitView>>();
  const [mode, setMode] = useState<'game' | 'orbit'>('game');
  const [showRoof, setShowRoof] = useState(true);
  const [preview, setPreview] = useState<PreviewScene>();
  const [error, setError] = useState('');
  const problems = useMemo(
    () =>
      building
        ? [
            ...appearanceProblems(kit.appearance, kit),
            ...architecturePlanProblems(building, kit),
            ...stairPlanIssues(building, false).map(({ message }) => message),
          ]
        : [],
    [building, kit],
  );
  const pieces = useMemo(() => {
    if (problems.length) return [];
    if (building) return assembleArchitectureShell(building, kit);
    return pieceId ? [unitPiece(pieceId)] : [];
  }, [building, kit, pieceId, problems]);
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
    if (!preview) return;
    setError('');
    try {
      if (mode === 'orbit' && orbitHost.current) {
        // Frame the full interior so the camera can stay in place while toggling the cutaway.
        showBuilding(preview, 0);
        orbit.current = mountOrbitView(orbitHost.current, preview.scene);
        return () => {
          orbit.current?.dispose();
          orbit.current = undefined;
        };
      }
      if (mode === 'game' && canvas.current) {
        showBuilding(preview);
        drawGameCamera(canvas.current, preview, kit.pixelsPerTile);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [mode, preview, kit.pixelsPerTile]);
  useEffect(() => {
    if (!preview || mode !== 'orbit') return;
    showBuilding(preview, showRoof ? undefined : floor);
    orbit.current?.render();
  }, [mode, preview, showRoof, floor]);

  const exterior = building && exteriorFootprint(building);
  const wing = building && compactWing(building);

  return (
    <Flex p={3} h="full" minH={0} direction="column" gap={2}>
      <ButtonGroup size="xs" variant="outline" isAttached alignSelf="start">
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
      </ButtonGroup>
      {building && exterior && (
        <Text fontSize="xs" color="editorMutedText">
          {mode === 'orbit' && !showRoof
            ? `Interior · ${building.width} × ${building.depth} tiles${building.wing ? ` + ${building.wing.projection} × ${building.wing.span} wing` : ''}`
            : `Exterior · ${exterior.width} × ${exterior.depth} tiles${wing ? ` + ${wing.width} × ${wing.depth} wing` : ''}`}
        </Text>
      )}
      {building && mode === 'orbit' && (
        <Button
          size="xs"
          variant="outline"
          alignSelf="start"
          onClick={() => setShowRoof(!showRoof)}
        >
          {building.floors.length > 1
            ? showRoof
              ? 'Cutaway'
              : 'Show whole building'
            : showRoof
              ? 'Hide roof'
              : 'Show roof'}
        </Button>
      )}
      {problems.length > 0 ? (
        <Text>{problems.join(' ')}</Text>
      ) : mode === 'orbit' ? (
        <Box ref={orbitHost} flex={1} minH={0} />
      ) : (
        <Box flex={1} minH={0} overflow="auto">
          <Box
            as="canvas"
            ref={canvas}
            aria-label="Game camera preview"
            style={{ imageRendering: 'pixelated' }}
          />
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
