import type { Building, BuildingMassing } from '../../types/building';
import type { BuildingInstance, Layer, Map as GameMap } from '../../types/schema';
import { exteriorProblems, exteriorTiles } from './exterior';

type Cell = { x: number; y: number };

/** The massing's bounding box in map tiles. */
export function exteriorFootprint({ blocks }: Pick<BuildingMassing, 'blocks'>) {
  return {
    width: Math.max(0, ...blocks.map((area) => area.x + area.width)),
    depth: Math.max(0, ...blocks.map((area) => area.y + area.depth)),
  };
}

export function entranceRow(building: Building) {
  return building.massing?.entrance.y ?? 0;
}

export function entranceColumn(building: Building) {
  return building.massing?.entrance.x;
}

/** The topmost placed building whose footprint covers the tile, if any. */
export function buildingInstanceAt(
  layer: Layer,
  buildings: readonly Building[],
  tile: Cell,
): BuildingInstance | undefined {
  return [...(layer.buildings ?? [])].reverse().find((instance) => {
    const building = buildings.find((entry) => entry.id === instance.buildingId);
    if (!building) return false;
    return footprintCells(building).some(({ x, y }) => tile.x === x + instance.x && tile.y === y + instance.y);
  });
}

/** The footprint's north-west cell when the pointer is over the door. */
export function placementOrigin(building: Building, pointer: Cell): Cell {
  return {
    x: pointer.x - (entranceColumn(building) ?? 0),
    y: pointer.y - entranceRow(building),
  };
}

/**
 * Why the building cannot be placed (again), or `null`. A building with an interior map is placed once in the
 * project, so its interior's door leads back to one place.
 */
export function placementRefusal(
  maps: readonly GameMap[],
  currentMap: GameMap,
  building: Building,
): string | null {
  if (!building.massing) return `Author the massing of ${building.name} before placing it.`;
  const [problem] = exteriorProblems(building);
  if (problem) return problem;
  if (!building.interiorMapId) return null;
  const placedOn = [currentMap, ...maps.filter((map) => map.id !== currentMap.id)].find((map) =>
    map.layers.some((layer) =>
      layer.buildings?.some((instance) => instance.buildingId === building.id),
    ),
  );
  return placedOn
    ? `${building.name} is already placed on ${placedOn.name}. A building with an interior can be placed once.`
    : null;
}

/** Map overlay for blocked footprint cells and the entrance in the south row. */
export function footprintCollisionCells(building: Building, instance: BuildingInstance): Cell[] {
  const doorRow = entranceRow(building);
  const door = entranceColumn(building);
  return footprintCells(building).filter(({ x, y }) => y !== doorRow || x !== door)
    .map(({ x, y }) => ({ x: instance.x + x, y: instance.y + y }));
}

export function footprintCells(building: Building): Cell[] {
  return building.massing ? exteriorTiles(building.massing) : [];
}

export function createBuildingInstanceId(): string {
  return `building_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}
