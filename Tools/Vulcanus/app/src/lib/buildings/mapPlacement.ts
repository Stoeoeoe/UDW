import type { Building, Courtyard } from '../../types/building';
import type { BuildingInstance, Layer, Map as GameMap } from '../../types/schema';
import { insideCourtyard, southEntrance, towerStart } from './plan';
import { exteriorProblems, exteriorTiles } from './exterior';

type Cell = { x: number; y: number };

/** The exterior is two-thirds as wide and half as deep as the interior, in whole map tiles. */
export function exteriorFootprint({ width, depth, exterior }: Pick<Building, 'width' | 'depth' | 'exterior'>) {
  if (exterior) return {
    width: Math.max(0, ...exterior.sections.map((area) => area.x + area.width)),
    depth: Math.max(0, ...exterior.sections.map((area) => area.y + area.depth)),
  };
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

function exteriorSections(building: Building) {
  const core = { x: 0, y: 0, ...exteriorFootprint(building) };
  const wing = compactWing(building);
  const tower = compactTower(building);
  return [core, ...(wing ? [wing] : []), ...(tower ? [tower] : [])];
}

export function compactTower(building: Building) {
  const start = towerStart(building);
  if (start === undefined || !building.tower) return undefined;
  const core = exteriorFootprint(building);
  const { width, depth } = exteriorFootprint(building.tower);
  const center = (start + building.tower.width / 2) * core.width / building.width;
  return { x: Math.round(center - width / 2), y: core.depth, width, depth };
}

export function entranceRow(building: Building) {
  if (building.exterior) return building.exterior.entrance.y;
  const { depth } = exteriorFootprint(building);
  return depth + (compactTower(building)?.depth ?? 0) - 1;
}
export function compactCourtyard(building: Building, court: Courtyard): Courtyard {
  const { width, depth } = exteriorFootprint(building);
  const sx = width / building.width;
  const sy = depth / building.depth;
  const x = Math.ceil(court.x * sx);
  const y = Math.ceil(court.y * sy);
  return { x, y, width: Math.floor((court.x + court.width) * sx) - x,
    depth: Math.floor((court.y + court.depth) * sy) - y };
}

function isCompactCourt(courts: Courtyard[], x: number, y: number) {
  return courts.some((court) => insideCourtyard(court, x, y));
}

export function entranceColumn(building: Building) {
  if (building.exterior) return building.exterior.entrance.x;
  const opening = southEntrance(building);
  if (opening) {
    const tower = compactTower(building);
    if (tower) {
      const center = opening.x + 0.5 - towerStart(building)!;
      return tower.x + Math.floor(center * tower.width / building.tower!.width);
    }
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
    return footprintCells(building).some(({ x, y }) => tile.x === x + instance.x && tile.y === y + instance.y);
  });
}

/** The footprint's north-west cell when the pointer is over the door. */
export function placementOrigin(building: Building, pointer: Cell): Cell {
  const { width } = exteriorFootprint(building);
  return {
    x: pointer.x - (entranceColumn(building) ?? Math.floor(width / 2)),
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
  if (building.exterior) {
    const [problem] = exteriorProblems(building);
    if (problem) return problem;
  }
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
  if (building.exterior) return exteriorTiles(building.exterior);
  const courts = (building.courtyards ?? []).map((court) => compactCourtyard(building, court));
  const cells: Cell[] = [];
  for (const section of exteriorSections(building))
    for (let y = section.y; y < section.y + section.depth; y++)
      for (let x = section.x; x < section.x + section.width; x++)
        if (!isCompactCourt(courts, x, y)) cells.push({ x, y });
  return cells;
}

export function createBuildingInstanceId(): string {
  return `building_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}
