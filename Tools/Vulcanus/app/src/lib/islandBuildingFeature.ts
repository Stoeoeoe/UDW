import type { Building } from '../types/building';
import { footprintCells } from './buildings/mapPlacement';
import { condition } from './islandConstraints';
import { registerIslandFeature } from './islandFeatureModule';
import { tileIndex } from './islandGeography';
import type { Tile } from './islandPlanningModel';

/** Tiles of ground kept level and clear around a building. */
export const BuildingMargin = 1;

/**
 * A building as the planner places it, in island tiles (y runs north) from its door: the tiles its footprint covers
 * and the step from the door to the tile before it.
 */
export interface IslandBuildingShape {
  cells: Tile[];
  front: Tile;
}

/** Whether islands can place the building: it has a massing and no interior map, which may be placed only once. */
export function isIslandBuilding(building: Building): boolean {
  return !!building.massing && !building.interiorMapId;
}

// Map rows count down from the north; island tiles count up.
const sideSteps = {
  north: { x: 0, y: 1 },
  south: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  west: { x: -1, y: 0 },
};

export function islandBuildingShape(building: Building): IslandBuildingShape {
  if (!isIslandBuilding(building))
    throw new Error(`${building.name} needs a massing and no interior map to stand on an island.`);
  const { entrance } = building.massing!;
  return {
    cells: footprintCells(building).map(({ x, y }) => ({ x: x - entrance.x, y: entrance.y - y })),
    front: sideSteps[entrance.side],
  };
}

export const buildingFeature = registerIslandFeature({
  kind: 'building',
  stage: 'access',
  providesLandAccess: true,
  plan({ id, definition }, { width, height, inside, free, random, buildingShape }) {
    const { cells, front } = buildingShape(definition);
    const sites = random(`building/${id}`);
    const reach = Math.max(...cells.map(({ x, y }) => Math.max(Math.abs(x), Math.abs(y)))) + BuildingMargin + 1;
    for (const door of buildingSites(width, height, reach, sites)) {
      const footprint = cells.map(({ x, y }) => ({ x: door.x + x, y: door.y + y }));
      const area = grow(footprint, BuildingMargin);
      if (!area.every((tile) => inside(tile) && free(tile))) continue;
      const covered = new Set(footprint.map(key));
      const entry = { x: door.x + front.x, y: door.y + front.y };
      return {
        // The building stands on land the island keeps level for it and its margin; trails end before its door.
        requirements: { land: area, water: [], dirt: [] },
        reserve: area,
        level: area,
        landAccess: entry,
        instance: {
          anchor: entry,
          geometry: 'area',
          footprint,
          clearance: area.filter((tile) => !covered.has(key(tile))),
          corridor: [],
          blocksWalking: true,
        },
      };
    }
    return undefined;
  },
  assess({ id }, { width, elevation, slopes, instancesFor }) {
    return instancesFor(id).map(({ footprint, clearance }) => {
      const area = [...footprint, ...clearance];
      const levels = area.map((tile) => elevation?.[tileIndex(tile, width)]);
      const level =
        !elevation ||
        (levels.every((value) => value === levels[0] && value !== undefined && value >= 0) &&
          area.every((tile) => !slopes?.[tileIndex(tile, width)]));
      return condition(
        id,
        'building-level',
        level,
        level ? 'Building stands on level ground.' : 'Building ground is not level.',
      );
    });
  },
});

/** The tiles and every tile within the distance of them, in steps that include diagonals. */
function grow(tiles: Tile[], distance: number): Tile[] {
  const result = new Map<string, Tile>();
  for (const { x, y } of tiles)
    for (let dy = -distance; dy <= distance; dy++)
      for (let dx = -distance; dx <= distance; dx++) result.set(key({ x: x + dx, y: y + dy }), { x: x + dx, y: y + dy });
  return [...result.values()];
}

/** Candidate doors, in random order, kept well inside the map so the island forms around the building. */
function* buildingSites(width: number, height: number, reach: number, random: () => number) {
  const tiles: Tile[] = [];
  const marginX = Math.max(reach, Math.floor(width * 0.2));
  const marginY = Math.max(reach, Math.floor(height * 0.2));
  for (let y = marginY; y < height - marginY; y++)
    for (let x = marginX; x < width - marginX; x++) tiles.push({ x, y });
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  yield* tiles;
}

const key = ({ x, y }: Tile) => `${x},${y}`;
