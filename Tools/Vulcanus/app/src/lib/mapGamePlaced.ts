import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Building } from '../types/building';
import type { EntityInstance, EntityType, Map as GameMap, MapTrigger, Season, Tileset } from '../types/schema';
import type { ObjectDefinition } from '../types/object';
import { seasonalTileset } from './seasons';
import { surfaceHeight } from './mapGameMesh';
import {
  expandObjectInstanceSpriteTiles,
  getObjectInstanceBounds,
  indexObjects,
  type ObjectIndex,
  type PlacedObject,
} from './mapObjects';
import { stampTiles, type StampSource } from './mapStamps';
import { resolveEntities } from './mapUtils';
import { footprintCells } from './buildings/mapPlacement';
import { fileSystem } from './fileSystem';
import { resourceIdToFileStem } from './resourceIds';

/** What the placed things are drawn from, besides the map. */
export interface PlacedSources {
  tileSize: number;
  tilesets: ReadonlyMap<string, Tileset>;
  objects: readonly ObjectDefinition[];
  entityTypes: readonly EntityType[];
  sprites: ReadonlyMap<string, HTMLImageElement>;
  season: Season | null;
  variationId: string | null;
}

/** A building's baked exterior: its mesh in the building's own space and its colour image. */
export interface BakedExterior {
  geometry: THREE.BufferGeometry;
  texture: THREE.Texture;
  /** The mesh origin in footprint tiles from the footprint's north-west corner: the blocks' south-west corner. */
  origin: { x: number; y: number };
}

const DECAL_LIFT = 0.01;
const MARKER_LIFT = 0.03;
const ANCHOR_COLOR = 0x4fd1c5;
const TRIGGER_COLOR = 0xf6ad55;
export const UNBAKED_COLOR = 0x8a6a4a;

/** A point on the drawn surface, `lift` tiles over it, from a map point in tiles from the south-west. */
export function onSurface(map: GameMap, x: number, north: number, lift: number) {
  return new THREE.Vector3(x, surfaceHeight(map, x, north) + lift, -north);
}

/**
 * The map's stamps, objects, entities, anchors, triggers and the footprints of buildings without a bake, as the game
 * view draws them: stamps lie on the ground, objects and entities stand up from the tile under their bottom edge, and
 * anchors and triggers are outlines on the ground. Hidden layers are left out.
 */
export function buildPlacedThings(map: GameMap, sources: PlacedSources, unbaked: readonly Building[]) {
  const group = new THREE.Group();
  const { tileSize } = sources;
  const visible = (kind: string) => map.layers.some((layer) => layer.kind === kind && layer.visible !== false);
  const objectIndex = indexObjects(sources.objects);

  for (const layer of map.layers) {
    if (layer.visible === false) continue;
    for (const stamp of layer.kind === 'stamp' ? layer.stamps ?? [] : []) {
      const mesh = stampMesh(map, sources, stamp, stamp);
      if (mesh) group.add(mesh);
    }
    for (const placed of layer.kind === 'object' ? layer.objectInstances ?? [] : []) {
      const mesh = objectMesh(map, sources, objectIndex, placed);
      if (mesh) group.add(mesh);
    }
  }

  if (visible('entity')) {
    for (const entity of resolveEntities(map, sources.variationId)) group.add(entityMesh(map, sources, entity));
  }

  if (visible('navigation')) {
    const anchorMaterial = new THREE.LineBasicMaterial({ color: ANCHOR_COLOR });
    for (const anchor of map.spatialPrimitives?.anchors ?? [])
      group.add(new THREE.LineLoop(anchorDiamond(map, anchor.position, tileSize, 0.3), anchorMaterial));
    const triggerMaterial = new THREE.LineBasicMaterial({ color: TRIGGER_COLOR });
    for (const trigger of map.spatialPrimitives?.triggers ?? [])
      group.add(new THREE.LineLoop(groundLine(map, triggerCorners(trigger), tileSize, true), triggerMaterial));
  }

  const footprintMaterial = new THREE.MeshBasicMaterial({ color: UNBAKED_COLOR, transparent: true, opacity: 0.6 });
  for (const layer of map.layers) {
    if (layer.visible === false || layer.kind !== 'building') continue;
    for (const instance of layer.buildings ?? []) {
      const building = unbaked.find(({ id }) => id === instance.buildingId);
      if (building) group.add(footprintMesh(map, building, instance, footprintMaterial));
    }
  }
  return group;
}

/** A tile's image in the map's variation and the shown season. */
function tileImage(map: GameMap, sources: PlacedSources, tilesetId: string, tileIndex: number) {
  const { tileSize } = sources;
  const tileset = sources.tilesets.get(tilesetId);
  if (!tileset) return null;
  const variation = map.variations?.find(({ id }) => id === sources.variationId);
  const suffixed = variation?.tilesetSuffix ? sources.tilesets.get(`${tilesetId}${variation.tilesetSuffix}`) : undefined;
  const shown = seasonalTileset(sources.tilesets, suffixed ?? tileset, tileIndex, sources.season, sources.sprites, tileSize);
  const image = sources.sprites.get(shown.spriteSheet);
  if (!image) return null;
  return { image, sx: (tileIndex % shown.columns) * tileSize, sy: Math.floor(tileIndex / shown.columns) * tileSize };
}

/** The stamp's tiles lying on the ground with their north-west tile at `at`; null while its tileset is missing. */
export function stampMesh(map: GameMap, sources: PlacedSources, stamp: StampSource, at: { x: number; y: number }) {
  const { tileSize } = sources;
  const tileset = sources.tilesets.get(stamp.tilesetId);
  if (!tileset) return null;
  const canvas = spriteCanvas(stamp.width * tileSize, stamp.height * tileSize);
  for (const { tileIndex, dx, dy } of stampTiles(stamp, tileset.columns)) {
    const tile = tileImage(map, sources, stamp.tilesetId, tileIndex);
    if (tile) drawTile(canvas, tile, dx * tileSize, dy * tileSize, tileSize);
  }
  return lyingSprite(map, canvas, at.x, at.y, stamp.width, stamp.height);
}

/** The placed object standing up from its bottom edge; null for an unknown object. */
export function objectMesh(map: GameMap, sources: PlacedSources, objectIndex: ObjectIndex, placed: PlacedObject) {
  const { tileSize } = sources;
  const bounds = getObjectInstanceBounds(objectIndex, placed, tileSize);
  if (!bounds) return null;
  const canvas = spriteCanvas(bounds.width, bounds.height);
  for (const tile of expandObjectInstanceSpriteTiles(objectIndex, placed, tileSize)) {
    const image = tileImage(map, sources, tile.tilesetId, tile.tileIndex);
    if (image) drawTile(canvas, image, tile.x - bounds.x, tile.y - bounds.y, tileSize);
  }
  return standingSprite(map, new THREE.CanvasTexture(canvas), bounds, tileSize);
}

/** The entity standing up from its bottom edge: its type's sprite, or as in the flat view its placeholder colour. */
function entityMesh(map: GameMap, sources: PlacedSources, entity: EntityInstance) {
  const { tileSize } = sources;
  const type = sources.entityTypes.find(({ id }) => id === entity.typeId);
  const [width, height] = type?.defaultSize ?? [tileSize, tileSize];
  const image = type?.sprite?.path ? sources.sprites.get(type.sprite.path) : undefined;
  const canvas = spriteCanvas(width, height);
  const context = canvas.getContext('2d')!;
  if (image) context.drawImage(image, 0, 0, width, height);
  else {
    context.fillStyle = type?.placeholderColor || '#ffff00';
    context.globalAlpha = 0.6;
    context.fillRect(0, 0, width, height);
  }
  return standingSprite(map, new THREE.CanvasTexture(canvas), entityBounds(sources, entity), tileSize);
}

/** The entity's rectangle in map pixels, as the flat view draws and hit-tests it. */
export function entityBounds(sources: Pick<PlacedSources, 'entityTypes' | 'tileSize'>, entity: EntityInstance) {
  const type = sources.entityTypes.find(({ id }) => id === entity.typeId);
  const [width, height] = type?.defaultSize ?? [sources.tileSize, sources.tileSize];
  return { x: entity.position[0], y: entity.position[1], width, height };
}

/** The building's footprint lying on the ground at the instance. */
export function footprintMesh(map: GameMap, building: Building, at: { x: number; y: number }, material: THREE.Material) {
  const cells = footprintCells(building).map((cell) => groundQuad(map, at.x + cell.x, at.y + cell.y, 1, 1));
  return new THREE.Mesh(mergeQuads(cells), material);
}

/** A diamond on the ground round a map pixel, `reach` tiles from its centre to each point. */
export function anchorDiamond(map: GameMap, position: [number, number], tileSize: number, reach: number) {
  const x = position[0] / tileSize;
  const north = map.height - position[1] / tileSize;
  const points = [[0, reach], [reach, 0], [0, -reach], [-reach, 0]]
    .map(([dx, dn]) => onSurface(map, x + dx, north + dn, MARKER_LIFT));
  return new THREE.BufferGeometry().setFromPoints(points);
}

/** The trigger's corners in map pixels: its polygon, or its rectangle's corners. */
export function triggerCorners(trigger: MapTrigger): [number, number][] {
  if (trigger.points) return trigger.points;
  const [left, top] = trigger.position;
  const [width, height] = trigger.size ?? [0, 0];
  return [[left, top], [left + width, top], [left + width, top + height], [left, top + height]];
}

/** A line on the ground through corners in map pixels, a point every quarter tile so it follows the terraces. */
export function groundLine(map: GameMap, corners: [number, number][], tileSize: number, closed: boolean) {
  const edges = closed ? corners.length : corners.length - 1;
  const points: THREE.Vector3[] = [];
  const at = ([x, y]: [number, number]) => onSurface(map, x / tileSize, map.height - y / tileSize, MARKER_LIFT);
  for (let index = 0; index < edges; index++) {
    const [x0, y0] = corners[index];
    const [x1, y1] = corners[(index + 1) % corners.length];
    const steps = Math.max(1, Math.ceil((4 * Math.hypot(x1 - x0, y1 - y0)) / tileSize));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      points.push(at([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]));
    }
  }
  if (!closed && corners.length) points.push(at(corners[corners.length - 1]));
  return new THREE.BufferGeometry().setFromPoints(points);
}

/** The building's baked exterior, or null when it has no bake. */
export async function loadBakedExterior(building: Building, idPrefix: string | undefined): Promise<BakedExterior | null> {
  const folder = `buildings/baked/${resourceIdToFileStem(building.id, idPrefix)}`;
  let manifest: Blob;
  try {
    manifest = await fileSystem.loadAsset(`${folder}/exterior.vbake`);
  } catch {
    return null; // Not baked yet.
  }
  const { meshOrigin } = JSON.parse(await manifest.text()) as { meshOrigin: { x: number; y: number } };
  const [glb, image] = await Promise.all([
    fileSystem.loadAsset(`${folder}/exterior.glb`).then((blob) => blob.arrayBuffer()),
    fileSystem.loadAsset(`${folder}/exterior.png`).then((blob) => createImageBitmap(blob)),
  ]);
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  let geometry: THREE.BufferGeometry | null = null;
  gltf.scene.traverse((part) => {
    if (part instanceof THREE.Mesh) geometry = part.geometry as THREE.BufferGeometry;
  });
  if (!geometry) throw new Error(`The exterior bake of ${building.name} holds no mesh.`);
  // The bake's texture coordinates count down from the image's top row, as the bitmap is uploaded.
  const texture = new THREE.Texture(image);
  texture.flipY = false;
  pixelArt(texture);
  return { geometry, texture, origin: meshOrigin };
}

/** The baked exterior placed on the map at the instance, standing on the level of its entrance tile. */
export function placeBakedExterior(map: GameMap, baked: BakedExterior, building: Building, at: { x: number; y: number }) {
  const material = new THREE.MeshBasicMaterial({ map: baked.texture, alphaTest: 0.5, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(baked.geometry, material);
  const entrance = building.massing?.entrance ?? { x: 0, y: 0 };
  const door = { x: at.x + entrance.x + 0.5, north: map.height - (at.y + entrance.y) - 0.5 };
  // The bake's surfaces include its outline, which reaches past the footprint: a pick on it is the entrance tile.
  mesh.userData.pickAt = door;
  mesh.position.set(at.x + baked.origin.x, surfaceHeight(map, door.x, door.north), at.y + baked.origin.y - map.height);
  return mesh;
}

/** Frees the placed things' geometries, materials and textures; baked exterior meshes are kept for reuse. */
export function disposePlaced(group: THREE.Group, kept: ReadonlySet<THREE.BufferGeometry>) {
  const materials = new Set<THREE.Material>();
  group.traverse((part) => {
    if (!(part instanceof THREE.Mesh || part instanceof THREE.Line)) return;
    if (!kept.has(part.geometry)) part.geometry.dispose();
    for (const material of [part.material].flat()) materials.add(material);
  });
  for (const material of materials) {
    const map = (material as THREE.MeshBasicMaterial).map;
    if (map && map instanceof THREE.CanvasTexture) map.dispose();
    material.dispose();
  }
}

function spriteCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function drawTile(
  canvas: HTMLCanvasElement,
  { image, sx, sy }: { image: HTMLImageElement; sx: number; sy: number },
  x: number,
  y: number,
  tileSize: number,
) {
  canvas.getContext('2d')!.drawImage(image, sx, sy, tileSize, tileSize, x, y, tileSize, tileSize);
}

function pixelArt(texture: THREE.Texture) {
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
}

/** A sprite standing up from its bottom edge, on the height of the ground just north of that edge. */
function standingSprite(
  map: GameMap,
  texture: THREE.Texture,
  bounds: { x: number; y: number; width: number; height: number },
  tileSize: number,
) {
  pixelArt(texture);
  const left = bounds.x / tileSize;
  const width = bounds.width / tileSize;
  const height = bounds.height / tileSize;
  const north = map.height - (bounds.y + bounds.height) / tileSize;
  const base = surfaceHeight(map, left + width / 2, north + 1e-3);
  const geometry = new THREE.PlaneGeometry(width, height);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 }));
  mesh.position.set(left + width / 2, base + height / 2, -north);
  // Its picked points map back to the flat view's position on the sprite.
  mesh.userData.base = base;
  return mesh;
}

/** A sprite lying on the ground over whole tiles, each tile on its own top. */
function lyingSprite(map: GameMap, canvas: HTMLCanvasElement, x: number, y: number, width: number, height: number) {
  const texture = new THREE.CanvasTexture(canvas);
  pixelArt(texture);
  const parts: THREE.BufferGeometry[] = [];
  for (let dy = 0; dy < height; dy++)
    for (let dx = 0; dx < width; dx++) {
      const quad = groundQuad(map, x + dx, y + dy, 1, 1);
      const uv = quad.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, (dx + uv.getX(i)) / width, 1 - (dy + 1 - uv.getY(i)) / height);
      parts.push(quad);
    }
  const geometry = mergeQuads(parts);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 }));
}

/** A flat quad over map tiles (column, row from the north), on the top of its north-west tile. */
function groundQuad(map: GameMap, column: number, row: number, width: number, height: number) {
  const north = map.height - row - height;
  const top = surfaceHeight(map, column + 0.5, north + height - 0.5) + DECAL_LIFT;
  const geometry = new THREE.PlaneGeometry(width, height);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(column + width / 2, top, -(north + height / 2));
  return geometry;
}

function mergeQuads(parts: THREE.BufferGeometry[]) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const offset = positions.length / 3;
    positions.push(...(part.getAttribute('position').array as Float32Array));
    uvs.push(...(part.getAttribute('uv').array as Float32Array));
    indices.push(...Array.from(part.getIndex()!.array, (index) => index + offset));
    part.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(indices);
  return merged;
}
