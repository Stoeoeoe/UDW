import { condition, distance } from './islandConstraints';
import { registerIslandFeature } from './islandFeatureModule';
import { isMapEdge, tileIndex } from './islandGeography';
import { isCliffShore } from './islandRelief';
import type { Tile } from './islandPlanningModel';

const bearings = {
  south: { x: 0, y: -1 },
  west: { x: -1, y: 0 },
  north: { x: 0, y: 1 },
  east: { x: 1, y: 0 },
};
const directions = Object.values(bearings);

export const beachFeature = registerIslandFeature({
  kind: 'beach',
  stage: 'access',
  providesLandAccess: true,
  plan({ id, placement }, { width, height, inside, random }) {
    const landingRandom = random(id);
    const facing = placement.facing
      ? bearings[placement.facing]
      : directions[Math.floor(landingRandom() * directions.length)];
    const horizontal = facing.x !== 0;
    const span = horizontal ? height : width;
    const depth = horizontal ? width : height;
    const across = Math.floor(span * (0.36 + landingRandom() * 0.28));
    const inset = Math.max(placement.approach, Math.floor(depth * (0.17 + landingRandom() * 0.1)));
    const along = facing.x + facing.y < 0 ? inset : depth - 1 - inset;
    const shore = placement.landAccess ?? {
      x: horizontal ? along : across,
      y: horizontal ? across : along,
    };
    const boat = { x: shore.x + facing.x, y: shore.y + facing.y };
    const land: Tile[] = [];
    const water: Tile[] = [];
    for (let column = 0; column < placement.width; column++) {
      const offset = column - Math.floor(placement.width / 2);
      const x = shore.x + (horizontal ? 0 : offset);
      const y = shore.y + (horizontal ? offset : 0);
      land.push({ x, y }, { x: x - facing.x, y: y - facing.y });
      for (let step = 1; step <= placement.approach; step++)
        water.push({ x: x + facing.x * step, y: y + facing.y * step });
    }
    if (
      !land.every(inside) ||
      !water.every(({ x, y }) => x >= 0 && x < width && y >= 0 && y < height)
    )
      return;

    return {
      requirements: { land, water, dirt: [] },
      connection: { from: boat, to: 'open-water', surface: 'water', width: 1 },
      reserve: land,
      landAccess: shore,
      instance: {
        anchor: shore,
        boat,
        geometry: 'area',
        footprint: [],
        clearance: land,
        corridor: water,
        blocksWalking: false,
      },
    };
  },
  assess(
    { id, placement },
    { width, height, instancesFor, navigableWaterFrom, reachableFrom, elevation },
  ) {
    const facing = placement.facing && bearings[placement.facing];
    return instancesFor(id).map(({ boat, anchor }) =>
      condition(
        id,
        'boat-access',
        boat !== undefined &&
          distance(anchor, boat) === 1 &&
          (elevation === undefined || !isCliffShore(elevation[tileIndex(anchor, width)])) &&
          (!facing || (boat.x === anchor.x + facing.x && boat.y === anchor.y + facing.y)) &&
          [...navigableWaterFrom(boat)].some((cell) =>
            isMapEdge({ x: cell % width, y: Math.floor(cell / width) }, width, height),
          ) &&
          reachableFrom(anchor).has(tileIndex(anchor, width)),
        'Boat access reaches the outer sea and meets walkable land at a low shore.',
      ),
    );
  },
});
