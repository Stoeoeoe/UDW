import type { Building, CompassSide } from '../../types/building';
import type {
  Anchor, BuildingInstance, Layer, LocationLink, Map as GameMap, MapCollision, MapFloor, MapTrigger, TileDefinition,
  Tileset,
} from '../../types/schema';
import { exteriorSide, type ArchitectureKit } from './architectureKit';
import { buildGrid, isWall, type Grid } from './grid';
import { courtyardWallTurn, floorName, floorPlan } from './plan';
import { stairFlight } from './stairs';

/** Height, in tiles, that the game camera's cutaway leaves of the walls other than a room's north wall. */
export const INTERIOR_CUT_HEIGHT = 0.5;

/** Baked layers carry this ID prefix and baked collisions this tag; a rebake replaces them and keeps the rest. */
export const BAKED = 'baked';

export const interiorMapId = (building: Pick<Building, 'id'>) => `${building.id}_interior`;
export const interiorTilesetId = (building: Pick<Building, 'id'>) => `${building.id}_interior_tiles`;
export const interiorFloorId = (index: number) => `floor_${index + 1}`;
const bakedLayerId = (floor: string, part: 'floor' | 'walls') => `${BAKED}-${floor}-${part}`;

/**
 * The interior map's size: the plan's cells plus the rows above it that the tallest north wall rises into. Ground
 * row `y` of the plan is map row `y + margin`.
 */
export function interiorFrame(building: Building, kit: ArchitectureKit) {
  const stock = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[1];
  const tallest = Math.max(...building.floors.flatMap((floor) => [
    floor.height ?? stock,
    ...(floor.footprint ?? []).map((area) => area.height ?? floor.height ?? stock),
  ]));
  const margin = Math.ceil(tallest);
  return { width: building.width, height: building.depth + margin, margin };
}
export type InteriorFrame = ReturnType<typeof interiorFrame>;

/** How high a floor's ground stands above the ground floor's, in tiles: the walls and slabs below it. */
export function floorBase(building: Building, kit: ArchitectureKit, index: number) {
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles[1];
  return building.floors.slice(0, index)
    .reduce((height, floor) => height + (floor.height ?? size('exterior_wall')) + size('floor_slab'), 0);
}

/** Rows from a walls tile down to the wall cell it stands on, plus one; undefined for the default of one. */
export function wallPivot(grid: Grid, frame: InteriorFrame, column: number, row: number) {
  for (let below = 0; below <= frame.margin; below++)
    if (isWall(grid, column, row + below - frame.margin)) return below ? below + 1 : undefined;
}

/** Pixels in the layout of `ImageData`. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** One rendered layer of one floor, the size of the map at the project's tile size. */
export interface BakedImage {
  floor: string;
  part: 'floor' | 'walls';
  image: Pixels;
  /** The tile's pivot rows, for the walls. */
  pivot?: (column: number, row: number) => number | undefined;
}

const SHEET_COLUMNS = 16;

/**
 * Cuts the rendered layers into tiles and stores each distinct tile once. Fully transparent tiles are left empty.
 * Returns the tile sheet, the tile definitions that carry a pivot, and each layer's tile indices by row.
 */
export function sliceInteriorTiles(images: BakedImage[], tileSize: number) {
  const tiles: Uint8ClampedArray<ArrayBuffer>[] = [];
  const definitions: Record<number, TileDefinition> = {};
  const known = new Map<string, number>();
  const layers = images.map(({ image, pivot }) => {
    const columns = image.width / tileSize;
    const rows = image.height / tileSize;
    if (!Number.isInteger(columns) || !Number.isInteger(rows))
      throw new Error(`A baked layer of ${image.width} × ${image.height} pixels does not fit whole tiles.`);
    return Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, column) => {
      const tile = new Uint8ClampedArray(tileSize * tileSize * 4);
      for (let y = 0; y < tileSize; y++) {
        const start = ((row * tileSize + y) * image.width + column * tileSize) * 4;
        tile.set(image.data.subarray(start, start + tileSize * 4), y * tileSize * 4);
      }
      if (!tile.some((value, index) => index % 4 === 3 && value > 0)) return null;
      const pivotY = pivot?.(column, row);
      const key = `${pivotY ?? ''}:${String.fromCharCode(...tile)}`;
      let index = known.get(key);
      if (index === undefined) {
        index = tiles.length;
        tiles.push(tile);
        known.set(key, index);
        if (pivotY !== undefined) definitions[index] = { pivotY };
      }
      return index;
    }));
  });
  const columns = Math.min(SHEET_COLUMNS, Math.max(1, tiles.length));
  const sheetRows = Math.max(1, Math.ceil(tiles.length / columns));
  const sheet: Pixels = {
    width: columns * tileSize,
    height: sheetRows * tileSize,
    data: new Uint8ClampedArray(columns * tileSize * sheetRows * tileSize * 4),
  };
  tiles.forEach((tile, index) => {
    const left = (index % columns) * tileSize;
    const top = Math.floor(index / columns) * tileSize;
    for (let y = 0; y < tileSize; y++)
      sheet.data.set(tile.subarray(y * tileSize * 4, (y + 1) * tileSize * 4), ((top + y) * sheet.width + left) * 4);
  });
  return { sheet, columns, tileCount: tiles.length, definitions, layers };
}

/**
 * Solid rectangles over each floor's wall cells, one per run along a row, in map pixels. Doors between rooms stay
 * open; doors out of the building or onto a court are open when they lead somewhere, as `openDoors` lists.
 */
export function wallCollisions(
  building: Building, frame: InteriorFrame, tileSize: number, openDoors: readonly string[] = [],
): MapCollision[] {
  return building.floors.flatMap((_, index) => {
    const plan = floorPlan(building, index);
    const grid = buildGrid(plan);
    const floor = interiorFloorId(index);
    const solid = (x: number, y: number) => isWall(grid, x, y) && !plan.openings.some((opening) =>
      opening.kind === 'door' && opening.x === x && opening.y === y && (openDoors.includes(opening.id) ||
        !exteriorSide(grid, opening) && courtyardWallTurn(plan.courtyards, x, y) === undefined));
    const runs: MapCollision[] = [];
    for (let y = 0; y < grid.depth; y++)
      for (let x = 0; x < grid.width;) {
        if (!solid(x, y)) {
          x++;
          continue;
        }
        let end = x + 1;
        while (end < grid.width && solid(end, y)) end++;
        runs.push({
          id: `${BAKED}-${floor}-wall-${x}-${y}`,
          floor,
          shape: 'rectangle',
          position: [x * tileSize, (y + frame.margin) * tileSize],
          size: [(end - x) * tileSize, tileSize],
          tags: [BAKED],
        });
        x = end;
      }
    return runs;
  });
}

/** The triggers, arrival anchors and links of a map's ways in and out. */
export interface Passages {
  anchors: Anchor[];
  triggers: MapTrigger[];
  links: LocationLink[];
}

const STEP: Record<CompassSide, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };

/** Where a placed building stands: the map and the placement on its building layer. */
export interface Placement {
  map: Pick<GameMap, 'id'>;
  instance: BuildingInstance;
}

/** The prefix of the baked IDs a building's doors use on the map it stands on. */
const outsidePrefix = (building: Building) => `${BAKED}-${building.id.replace(/[^a-z0-9_-]/gi, '_')}-`;

/**
 * The ways through a building. Inside: the stairs between floors and, for a placed building, a trigger on each door
 * out with an arrival anchor a tile inside it. Outside, on the map the building stands on: a trigger on each door
 * tile with an arrival anchor a tile out from it. `openDoors` lists the plan doors that lead out.
 */
export function buildingPassages(
  building: Building, frame: InteriorFrame, tileSize: number, mapId: string, placement?: Placement,
) {
  const inside: Passages = { anchors: [], triggers: [], links: [] };
  const outside: Passages = { anchors: [], triggers: [], links: [] };
  const tile = (x: number, y: number, rows = 1) => ({
    shape: 'rectangle' as const, position: [x * tileSize, y * tileSize] as [number, number],
    size: [tileSize, rows * tileSize] as [number, number],
  });
  const anchor = (id: string, name: string, x: number, y: number, facing: [number, number], floor?: string): Anchor => ({
    id, name, position: [(x + 0.5) * tileSize, (y + 0.5) * tileSize], facing, tags: [BAKED], ...(floor && { floor }),
  });
  const pass = (passages: Passages, id: string, label: string, trigger: ReturnType<typeof tile>, target: string,
    targetAnchorId: string, floor?: string) => {
    passages.triggers.push({ id, label, type: 'locationLinkTrigger', ...trigger, tags: [BAKED], ...(floor && { floor }) });
    passages.links.push({ id, label, linkType: 'open', triggerId: id, targetMapId: target, targetAnchorId, tags: [BAKED] });
  };

  const openDoors: string[] = [];
  const massing = building.massing!;
  if (placement) {
    const ground = interiorFloorId(0);
    const prefix = outsidePrefix(building);
    for (const door of [massing.entrance, ...(massing.doors ?? [])]) {
      const plan = building.floors[0].openings.find(({ id, kind }) => id === door.id && kind === 'door')!;
      const [dx, dy] = STEP[door.side];
      const doorX = placement.instance.x + door.x;
      const doorY = placement.instance.y + door.y;
      const arrival = `${BAKED}-door-${door.id}-arrival`;
      const out = `${prefix}${door.id}-arrival`;
      inside.anchors.push(anchor(arrival, `Inside ${door.id}`, plan.x - dx, plan.y - dy + frame.margin, [0 - dx, 0 - dy], ground));
      pass(inside, `${BAKED}-door-${door.id}-exit`, `Out through ${door.id}`, tile(plan.x, plan.y + frame.margin),
        placement.map.id, out, ground);
      outside.anchors.push(anchor(out, `Outside ${building.name} ${door.id}`, doorX + dx, doorY + dy, [dx, dy]));
      pass(outside, `${prefix}${door.id}-entry`, `Into ${building.name}`, tile(doorX, doorY), mapId, arrival);
      openDoors.push(door.id);
    }
  }
  building.floors.forEach(({ stairsUp }, index) => {
    if (!stairsUp) return;
    const lower = interiorFloorId(index);
    const upper = interiorFloorId(index + 1);
    const { run, landing } = stairFlight(stairsUp);
    const top = run[1];
    const landingId = `${BAKED}-stairs-${index}-landing`;
    const footId = `${BAKED}-stairs-${index}-foot`;
    inside.anchors.push(anchor(landingId, `Top of the stairs to ${upper}`, landing.x, landing.y + frame.margin, [0, -1], upper));
    inside.anchors.push(anchor(footId, `Foot of the stairs on ${lower}`, stairsUp.x, stairsUp.y + 1 + frame.margin, [0, 1], lower));
    pass(inside, `${BAKED}-stairs-${index}-up`, 'Stairs up', tile(top.x, top.y + frame.margin), mapId, landingId, lower);
    // Upstairs the flight is an opening in the floor; stepping into it goes down.
    pass(inside, `${BAKED}-stairs-${index}-down`, 'Stairs down', tile(top.x, top.y + frame.margin, run.length), mapId,
      footId, upper);
  });
  return { inside, outside: placement ? outside : undefined, openDoors };
}

/** The map a building stands on, with the building's previous baked doors replaced by `doors`. */
export function withBuildingDoors(map: GameMap, building: Building, doors: Passages): GameMap {
  const prefix = outsidePrefix(building);
  const mine = ({ id }: { id: string }) => id.startsWith(prefix);
  const spatial = map.spatialPrimitives;
  return {
    ...map,
    spatialPrimitives: {
      ...spatial,
      anchors: [...(spatial?.anchors ?? []).filter((entry) => !mine(entry)), ...doors.anchors],
      triggers: [...(spatial?.triggers ?? []).filter((entry) => !mine(entry)), ...doors.triggers],
    },
    locationLinks: [...(map.locationLinks ?? []).filter((entry) => !mine(entry)), ...doors.links],
  };
}

/** Crops or pads a tile grid to a new size; new cells are empty. */
function resized<T>(rows: (T | null)[][], width: number, height: number) {
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => rows[y]?.[x] ?? null));
}

/**
 * The interior map after a bake: one floor per building floor, the baked floor and walls layers of each, and the
 * baked wall collisions. Hand-made layers and content of an existing map stay; floors keep the names given them.
 */
export function bakeInteriorMap({
  building,
  existing,
  frame,
  tilesetId,
  layers,
  collisions,
  passages,
}: {
  building: Building;
  existing?: GameMap;
  frame: InteriorFrame;
  tilesetId: string;
  layers: { floor: string; part: 'floor' | 'walls'; data: (number | null)[][] }[];
  collisions: MapCollision[];
  passages: Passages;
}): GameMap {
  const floors: MapFloor[] = building.floors.map((_, index) => {
    const id = interiorFloorId(index);
    return { id, name: existing?.floors?.find((floor) => floor.id === id)?.name ?? floorName(index) };
  });
  const refs = existing ? existing.tilesetRefs.filter((ref) => ref !== tilesetId) : [];
  const tilesetRefs = [tilesetId, ...refs];
  const shift = (encoded: number | null) => {
    if (encoded === null) return null;
    const ref = existing!.tilesetRefs[encoded >> 16];
    return (tilesetRefs.indexOf(ref) << 16) | (encoded & 0xffff);
  };
  const handLayers = (existing?.layers ?? [])
    .filter((layer) => !layer.id.startsWith(`${BAKED}-`))
    .map((layer): Layer => ({
      ...layer,
      ...(layer.data && { data: resized(layer.data, frame.width, frame.height).map((row) => row.map(shift)) }),
      ...(layer.terrainData && { terrainData: resized(layer.terrainData, frame.width, frame.height) }),
    }));
  const baked = layers.map(({ floor, part, data }, index): Layer => ({
    id: bakedLayerId(floor, part),
    name: `${floors.find(({ id }) => id === floor)!.name} ${part}`,
    kind: 'visual',
    visible: true,
    locked: false,
    opacity: 1,
    zOrder: index,
    sortingLayer: 'ground',
    floor,
    data,
  }));
  const spatial = existing?.spatialPrimitives;
  return {
    ...existing,
    id: existing?.id ?? interiorMapId(building),
    name: existing?.name ?? `${building.name} interior`,
    version: existing?.version ?? 1,
    width: frame.width,
    height: frame.height,
    baseTilesetId: tilesetId,
    tilesetRefs,
    floors,
    layers: [
      ...baked,
      ...handLayers.map((layer, index) => ({ ...layer, zOrder: baked.length + index })),
    ],
    entities: existing?.entities ?? [],
    spatialPrimitives: {
      ...spatial,
      collisions: [...(spatial?.collisions ?? []).filter(({ tags }) => !tags?.includes(BAKED)), ...collisions],
      anchors: [...(spatial?.anchors ?? []).filter(({ tags }) => !tags.includes(BAKED)), ...passages.anchors],
      triggers: [...(spatial?.triggers ?? []).filter(({ tags }) => !tags?.includes(BAKED)), ...passages.triggers],
    },
    locationLinks: [...(existing?.locationLinks ?? []).filter(({ tags }) => !tags?.includes(BAKED)), ...passages.links],
    metadata: { ...existing?.metadata, locationType: 'Indoor' },
  };
}

/** The tileset of a building's baked interior, over the sheet saved at `spriteSheet`. */
export function interiorTileset(
  building: Building,
  spriteSheet: string,
  { columns, tileCount, definitions }: Pick<ReturnType<typeof sliceInteriorTiles>, 'columns' | 'tileCount' | 'definitions'>,
): Tileset {
  const tiles: Record<number, TileDefinition> = {};
  for (let index = 0; index < tileCount; index++)
    tiles[index] = { spriteIndex: index, collision: { type: 'none' }, ...definitions[index] };
  return {
    version: 1,
    id: interiorTilesetId(building),
    name: `${building.name} interior`,
    spriteSheet,
    columns,
    tileCount,
    tiles,
  };
}
