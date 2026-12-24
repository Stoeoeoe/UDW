/**
 * Map serialization helpers:
 *
 * Fix 2 — Sparse layer data:
 *   Dense layers with many nulls are stored as a sparse entry list on save,
 *   decoded back to 2D arrays on load. Dense layers (few nulls) use the existing
 *   2D array format. Threshold: encode as sparse when > 50% of cells are null.
 *
 * Fix 5 — Terrain palette compression:
 *   terrainData: (string|null)[][] → terrainPalette: string[] + terrainData: (number|null)[][]
 *   Old string-array format is migrated on load.
 */

import {
  BuildingInstance,
  EntityInstance,
  IndoorMap,
  Layer,
  Map as GameMap,
  MapObjectInstance,
  MapRelief,
  OutdoorMap,
  Path,
  RoadPath,
  RockPiece,
  RockPieceShape,
  StampInstance,
  WaterData,
} from '../types/schema';
import { createElevationLayer, validateMapRelief } from './mapElevation';
import { validateMapFloors } from './mapFloors';
import { decodeGroundWeights, encodeGroundWeights, type WireGroundWeights } from './groundWeights';
import {
  decodeRockHeights,
  decodeRockTypes,
  decodeTypeCells,
  decodeRockVegetation,
  encodeRockHeights,
  encodeRockTypes,
  encodeRockVegetation,
  type WireRockHeights,
  type WireRockTypes,
  type WireRockVegetation,
} from './rockHeights';
import { decodeCliffLedges, encodeCliffLedges } from './cliffTypes';
import { decodeLevelCells, encodeLevelCells, type WireLevelCells } from './reliefCells';

// ─── Sparse layer encoding ────────────────────────────────────────────────────

/**
 * Wire format for a sparse layer.
 * Cells not listed are implicitly null.
 */
export interface SparseLayerData {
  sparse: true;
  width: number;
  height: number;
  entries: { x: number; y: number; v: number }[];
}

type StoredLayerData = (number | null)[][] | SparseLayerData;

function isSparseLayerData(data: unknown): data is SparseLayerData {
  return typeof data === 'object' && data !== null && (data as SparseLayerData).sparse === true;
}

const SPARSE_THRESHOLD = 0.5; // encode as sparse when fraction of nulls exceeds this

function encodeLayerData(data: (number | null)[][]): StoredLayerData {
  if (data.length === 0) return data;
  const height = data.length;
  const width = data[0].length;
  const total = width * height;
  if (total === 0) return data;

  const entries: { x: number; y: number; v: number }[] = [];
  let nullCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = data[y][x];
      if (v === null) {
        nullCount++;
      } else {
        entries.push({ x, y, v });
      }
    }
  }

  if (nullCount / total > SPARSE_THRESHOLD) {
    return { sparse: true, width, height, entries };
  }

  return data;
}

function decodeLayerData(stored: StoredLayerData): (number | null)[][] {
  if (!isSparseLayerData(stored)) return stored;

  const { width, height, entries } = stored;
  const data: (number | null)[][] = Array.from({ length: height }, () =>
    new Array<number | null>(width).fill(null),
  );

  for (const { x, y, v } of entries) {
    if (y >= 0 && y < height && x >= 0 && x < width) {
      data[y][x] = v;
    }
  }

  return data;
}

// ─── Terrain palette compression ─────────────────────────────────────────────

type RawTerrainData = (string | number | null)[][];

function isStringTerrainData(data: RawTerrainData): boolean {
  for (const row of data) {
    for (const cell of row) {
      if (cell !== null) return typeof cell === 'string';
    }
  }
  return true; // all null — doesn't matter, treat as string format
}

function encodeTerrainData(data: (string | null)[][]): {
  palette: string[];
  encoded: (number | null)[][];
} {
  const paletteSet = new Set<string>();
  for (const row of data) {
    for (const cell of row) {
      if (cell !== null) paletteSet.add(cell);
    }
  }

  const palette = Array.from(paletteSet).sort();
  const indexMap = new Map(palette.map((id, i) => [id, i]));

  const encoded: (number | null)[][] = data.map((row) =>
    row.map((cell) => (cell === null ? null : (indexMap.get(cell) ?? null))),
  );

  return { palette, encoded };
}

function decodeTerrainData(data: (number | null)[][], palette: string[]): (string | null)[][] {
  return data.map((row) => row.map((cell) => (cell === null ? null : (palette[cell] ?? null))));
}

// ─── Wire format types ────────────────────────────────────────────────────────

type WireLayer = Omit<Layer, 'data' | 'terrainData' | 'groundWeights'> & {
  data?: StoredLayerData;
  terrainPalette?: string[];
  terrainData?: (number | null)[][] | (string | null)[][];
  groundWeights?: WireGroundWeights;
};

type WireRelief = Omit<MapRelief, 'levelCells' | 'cliffTypes' | 'cliffLedges' | 'rockHeights' | 'rockTypes' | 'rockVegetation'> & {
  levelCells: WireLevelCells;
  cliffTypes?: WireRockTypes;
  cliffLedges?: WireRockVegetation;
  rockHeights?: WireRockHeights;
  rockTypes?: WireRockTypes;
  rockVegetation?: WireRockVegetation;
};

export type WireIndoorMap = Omit<IndoorMap, 'layers'> & { layers: WireLayer[] };
export type WireOutdoorMap = Omit<OutdoorMap, 'ground' | 'relief'> & {
  ground?: WireGroundWeights;
  relief?: WireRelief;
};
export type WireMap = WireIndoorMap | WireOutdoorMap;

// ─── Road conversion ──────────────────────────────────────────────────────────

function pathToRoad(path: Path): RoadPath | null {
  const tags = path.tags ?? [];
  const surfaceTag = tags.find((tag) => tag.startsWith('surface:'));
  if (!tags.includes('island-road') || !surfaceTag) return null;
  const road: RoadPath = {
    id: path.id,
    name: path.name,
    points: path.points,
    width: path.width ?? 1,
    closed: path.closed,
    terrainId: surfaceTag.slice('surface:'.length),
  };
  if (tags.includes('fades-in')) road.fadesIn = true;
  if (tags.includes('fades-out')) road.fadesOut = true;
  if (tags.includes('look:patchy')) road.patchy = true;
  const extra = tags.filter(
    (tag) => tag !== 'island-road' && !tag.startsWith('surface:') && tag !== 'fades-in' && tag !== 'fades-out' && tag !== 'look:patchy',
  );
  if (extra.length > 0) road.tags = extra;
  return road;
}

function roadToPath(road: RoadPath): Path {
  const tags = ['island-road', `surface:${road.terrainId}`];
  if (road.fadesIn) tags.push('fades-in');
  if (road.fadesOut) tags.push('fades-out');
  if (road.patchy) tags.push('look:patchy');
  if (road.tags) tags.push(...road.tags);
  return {
    id: road.id,
    name: road.name,
    points: road.points,
    closed: road.closed,
    width: road.width,
    tags,
  };
}

const ROCK_PIECE_SHAPES = new Set<RockPieceShape>(['stack', 'spire', 'boulder']);

function validateRockPieces(pieces: unknown, mapId: string): RockPiece[] {
  if (!Array.isArray(pieces)) throw new Error(`Map '${mapId}' has invalid rockPieces; expected an array.`);
  const seen = new Set<string>();
  return pieces.map((raw, index) => {
    const piece = raw as Partial<RockPiece> | null;
    if (
      !piece ||
      typeof piece.id !== 'string' ||
      !piece.id.trim() ||
      seen.has(piece.id) ||
      typeof piece.rockTypeId !== 'string' ||
      !piece.rockTypeId.includes(':') ||
      !ROCK_PIECE_SHAPES.has(piece.shape as RockPieceShape) ||
      !Number.isFinite(piece.x) ||
      !Number.isFinite(piece.y) ||
      !Number.isFinite(piece.baseY) ||
      !Number.isFinite(piece.radius) || (piece.radius as number) <= 0 ||
      !Number.isFinite(piece.height) || (piece.height as number) <= 0 ||
      !Number.isFinite(piece.rotation) ||
      !Number.isInteger(piece.seed)
    ) {
      throw new Error(`Map '${mapId}' has invalid rock piece at index ${index}.`);
    }
    seen.add(piece.id);
    return {
      id: piece.id,
      x: piece.x as number,
      y: piece.y as number,
      baseY: piece.baseY as number,
      shape: piece.shape as RockPieceShape,
      rockTypeId: piece.rockTypeId,
      radius: piece.radius as number,
      height: piece.height as number,
      rotation: piece.rotation as number,
      seed: piece.seed as number,
    };
  });
}

function encodeRelief(relief: MapRelief | undefined): WireRelief | undefined {
  if (!relief) return undefined;
  const { levelCells, cliffTypes, cliffLedges, cliffRockType, rockHeights, rockTypes, rockVegetation, rockPieces, atmosphereIds, ...rest } = relief;
  const ground = {
    ...rest,
    levelCells: encodeLevelCells(levelCells),
    ...(cliffTypes?.some(Boolean) && { cliffTypes: encodeRockTypes(cliffTypes) }),
    ...(cliffLedges?.some(Boolean) && { cliffLedges: encodeCliffLedges(cliffLedges) }),
  };
  const hasRock = rockHeights?.some((height) => height > 0);
  const hasVeg = rockVegetation?.some((value) => value !== 1);
  const hasPieces = !!rockPieces && rockPieces.length > 0;
  const base = {
    ...ground,
    ...(cliffRockType ? { cliffRockType } : {}),
    ...(atmosphereIds?.length ? { atmosphereIds } : {}),
  };
  if (!hasRock && !hasPieces) return base;
  return {
    ...base,
    ...(hasRock
      ? {
          rockHeights: encodeRockHeights(rockHeights!),
          rockTypes: encodeRockTypes(rockTypes!),
          ...(hasVeg ? { rockVegetation: encodeRockVegetation(rockVegetation!) } : {}),
        }
      : {}),
    ...(hasPieces ? { rockPieces } : {}),
  };
}

function decodeRelief(raw: WireRelief | undefined, width: number, height: number, id: string): MapRelief | undefined {
  if (!raw) return undefined;
  const { levelCells, cliffTypes, cliffLedges, rockHeights, rockTypes, rockVegetation, rockPieces, ...stored } = raw;
  if (!rockHeights !== !rockTypes) {
    throw new Error(`Map '${id}' needs rock types with its rock heights, and only then.`);
  }
  const rest = {
    ...stored,
    levelCells: decodeLevelCells(levelCells, width, height, id),
    ...(cliffTypes && { cliffTypes: decodeTypeCells(cliffTypes, id) }),
    ...(cliffLedges && { cliffLedges: decodeCliffLedges(cliffLedges, width, height, id) }),
  };
  let relief: MapRelief;
  if (rockHeights) {
    const heights = decodeRockHeights(rockHeights, width, height, id);
    relief = {
      ...rest,
      rockHeights: heights,
      rockTypes: decodeRockTypes(rockTypes!, heights, id),
      ...(rockVegetation ? { rockVegetation: decodeRockVegetation(rockVegetation, width, height, id) } : {}),
    };
  } else {
    relief = { ...rest };
  }
  if (rockPieces && rockPieces.length > 0) {
    relief.rockPieces = validateRockPieces(rockPieces, id);
  }
  validateMapRelief(relief, width, height, id);
  return relief;
}

function encodeLayer(layer: Layer): WireLayer {
  const wire = { ...layer } as unknown as WireLayer;
  if (Array.isArray(wire.data)) wire.data = encodeLayerData(wire.data);
  if (wire.terrainData && wire.terrainData.length > 0) {
    const { palette, encoded } = encodeTerrainData(wire.terrainData as (string | null)[][]);
    wire.terrainPalette = palette;
    wire.terrainData = encoded;
  }
  return wire;
}

function decodeLayer(wireLayer: WireLayer): Layer {
  const layer = { ...wireLayer } as unknown as Layer & { terrainPalette?: string[] };
  if (wireLayer.data) layer.data = decodeLayerData(wireLayer.data as StoredLayerData);
  if (wireLayer.terrainData && wireLayer.terrainData.length > 0) {
    const palette = wireLayer.terrainPalette;
    if (palette && palette.length > 0) {
      layer.terrainData = decodeTerrainData(wireLayer.terrainData as (number | null)[][], palette);
    } else if (isStringTerrainData(wireLayer.terrainData as RawTerrainData)) {
      layer.terrainData = wireLayer.terrainData as (string | null)[][];
    }
    delete (layer as unknown as Record<string, unknown>).terrainPalette;
  }
  return layer;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Serialize the editor map to the split `indoor` / `outdoor` `.vmap` wire format. */
export function serializeMap(map: GameMap): WireMap {
  const isIndoor = map.format === 'indoor' || map.metadata?.locationType === 'Indoor';
  const sp = map.spatialPrimitives ?? {};

  if (isIndoor) {
    const wire: WireIndoorMap = {
      format: 'indoor',
      version: map.version,
      id: map.id,
      name: map.name,
      width: map.width,
      height: map.height,
      ...(map.folderPath ? { folderPath: map.folderPath } : {}),
      ...(map.metadata ? { metadata: map.metadata } : {}),
      anchors: sp.anchors ?? [],
      triggers: sp.triggers ?? [],
      locationLinks: map.locationLinks ?? [],
      entities: map.entities ?? [],
      ...(map.variations?.length ? { variations: map.variations } : {}),
      ...(map.baseTilesetId ? { baseTilesetId: map.baseTilesetId } : {}),
      tilesetRefs: map.tilesetRefs ?? [],
      ...(map.floors?.length ? { floors: map.floors } : {}),
      layers: map.layers.map(encodeLayer),
      ...(sp.collisions?.length ? { collisions: sp.collisions } : {}),
    };
    return wire;
  }

  const groundLayer = map.layers.find((layer) => layer.kind === 'terrain' && layer.groundWeights);
  const waterLayer = map.layers.find((layer) => layer.kind === 'water' && layer.waterBodies?.length && layer.waterMask);
  const stamps: StampInstance[] = map.layers.filter((l) => l.kind === 'stamp').flatMap((l) => l.stamps ?? []);
  const buildings: BuildingInstance[] = map.layers.filter((l) => l.kind === 'building').flatMap((l) => l.buildings ?? []);
  const objects: MapObjectInstance[] = map.layers
    .filter((l) => l.kind === 'object')
    .flatMap((l) => (l.objectInstances ?? []).map((item) => ({ ...item, ...(l.name ? { group: l.name } : {}) })));
  const layerEntities: EntityInstance[] = map.layers
    .filter((l) => l.kind === 'entity' && l.visible !== false)
    .flatMap((l) => (l.entities ?? []).map((entity) => ({ ...entity, ...(l.name ? { group: l.name } : {}) })));
  const entities = [...(map.entities ?? []), ...layerEntities];
  const roads = (sp.paths ?? []).map(pathToRoad).filter((road): road is RoadPath => road !== null);
  const water: WaterData | undefined = waterLayer
    ? { bodies: waterLayer.waterBodies!, mask: waterLayer.waterMask! }
    : undefined;
  const relief = encodeRelief(map.relief);
  const variations = map.variations?.map((variation) => {
    const { layerOverrides: _, ...rest } = variation;
    return rest;
  });

  const wire: WireOutdoorMap = {
    format: 'outdoor',
    version: map.version,
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    ...(map.folderPath ? { folderPath: map.folderPath } : {}),
    ...(map.metadata ? { metadata: map.metadata } : {}),
    anchors: sp.anchors ?? [],
    triggers: sp.triggers ?? [],
    locationLinks: map.locationLinks ?? [],
    entities,
    objects,
    ...(variations?.length ? { variations } : {}),
    ...(relief ? { relief } : {}),
    ...(groundLayer?.groundWeights ? { ground: encodeGroundWeights(groundLayer.groundWeights, map.width, map.height) } : {}),
    ...(water ? { water } : {}),
    ...(roads.length ? { roads } : {}),
    ...(stamps.length ? { stamps } : {}),
    ...(buildings.length ? { buildings } : {}),
    ...(sp.areas?.length ? { areas: sp.areas } : {}),
  };
  return wire;
}

/** Deserialize a split `indoor` / `outdoor` `.vmap` JSON object into the editor's working map model. */
export function deserializeMap(loaded: WireMap): GameMap {
  if (loaded.format === 'indoor') {
    const layers = loaded.layers.map(decodeLayer);
    const map: GameMap = {
      format: 'indoor',
      version: loaded.version,
      id: loaded.id,
      name: loaded.name,
      width: loaded.width,
      height: loaded.height,
      folderPath: loaded.folderPath,
      metadata: loaded.metadata,
      baseTilesetId: loaded.baseTilesetId ?? '',
      tilesetRefs: loaded.tilesetRefs ?? [],
      floors: loaded.floors,
      layers,
      entities: loaded.entities ?? [],
      locationLinks: loaded.locationLinks ?? [],
      variations: loaded.variations,
      spatialPrimitives: {
        anchors: loaded.anchors ?? [],
        triggers: loaded.triggers ?? [],
        ...(loaded.collisions?.length ? { collisions: loaded.collisions } : {}),
      },
    };
    validateMapFloors(map);
    return map;
  }

  if (loaded.format === 'outdoor') {
    const relief = decodeRelief(loaded.relief, loaded.width, loaded.height, loaded.id);
    const layers: Layer[] = [];
    const tilesetRefs = new Set<string>();
    const emptyGrid = () => Array.from({ length: loaded.height }, () => new Array<number | null>(loaded.width).fill(null));

    layers.push({
      id: 'terrain',
      name: 'Terrain',
      kind: 'terrain',
      visible: true,
      locked: false,
      opacity: 1,
      zOrder: 0,
      data: emptyGrid(),
      ...(loaded.ground ? { groundWeights: decodeGroundWeights(loaded.ground, loaded.width, loaded.height, loaded.id) } : {}),
    });

    if (loaded.stamps?.length) {
      for (const stamp of loaded.stamps) tilesetRefs.add(stamp.tilesetId);
      layers.push({
        id: 'stamps',
        name: 'Stamps',
        kind: 'stamp',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 1,
        stamps: loaded.stamps,
      });
    }

    if (loaded.water) {
      layers.push({
        id: 'water',
        name: 'Water',
        kind: 'water',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 2,
        waterBodies: loaded.water.bodies,
        waterMask: loaded.water.mask,
      });
    }

    if (loaded.objects?.length) {
      const grouped = new globalThis.Map<string, MapObjectInstance[]>();
      for (const item of loaded.objects) {
        const key = item.group ?? 'Objects';
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key)!.push(item);
      }
      for (const [name, objectInstances] of grouped) {
        layers.push({
          id: name === 'Objects' ? 'objects' : `objects-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name,
          kind: 'object',
          visible: true,
          locked: false,
          opacity: 1,
          zOrder: 3,
          objectInstances,
        });
      }
    }

    if (loaded.buildings?.length) {
      layers.push({
        id: 'buildings',
        name: 'Buildings',
        kind: 'building',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 4,
        buildings: loaded.buildings,
      });
    }

    if (relief) layers.push(createElevationLayer(layers));

    const topEntities: EntityInstance[] = [];
    const groupedEntities = new globalThis.Map<string, EntityInstance[]>();
    for (const entity of loaded.entities ?? []) {
      if (entity.group) {
        if (!groupedEntities.has(entity.group)) groupedEntities.set(entity.group, []);
        groupedEntities.get(entity.group)!.push(entity);
      } else {
        topEntities.push(entity);
      }
    }
    for (const [name, entities] of groupedEntities) {
      layers.push({
        id: `entities-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name,
        kind: 'entity',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 5,
        entities,
      });
    }

    const refs = [...tilesetRefs];
    return {
      format: 'outdoor',
      version: loaded.version,
      id: loaded.id,
      name: loaded.name,
      width: loaded.width,
      height: loaded.height,
      folderPath: loaded.folderPath,
      metadata: loaded.metadata,
      baseTilesetId: refs[0] ?? '',
      tilesetRefs: refs,
      layers,
      entities: topEntities,
      locationLinks: loaded.locationLinks ?? [],
      variations: loaded.variations,
      ...(relief ? { relief } : {}),
      spatialPrimitives: {
        anchors: loaded.anchors ?? [],
        triggers: loaded.triggers ?? [],
        ...(loaded.roads?.length ? { paths: loaded.roads.map(roadToPath) } : {}),
        ...(loaded.areas?.length ? { areas: loaded.areas } : {}),
      },
    };
  }

  throw new Error(`Map '${(loaded as { id?: string }).id ?? '?'}' must specify format 'indoor' or 'outdoor'.`);
}
