import {
  connectedLand,
  generateSandbank,
  sandbankHeight,
  sandbankIndex,
  sandbankValidationError,
  sandbankWidth,
  type Sandbank,
  type SandbankRecipe,
} from './sandbank';
import { forestValidationError, generateIslandTrees } from './islandForest';

export const islandArchetypes = {
  'base:sandbank': { label: 'Sandbank', walkingLevel: 1, heightShade: 255 },
  'base:fly_in': { label: 'Fly-in Island', walkingLevel: 2, heightShade: 85 },
  'base:forested_island': { label: 'Small Forested Island', walkingLevel: 1, heightShade: 255 },
} as const;

export type IslandArchetype = keyof typeof islandArchetypes;
export type IslandTerrain = Sandbank & { archetype: IslandArchetype; trees: Sandbank['arrival'][] };

export function isIslandArchetype(value: unknown): value is IslandArchetype {
  return typeof value === 'string' && Object.hasOwn(islandArchetypes, value);
}

export function generateIsland(archetype: IslandArchetype, recipe: SandbankRecipe): IslandTerrain {
  const island: IslandTerrain = { ...generateSandbank(recipe), archetype, trees: [] };
  if (archetype === 'base:forested_island') island.trees = generateIslandTrees(island);
  if (archetype !== 'base:fly_in') return island;

  // Land starts two levels above water all along the coast. The south-facing shelf is the landing area.
  const { levels, arrival } = island;
  const walkingLevel = islandArchetypes[archetype].walkingLevel;
  let walkableCells = 0;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] === 0) continue;
    levels[i] = walkingLevel;
    walkableCells++;
  }
  arrival.y++;

  // Raise the northern rim where losing a cell leaves the landing shelf connected.
  for (let x = 1; x < sandbankWidth - 1; x++) {
    for (let y = sandbankHeight - 2; y > sandbankHeight / 2; y--) {
      const index = sandbankIndex(x, y);
      if (levels[index] !== walkingLevel) continue;
      levels[index]++;
      if (connectedLand(levels, arrival, walkingLevel).size === walkableCells - 1) walkableCells--;
      else levels[index] = walkingLevel;
      break;
    }
  }

  return island;
}

export function islandValidationError(island: IslandTerrain): string | undefined {
  if (island.archetype !== 'base:forested_island' && island.trees.length) {
    return 'Tree placement is available on forested islands.';
  }
  if (island.archetype === 'base:sandbank') return sandbankValidationError(island);
  if (island.archetype === 'base:forested_island') {
    return sandbankValidationError(island) ?? forestValidationError(island, island.trees);
  }

  const { levels, arrival } = island;
  const walkingLevel = islandArchetypes[island.archetype].walkingLevel;
  if (
    !Number.isInteger(arrival.x) ||
    !Number.isInteger(arrival.y) ||
    arrival.x < 1 ||
    arrival.x >= sandbankWidth - 1 ||
    arrival.y < 1 ||
    arrival.y >= sandbankHeight - 1 ||
    levels[sandbankIndex(arrival.x, arrival.y)] !== walkingLevel
  ) {
    return 'Place the flight arrival on the landing shelf.';
  }

  let walkableCells = 0;
  for (let x = 0; x < sandbankWidth; x++) {
    let highestProjectedRow = -1;
    for (let y = 0; y < sandbankHeight; y++) {
      const level = levels[sandbankIndex(x, y)];
      if (level === 0) continue;
      if (x === 0 || x === sandbankWidth - 1 || y === 0 || y === sandbankHeight - 1) {
        return 'Leave one cell of water at the map edge.';
      }
      if (level !== walkingLevel && level !== walkingLevel + 1) {
        return 'A fly-in coast needs a cliff between every land cell and the water.';
      }
      const projectedRow = y + level;
      if (level === walkingLevel) {
        if (projectedRow <= highestProjectedRow)
          return 'A ridge hides part of the landing shelf from the PixelWorld camera.';
        walkableCells++;
      }
      highestProjectedRow = Math.max(highestProjectedRow, projectedRow);
    }
  }
  if (connectedLand(levels, arrival, walkingLevel).size !== walkableCells) {
    return 'Connect the entire landing shelf to the flight arrival by shared edges.';
  }
}
