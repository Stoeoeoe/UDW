import type { Building } from '../types/building';
import type { BuildingExtent } from './buildings/exteriorBake';
import { islandBuildingShape } from './islandBuildingFeature';
import type { ObjectDefinition } from '../types/object';
import type {
  Anchor,
  BuildingInstance,
  EntityInstance,
  EntityType,
  Layer,
  LayerDefinition,
  Map as GameMap,
  MapObjectInstance,
  Path,
  Tileset,
} from '../types/schema';
import type { IslandCandidateResource, IslandElementDefinition, Tile } from './islandPlanningModel';
import { insideOutline } from './islandPondFeature';
import { validateIslandCandidate } from './islandPlanner';
import { randomStream } from './islandGeography';
import { islandGroundCoverGrid, islandGroundMoisture } from './islandRelief';
import { createElevationLayer, mapCliffCollisions } from './mapElevation';
import { findMatchingTiles, getTerrainCornersFromTerrainData } from './terrainUtils';
import { computeObjectInstanceSortDepth, getObjectDimensions, indexObjects } from './mapObjects';
import { convertLayerDataToEncoded } from './tileRef';
import { createTileRef } from './tileUtils';
import { islandRoadSurface } from './islandRoadSurface';
import { roadConnectionKey } from './islandTrailEndpoints';
import { islandSiteScenery, isIslandSceneryObject } from './islandSiteScenery';
import { CELLS_PER_TILE, FULL_WEIGHT, groundWeightsFromTerrain } from './groundWeights';
import { decodeRockHeights, decodeRockTypes, decodeRockVegetation } from './rockHeights';
import { levelCellsOf, tileLevels } from './reliefCells';

const islandBakeSurfaces = {
  sea: { label: 'Open water', suggested: ['sea', 'water', 'lakewater'] },
  shallows: { label: 'Shallows', suggested: ['shallows', 'shallow_water', 'water', 'lakewater'] },
  sand: { label: 'Sand', suggested: ['sand'] },
  grass: { label: 'Grass', suggested: ['grass'] },
  'dry-grass': { label: 'Dry grass', suggested: ['dry_grass', 'dry-grass', 'grass'] },
  rock: { label: 'Rock', suggested: ['rock', 'cliff', 'stone', 'dark_grass'] },
  dirt: { label: 'Dirt roads', suggested: ['dirt'] },
};

export type IslandBakeSurface = keyof typeof islandBakeSurfaces | `road:${string}`;
export type IslandBakePalette = Partial<Record<IslandBakeSurface, string>>;

/** The bake surface a road style's terrain is chosen under: dirt roads share the dirt surface. */
const roadSurfaceKey = (terrain: string): IslandBakeSurface => (terrain === 'dirt' ? 'dirt' : `road:${terrain}`);

/**
 * The surface of every tile, split into the ground and the roads above it. Styled roads keep the ground cover under
 * them in the ground grid; the tiles their painted curve mostly covers take the road's surface in the road grid.
 * Unstyled trails stay dirt in the ground.
 */
export function islandBakeSurfaceOptions({ candidate }: IslandCandidateResource) {
  const { width, height, elevation, terrain, provenance } = candidate;
  const settings = provenance.specification.intent.geography;
  const ground =
    settings && elevation
      ? islandGroundCoverGrid(width, height, elevation, settings, provenance.seed)
      : undefined;
  const { cells, roads, trails } = islandRoadSurface(candidate);
  const options = new Map<IslandBakeSurface, { label: string; suggested: string[] }>(
    Object.entries(islandBakeSurfaces) as [
      IslandBakeSurface,
      { label: string; suggested: string[] },
    ][],
  );
  const grid = terrain.map((value, cell): IslandBakeSurface =>
    value === 2 && trails.has(cell)
      ? 'dirt'
      : (ground?.[cell] ?? (value === 0 ? 'sea' : 'grass')),
  );
  const roadGrid = terrain.map((_, cell): IslandBakeSurface | undefined => {
    const road = cells.get(cell);
    if (!road) return undefined;
    const key = roadSurfaceKey(road.terrain);
    if (!options.has(key)) options.set(key, { label: road.name, suggested: [road.terrain] });
    return key;
  });
  const used = new Set<IslandBakeSurface | undefined>([...grid, ...roadGrid]);
  return { grid, roadGrid, roads, surfaces: [...options].filter(([id]) => used.has(id)) };
}

export function islandBakeTerrainIds(tileset: Tileset): string[] {
  return [
    ...new Set(
      Object.entries(tileset.tiles).flatMap(([id, tile]) => {
        const corners = tile.terrainCorners;
        return Number(id) < tileset.tileCount &&
          corners?.length === 4 &&
          corners[0] &&
          corners.every((corner) => corner === corners[0])
          ? [corners[0]]
          : [];
      }),
    ),
  ].sort();
}

/** The first suggested terrain the tileset has for each surface, or none. */
export function islandBakeSuggestedPalette(
  surfaces: ReturnType<typeof islandBakeSurfaceOptions>['surfaces'],
  terrainIds: readonly string[],
): IslandBakePalette {
  return Object.fromEntries(
    surfaces.map(([surface, option]) => [
      surface,
      option.suggested.find((id) => terrainIds.includes(id)) ?? '',
    ]),
  );
}

export function selectQuickTestIslandTileset(
  record: IslandCandidateResource,
  tilesets: Iterable<Tileset>,
  preferredTilesetId?: string,
): { baseTileset: Tileset; palette: IslandBakePalette } {
  const { surfaces } = islandBakeSurfaceOptions(record);
  let firstMatch: { baseTileset: Tileset; palette: IslandBakePalette } | undefined;
  for (const baseTileset of tilesets) {
    if (baseTileset.baseTilesetId) continue;
    const palette = islandBakeSuggestedPalette(surfaces, islandBakeTerrainIds(baseTileset));
    if (surfaces.some(([surface]) => !palette[surface])) continue;
    const match = { baseTileset, palette };
    if (baseTileset.id === preferredTilesetId) return match;
    firstMatch ??= match;
  }
  if (!firstMatch) {
    throw new Error('No base tileset has suggested terrain for every surface on this island.');
  }
  return firstMatch;
}

interface BakeOptions {
  id: string;
  name: string;
  tileSize: number;
  baseTileset: Tileset;
  palette: IslandBakePalette;
  tilesets: Map<string, Tileset>;
  objects: ObjectDefinition[];
  entityTypes: EntityType[];
  buildings: Building[];
  buildingExtents: Readonly<Record<string, BuildingExtent>>;
  terrainDefinition?: LayerDefinition;
}

export function bakeIslandMap(record: IslandCandidateResource, options: BakeOptions): GameMap {
  const {
    id,
    name,
    tileSize,
    palette,
    baseTileset,
    tilesets,
    objects,
    entityTypes,
    buildings,
    buildingExtents,
    terrainDefinition,
  } = options;
  if (!record.candidate.curated) throw new Error('Curate the island candidate before baking.');
  if (!name.trim()) throw new Error('Give the baked map a name.');
  if (!Number.isInteger(tileSize) || tileSize <= 0)
    throw new Error('The project needs a valid tile size.');
  const objectIndex = indexObjects(objects);
  const entityIndex = new Map(entityTypes.map((entity) => [entity.id, entity]));
  const candidate = validateIslandCandidate(record.candidate, {
    objectIds: new Set(objectIndex.keys()),
    entityIds: new Set(entityIndex.keys()),
    buildings,
    buildingExtents,
  });
  if (candidate.status !== 'valid')
    throw new Error('The curated island must still pass validation before baking.');
  const { width, height, elevation, provenance } = candidate;
  const { grid, roadGrid, roads, surfaces } = islandBakeSurfaceOptions({ ...record, candidate });
  const validTerrain = islandBakeTerrainIds(baseTileset);
  for (const [surface, { label }] of surfaces) {
    if (!validTerrain.includes(palette[surface] ?? ''))
      throw new Error(`Choose a terrain tile type for ${label}.`);
  }

  const surfacePalette = provenance.specification.intent.surfacePalette;
  const mapGroundId = (surface: IslandBakeSurface): string =>
    surfacePalette?.[surface as keyof typeof surfacePalette] ?? palette[surface]!;
  const terrainData = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => palette[grid[(height - 1 - y) * width + x]]!),
  );
  const groundWeightData = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => mapGroundId(grid[(height - 1 - y) * width + x])),
  );
  const roadData = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      const surface = roadGrid[(height - 1 - y) * width + x];
      return surface ? palette[surface]! : null;
    }),
  );
  const choices = new Map<string, number[]>();
  const random = randomStream(provenance.seed, 'map-tiles');
  const pickTiles = (data: (string | null)[][]) =>
    data.map((row, y) =>
      row.map((terrain, x) => {
        if (terrain === null) return null;
        const corners = getTerrainCornersFromTerrainData(data, x, y);
        const sameTerrainCount = corners.filter((corner) => corner === terrain).length;
        const suitableCorners =
          sameTerrainCount >= 2
            ? corners
            : ([terrain, terrain, terrain, terrain] as [string, string, string, string]);
        const matching = (sample: typeof corners) => {
          const key = JSON.stringify(sample);
          let ids = choices.get(key);
          if (!ids) {
            ids = findMatchingTiles(baseTileset, sample).filter(
              (index) => index < baseTileset.tileCount,
            );
            choices.set(key, ids);
          }
          return ids;
        };
        const exact = matching(suitableCorners);
        const tiles = exact.length ? exact : matching([terrain, terrain, terrain, terrain]);
        const weights = tiles.map(
          (index) => Math.max(0, baseTileset.tiles[index].probability ?? 0) || 1,
        );
        let draw = random() * weights.reduce((total, weight) => total + weight, 0);
        const index = tiles.find((_, i) => (draw -= weights[i]) < 0) ?? tiles[tiles.length - 1];
        return createTileRef(baseTileset.id, index);
      }),
    );
  const terrainTiles = pickTiles(terrainData);
  const roadTiles = pickTiles(roadData);

  const tilesetRefs = [baseTileset.id];
  const scenery: Layer = {
    id: 'island-scenery',
    name: 'Island scenery',
    kind: 'object',
    sortingLayer: 'ground',
    visible: true,
    locked: false,
    opacity: 1,
    zOrder: (terrainDefinition?.zIndex ?? 0) + 1,
  };
  const objectInstances: MapObjectInstance[] = [];
  const placedBuildings: BuildingInstance[] = [];
  const buildingIndex = new Map(buildings.map((building) => [building.id, building]));
  const entities: EntityInstance[] = [];
  const anchors: Anchor[] = [];
  const paths: Path[] = [];
  const definitions = new Map(
    provenance.definitions.map((definition) => [definition.id, definition]),
  );
  const requests = new Map(
    provenance.specification.intent.requests.map((request) => [request.id, request]),
  );
  const mapTile = ({ x, y }: Tile): [number, number] => [x, height - 1 - y];
  const center = (tile: Tile): [number, number] =>
    mapTile(tile).map((value) => (value + 0.5) * tileSize) as [number, number];
  for (const instance of candidate.instances) {
    const definition = definitions.get(instance.definition)!;
    const instanceId = instance.id.replace('/', '-');
    if (instance.boat) {
      const [x, y] = mapTile(instance.anchor);
      const [bx, by] = mapTile(instance.boat);
      anchors.push({
        id: instanceId,
        name: definition.name,
        position: center(instance.anchor),
        facing: [x - bx, y - by],
        tags: ['island-landing'],
      });
    }
    if (instance.geometry === 'line') {
      const placement = requests.get(instance.request)!.placement;
      const trailWidth = placement.kind === 'trail' ? placement.width : undefined;
      // Styled roads export their painted curve, one path per stretch, in map tile units with y running south.
      // Unstyled trails keep their routed tiles.
      const routed = (id: string, name: string, centerline: Tile[]) =>
        paths.push({
          id,
          name,
          points: centerline.map(mapTile),
          closed: false,
          width: trailWidth,
          tags: ['island-road'],
        });
      if (!instance.roadSegments) {
        if (instance.centerline) routed(`${instanceId}-1`, definition.name, instance.centerline);
      } else {
        instance.roadSegments.forEach((segment, index) => {
          const id = `${instanceId}-${index + 1}`;
          const key = `${instance.request}/${roadConnectionKey(segment)}`;
          const road = segment.style ? roads.find((candidateRoad) => candidateRoad.key === key) : undefined;
          if (!road) {
            routed(id, `${segment.from} → ${segment.to}`, segment.centerline);
            return;
          }
          road.stretches.forEach((stretch, part) =>
            paths.push({
              id: road.stretches.length > 1 ? `${id}-${part + 1}` : id,
              name: `${road.surface.name} · ${road.from} → ${road.to}`,
              points: stretch.points.map(({ x, y }) => [x, height - y]),
              closed: false,
              width: road.surface.width,
              // The terrain the road's tiles were baked with, which the game paints the curve with, and the ends
              // that meet a gap, where the game fades the road into the ground.
              tags: [
                'island-road',
                `surface:${mapGroundId(roadSurfaceKey(road.surface.terrain))}`,
                ...(stretch.fadesIn ? ['fades-in'] : []),
                ...(stretch.fadesOut ? ['fades-out'] : []),
                ...(road.surface.look === 'patchy' ? ['look:patchy'] : []),
              ],
            }),
          );
        });
      }
    }
    if (definition.placement.kind === 'building') {
      const building = buildingIndex.get(definition.placement.building);
      if (!building) throw new Error(`${instance.id} places missing building ${definition.placement.building}.`);
      // The planner keeps the tile before the door; the footprint's north-west cell lies the entrance's offset from the door.
      const { front } = islandBuildingShape(building, buildingExtents[building.id]);
      const [doorX, doorY] = mapTile({ x: instance.anchor.x - front.x, y: instance.anchor.y - front.y });
      const { entrance } = building.massing!;
      placedBuildings.push({ id: instanceId, buildingId: building.id, x: doorX - entrance.x, y: doorY - entrance.y });
      continue;
    }
    if (definition.placement.kind !== 'population') continue;
    const { asset } = definition.placement;
    if (!asset) {
      anchors.push({
        id: instanceId,
        name: definition.name,
        position: center(instance.anchor),
        tags: ['island-placeholder'],
      });
      continue;
    }
    if (asset.kind === 'entity') {
      const type = entityIndex.get(asset.id)!;
      const properties = Object.fromEntries(
        type.properties.map(({ key, defaultValue }) => [key, defaultValue]),
      );
      entities.push({
        id: instanceId,
        typeId: asset.id,
        label: definition.name,
        position: center(instance.anchor),
        properties,
      });
      continue;
    }
    placeObject(instanceId, asset.id, instance.anchor);
  }
  for (const { id, placement } of requests.values()) {
    if (placement.kind !== 'population' || placement.distribution.kind !== 'site') continue;
    for (const { object: objectId } of placement.distribution.scenery ?? []) {
      const object = objectIndex.get(objectId)!;
      if (!isIslandSceneryObject(object, tilesets.get(object.tilesetId)))
        throw new Error(`${id} scenery needs a valid map object without collision: ${objectId}.`);
    }
  }
  for (const { id, object, position, placed } of islandSiteScenery(candidate)) {
    if (placed) placeObject(id, object, position, true);
  }

  function placeObject(instanceId: string, objectId: string, position: Tile, roundPixels = false) {
    const object = objectIndex.get(objectId)!;
    const tileset = tilesets.get(object.tilesetId);
    const dimensions = getObjectDimensions(objectIndex, objectId);
    if (
      !tileset ||
      !dimensions ||
      object.tiles.some(({ tileIndex }) => tileIndex < 0 || tileIndex >= tileset.tileCount)
    )
      throw new Error(`Object ${objectId} needs a valid tileset and tile references.`);
    if (!tilesetRefs.includes(tileset.id)) tilesetRefs.push(tileset.id);
    const [x, y] = center(position);
    const placed = {
      id: instanceId,
      objectId,
      x: x - (dimensions.width * tileSize) / 2,
      y: 0,
    };
    const solidTiles = object.tiles.filter(({ tileIndex }) => tileset.tiles[tileIndex]?.collision?.type === 'full');
    if (solidTiles.length) {
      // Centre the occupied ground on the planner's anchor. Tall sprite rows can extend beyond it.
      const centre = (axis: 'x' | 'y') => {
        const offsets = solidTiles.map((tile) => tile[axis]);
        return (Math.min(...offsets) + Math.max(...offsets) + 1) * tileSize / 2;
      };
      placed.x = x - centre('x');
      placed.y = y - centre('y');
    } else {
      placed.y =
        y +
        tileSize / 2 -
        computeObjectInstanceSortDepth(objectIndex, tilesets, scenery, placed, tileSize);
    }
    if (roundPixels) {
      placed.x = Math.round(placed.x);
      placed.y = Math.round(placed.y);
    }
    objectInstances.push(placed);
  }

  const protectedTiles = new Set<number>();
  if (candidate.slopes) {
    for (let i = 0; i < candidate.slopes.length; i++) {
      if (candidate.slopes[i] === 0) continue;
      const tx = i % width;
      const ty = Math.floor(i / width);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height) protectedTiles.add(ny * width + nx);
        }
      }
    }
  }
  for (const { x, y } of candidate.ladders ?? []) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height) protectedTiles.add(ny * width + nx);
      }
    }
  }
  for (const instance of candidate.instances) {
    protectedTiles.add(instance.anchor.y * width + instance.anchor.x);
  }
  for (const building of placedBuildings) {
    const bx = building.x;
    const by = building.y;
    for (let dy = -1; dy <= 2; dy++) {
      for (let dx = -1; dx <= 2; dx++) {
        const nx = bx + dx;
        const ny = by + dy;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height) protectedTiles.add(ny * width + nx);
      }
    }
  }

  const relief = elevation && {
    levelCells: smoothCliffLevelCells(
      levelCellsOf(elevation, width, height),
      width,
      height,
      protectedTiles,
    ),
    moisture: islandGeographicMoisture(
      islandGroundMoisture(width, height, candidate.provenance.seed),
      width,
      height,
      elevation,
      candidate.instances,
    ),
    slopes: [...candidate.slopes!],
    ladders: candidate.ladders!.map(({ x, y }) => ({ x, y })),
    ...(provenance.specification.intent.cliffRockType
      ? { cliffRockType: provenance.specification.intent.cliffRockType }
      : {}),
    ...(provenance.specification.intent.atmosphereIds?.length
      ? { atmosphereIds: [...provenance.specification.intent.atmosphereIds] }
      : {}),
    ...(candidate.rockHeights && candidate.rockTypes
      ? (() => {
          const rockHeights = decodeRockHeights(candidate.rockHeights, width, height, id);
          const rockTypes = decodeRockTypes(candidate.rockTypes, rockHeights, id);
          return {
            rockHeights,
            rockTypes,
            ...(candidate.rockVegetation
              ? {
                  rockVegetation: decodeRockVegetation(
                    candidate.rockVegetation,
                    width,
                    height,
                    id,
                  ),
                }
              : {}),
          };
        })()
      : {}),
    ...(candidate.rockPieces?.length
      ? { rockPieces: candidate.rockPieces.map((piece) => ({ ...piece })) }
      : {}),
  };
  const groundWeights = groundWeightsFromTerrain(groundWeightData, width, height);
  const apronTerrain = surfacePalette?.dirt ?? palette.dirt ?? surfacePalette?.rock ?? palette.rock;
  if (relief && apronTerrain) {
    paintRockAprons(groundWeights, width, height, relief, grid, roadGrid, apronTerrain, provenance.seed);
  }
  const layers: Layer[] = [
    {
      id: terrainDefinition?.id ?? 'island-terrain',
      name: terrainDefinition?.name ?? 'Terrain',
      kind: 'terrain',
      visible: true,
      locked: false,
      opacity: 1,
      zOrder: terrainDefinition?.zIndex ?? 0,
      definitionId: terrainDefinition?.id,
      // The island's ground, one terrain per tile with procedural aprons around rock formations.
      groundWeights,
      data: convertLayerDataToEncoded(terrainTiles, tilesetRefs),
    },
    ...(roadGrid.some(Boolean)
      ? [
          {
            id: 'island-roads',
            name: 'Roads',
            kind: 'terrain' as const,
            visible: true,
            locked: false,
            opacity: 1,
            // Over the ground by its place in the layer list; scenery sorts by its own z order.
            zOrder: terrainDefinition?.zIndex ?? 0,
            definitionId: terrainDefinition?.id,
            terrainData: roadData,
            data: convertLayerDataToEncoded(roadTiles, tilesetRefs),
          },
        ]
      : []),
    ...pondLayer(candidate, definitions, terrainDefinition?.zIndex ?? 0),
    ...(objectInstances.length ? [{ ...scenery, objectInstances }] : []),
    ...(placedBuildings.length
      ? [
          {
            id: 'island-buildings',
            name: 'Buildings',
            kind: 'building' as const,
            visible: true,
            locked: false,
            opacity: 1,
            zOrder: scenery.zOrder,
            buildings: placedBuildings,
          },
        ]
      : []),
  ];
  if (relief) layers.push(createElevationLayer(layers));

  return {
    format: 'outdoor',
    version: 1,
    id,
    name: name.trim(),
    width,
    height,
    baseTilesetId: baseTileset.id,
    tilesetRefs,
    layers,
    entities,
    spatialPrimitives: { anchors, paths, collisions: relief ? mapCliffCollisions(relief, width, height, tileSize) : [] },
    ...(relief && { relief }),
    metadata: {
      locationType: 'Outdoor',
      description: `Baked from ${record.id}, ${provenance.specification.name}, seed ${provenance.seed}.`,
      ...(provenance.specification.intent.oceanProfile
        ? { oceanProfile: provenance.specification.intent.oceanProfile }
        : {}),
      ...(provenance.specification.intent.musicCue
        ? {
            musicCue: provenance.specification.intent.musicCue,
            musicPreset: provenance.specification.intent.musicPreset,
          }
        : {}),
    },
  };
}

/**
 * The island's ponds as a drawn water layer, as if painted in the map editor: one freshwater body per pond, its
 * outline filled at the map's pixel resolution, with the pond element's water and bank profiles.
 */
function pondLayer(
  candidate: IslandCandidateResource['candidate'],
  definitions: Map<string, IslandElementDefinition>,
  zOrder: number,
): Layer[] {
  const ponds = candidate.instances.filter(({ outline }) => outline);
  if (!ponds.length) return [];
  const { width, height } = candidate;
  const pixels = 16;
  const mask = new Array<number>(width * pixels * height * pixels).fill(0);
  ponds.forEach(({ outline }, body) => {
    const xs = outline!.map(({ x }) => x);
    const ys = outline!.map(({ y }) => y);
    const left = Math.max(0, Math.floor(Math.min(...xs) * pixels));
    const right = Math.min(width * pixels - 1, Math.ceil(Math.max(...xs) * pixels));
    // Mask rows run from the top; island y runs north.
    const top = Math.max(0, Math.floor((height - Math.max(...ys)) * pixels));
    const bottom = Math.min(height * pixels - 1, Math.ceil((height - Math.min(...ys)) * pixels));
    let pondLevel: number | undefined;
    for (let row = top; row <= bottom; row++)
      for (let column = left; column <= right; column++) {
        if (!insideOutline({ x: (column + 0.5) / pixels, y: height - (row + 0.5) / pixels }, outline!)) continue;
        if (candidate.elevation && candidate.slopes) {
          const tx = Math.floor(column / pixels);
          const ty = height - 1 - Math.floor(row / pixels);
          const tile = ty * width + tx;
          const level = candidate.elevation[tile];
          const slope = candidate.slopes[tile];
          if (level < 0 || slope !== 0 || (pondLevel !== undefined && level !== pondLevel)) {
            throw new Error(`Pond '${ponds[body].id}' touches tile (${tx}, ${ty}) off flat land at one level.`);
          }
          pondLevel = level;
        }
        mask[row * width * pixels + column] = body + 1;
      }
  });
  const rle: number[] = [];
  for (const value of mask) {
    if (rle.length && rle[rle.length - 2] === value) rle[rle.length - 1]++;
    else rle.push(value, 1);
  }
  return [
    {
      id: 'island-ponds',
      name: 'Ponds',
      kind: 'water',
      visible: true,
      locked: false,
      opacity: 1,
      zOrder,
      sortingLayer: 'ground',
      waterBodies: ponds.map(({ id, definition }) => {
        const placement = definitions.get(definition)!.placement;
        if (placement.kind !== 'pond') throw new Error(`${id} needs a pond definition.`);
        return {
          id: id.replace(/[^a-z0-9_-]/gi, '-'),
          name: definitions.get(definition)!.name,
          waterType: placement.waterType,
          isFreshwater: true,
          ...(placement.bankProfile && { bankProfile: placement.bankProfile }),
          flow: [],
        };
      }),
      waterMask: { width: width * pixels, height: height * pixels, rle },
    },
  ];
}

/** Smoothly nudges tile moisture up near ponds/cliff feet and down on exposed upper ridges. */
function islandGeographicMoisture(
  base: readonly number[],
  width: number,
  height: number,
  elevation: readonly number[],
  instances: IslandCandidateResource['candidate']['instances'],
): number[] {
  const maxElev = Math.max(1, elevation.reduce((best, value) => Math.max(best, value), 0));
  const pondCells = instances
    .filter(({ outline }) => outline?.length)
    .flatMap(({ outline }) => outline!);
  return base.map((value, tile) => {
    const level = elevation[tile];
    if (level < 0) return value;
    const x = tile % width;
    const y = Math.floor(tile / width);
    let delta = 0;
    // Lower ridges slightly drier; sheltered hollows / cliff feet damper.
    delta -= (level / maxElev) * 0.1;
    let besideHigher = false;
    for (let dy = -1; dy <= 1 && !besideHigher; dy++) {
      for (let dx = -1; dx <= 1 && !besideHigher; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (elevation[ny * width + nx] > level) besideHigher = true;
      }
    }
    if (besideHigher) delta += 0.14;
    if (pondCells.length) {
      let minDist = Infinity;
      for (const point of pondCells) {
        const d = Math.hypot(x + 0.5 - point.x, y + 0.5 - point.y);
        if (d < minDist) minDist = d;
      }
      if (minDist < 5) delta += (1 - minDist / 5) * 0.22;
    }
    return Math.min(1, Math.max(0, value + delta));
  });
}

/**
 * Blends an irregular dirt/scree apron into `groundWeights` around standalone land rock pieces and the foot of painted
 * rock masses so formations look eroded into the terrain instead of resting cleanly on flat grass.
 */
function paintRockAprons(
  groundWeights: ReturnType<typeof groundWeightsFromTerrain>,
  width: number,
  height: number,
  relief: NonNullable<GameMap['relief']>,
  grid: readonly IslandBakeSurface[],
  roadGrid: readonly (IslandBakeSurface | undefined)[],
  apronTerrain: string,
  seed: number,
) {
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const cellCount = cellsWide * cellsHigh;
  const levels = tileLevels(relief, width);
  let apronEntry = groundWeights.materials.find((entry) => entry.terrainId === apronTerrain);
  if (!apronEntry) {
    apronEntry = { terrainId: apronTerrain, weights: new Array<number>(cellCount).fill(0) };
    groundWeights.materials.push(apronEntry);
  }
  const random = randomStream(seed, 'rock-aprons');
  const jitter = (cx: number, cy: number) => {
    const h = Math.sin(cx * 12.9898 + cy * 78.233 + seed * 0.37) * 43758.5453;
    return h - Math.floor(h);
  };
  const blendAt = (cx: number, cy: number, strength: number) => {
    if (cx < 0 || cy < 0 || cx >= cellsWide || cy >= cellsHigh || strength <= 0) return;
    const tx = Math.floor(cx / CELLS_PER_TILE);
    const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
    const tile = ty * width + tx;
    if (levels[tile] < 0 || grid[tile] === 'sea' || grid[tile] === 'shallows' || grid[tile] === 'sand') return;
    if (roadGrid[tile] || grid[tile] === 'dirt') return;
    const index = cy * cellsWide + cx;
    if (apronEntry!.weights[index] >= FULL_WEIGHT) return;
    const add = Math.min(FULL_WEIGHT, Math.round(strength * FULL_WEIGHT));
    if (add <= apronEntry!.weights[index]) return;
    const rest = FULL_WEIGHT - add;
    let firstOther = -1;
    let firstWeight = -1;
    for (let i = 0; i < groundWeights.materials.length; i++) {
      const entry = groundWeights.materials[i];
      if (entry === apronEntry) continue;
      if (entry.weights[index] > firstWeight) {
        firstWeight = entry.weights[index];
        firstOther = i;
      }
      entry.weights[index] = 0;
    }
    apronEntry!.weights[index] = add;
    if (firstOther >= 0) groundWeights.materials[firstOther].weights[index] = rest;
  };

  // Standalone land boulders: subtle irregular scree ring slightly wider on the shaded down-right foot.
  for (const piece of relief.rockPieces ?? []) {
    const tileX = Math.floor(piece.x);
    const tileY = Math.floor(piece.y);
    if (tileX < 0 || tileY < 0 || tileX >= width || tileY >= height) continue;
    const baseLevel = levels[tileY * width + tileX];
    if (baseLevel < 0) continue;
    const reach = piece.radius + 0.72;
    const cCenterX = piece.x * CELLS_PER_TILE;
    const cCenterY = (height - piece.y) * CELLS_PER_TILE;
    const cReach = Math.ceil(reach * CELLS_PER_TILE);
    const phase = random() * Math.PI * 2;
    for (let cy = Math.floor(cCenterY - cReach); cy <= Math.ceil(cCenterY + cReach); cy++) {
      for (let cx = Math.floor(cCenterX - cReach); cx <= Math.ceil(cCenterX + cReach); cx++) {
        if (cx < 0 || cy < 0 || cx >= cellsWide || cy >= cellsHigh) continue;
        const tx = Math.floor(cx / CELLS_PER_TILE);
        const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
        if (levels[ty * width + tx] !== baseLevel) continue;
        const dx = (cx + 0.5 - cCenterX) / CELLS_PER_TILE;
        const dy = (cy + 0.5 - cCenterY) / CELLS_PER_TILE;
        const dist = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        const wobble = 0.85 + 0.22 * Math.sin(angle * 3 + phase) + 0.14 * (jitter(cx, cy) - 0.5);
        const limit = (piece.radius + 0.48) * wobble;
        if (dist >= limit) continue;
        const t = Math.max(0, Math.min(1, (limit - dist) / 0.48));
        // Subtle patchy grit right at the boulder base so grass still meets the rock in places.
        const patch = jitter(cx + 11, cy + 7);
        if (patch < 0.35 && t < 0.65) continue;
        const strength = (0.32 + 0.42 * t) * (0.7 + 0.45 * patch);
        blendAt(cx, cy, Math.min(0.75, strength));
      }
    }
  }

  // Painted rock masses: tight patchy scree hint (at most 2 cells / 0.5 tiles) so grass still hugs the cliff.
  const rockHeights = relief.rockHeights;
  if (rockHeights?.length === cellCount) {
    const reach = 2;
    for (let cy = 0; cy < cellsHigh; cy++) {
      for (let cx = 0; cx < cellsWide; cx++) {
        const index = cy * cellsWide + cx;
        if (rockHeights[index] > 0) continue;
        const tx = Math.floor(cx / CELLS_PER_TILE);
        const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
        const baseLevel = levels[ty * width + tx];
        if (baseLevel < 0) continue;
        let near = Infinity;
        for (let dy = -reach; dy <= reach; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= cellsHigh) continue;
          for (let dx = -reach; dx <= reach; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= cellsWide) continue;
            if (rockHeights[ny * cellsWide + nx] > 0) {
              const d = Math.hypot(dx, dy);
              if (d < near) near = d;
            }
          }
        }
        if (near > reach) continue;
        const patch = jitter(cx + 31, cy + 17);
        const wobble = (patch - 0.5) * 0.85;
        const t = 1 - (near + wobble) / (reach + 0.15);
        if (t <= 0.1 || (patch < 0.42 && near > 1.0)) continue;
        blendAt(cx, cy, Math.min(0.68, 0.22 + 0.44 * t));
      }
    }
  }
}

export function smoothCliffLevelCells(
  source: readonly number[],
  width: number,
  height: number,
  protectedTiles: ReadonlySet<number>,
  passes = 2,
): number[] {
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  let current = source.slice();
  const counts = new Map<number, number>();

  for (let pass = 0; pass < passes; pass++) {
    const next = current.slice();
    for (let cy = 1; cy < cellsHigh - 1; cy++) {
      const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
      for (let cx = 1; cx < cellsWide - 1; cx++) {
        const tx = Math.floor(cx / CELLS_PER_TILE);
        if (protectedTiles.has(ty * width + tx)) continue;

        const idx = cy * cellsWide + cx;
        const own = current[idx];
        if (own < 0) continue;

        counts.clear();
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nLevel = current[(cy + dy) * cellsWide + (cx + dx)];
            if (nLevel < 0 || nLevel === own) continue;
            counts.set(nLevel, (counts.get(nLevel) ?? 0) + 1);
          }
        }
        if (counts.size === 0) continue;

        let bestLevel = own;
        let bestCount = 0;
        for (const [level, count] of counts) {
          if (count > bestCount) {
            bestCount = count;
            bestLevel = level;
          }
        }
        if (bestCount >= 5) next[idx] = bestLevel;
      }
    }
    current = next;
  }

  return current;
}
