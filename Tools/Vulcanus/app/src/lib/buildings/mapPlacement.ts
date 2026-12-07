import type { Building } from '../../types/building';
import type { BuildingInstance, Layer, Map as GameMap } from '../../types/schema';

type Cell = { x: number; y: number };

/** The exterior is two-thirds as wide and half as deep as the interior, in whole map tiles. */
export function exteriorFootprint({ width, depth }: Pick<Building, 'width' | 'depth'>) {
  return {
    width: Math.max(2, Math.floor((width * 2) / 3)),
    depth: Math.max(2, Math.floor(depth / 2)),
  };
}

export function compactWing(building: Building) {
  const { wing } = building;
  if (!wing) return undefined;
  const { width, depth } = exteriorFootprint(building);
  const y = Math.floor(wing.offset * depth / building.depth);
  return {
    x: width,
    y,
    width: Math.floor(wing.projection * width / building.width),
    depth: Math.floor((wing.offset + wing.span) * depth / building.depth) - y,
  };
}

export function exteriorSections(building: Building) {
  const core = { x: 0, y: 0, ...exteriorFootprint(building) };
  const wing = compactWing(building);
  return wing ? [core, wing] : [core];
}

export function entranceColumn(building: Building) {
  const opening = building.floors[0]?.openings.find(
    (opening) => opening.kind === 'door' && opening.y === building.depth - 1,
  );
  if (opening) {
    const { width } = exteriorFootprint(building);
    return Math.floor(((opening.x + 0.5) * width) / building.width);
  }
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
    return exteriorSections(building).some(({ x, y, width, depth }) =>
      tile.x >= instance.x + x && tile.x < instance.x + x + width &&
      tile.y >= instance.y + y && tile.y < instance.y + y + depth);
  });
}

/** The footprint's north-west cell when the pointer is over the door. */
export function placementOrigin(building: Building, pointer: Cell): Cell {
  const { width, depth } = exteriorFootprint(building);
  return {
    x: pointer.x - (entranceColumn(building) ?? Math.floor(width / 2)),
    y: pointer.y - depth + 1,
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
  const { depth } = exteriorFootprint(building);
  const door = entranceColumn(building);
  const cells: Cell[] = [];
  for (const section of exteriorSections(building))
    for (let y = section.y; y < section.y + section.depth; y++)
      for (let x = section.x; x < section.x + section.width; x++)
        if (!(y === depth - 1 && x === door))
          cells.push({ x: instance.x + x, y: instance.y + y });
  return cells;
}

export function createBuildingInstanceId(): string {
  return `building_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}
