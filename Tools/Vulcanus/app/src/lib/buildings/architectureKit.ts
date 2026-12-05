import { z } from 'zod';
import type { Building, BuildingOpening, WindowSize } from '../../types/building';
import { buildGrid, isFloor, isWall, type Grid } from './grid';
import { floorPlan } from './plan';
import { findRegions, roomsByRegion } from './rooms';

const asset = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  category: z.string(),
  file: z.string().regex(/^[a-z0-9_-]+\/[a-z0-9_.-]+$/),
});
const xyz = z.tuple([z.number(), z.number(), z.number()]);
const xy = z.tuple([z.number(), z.number()]);
const manifestSchema = z.object({
  version: z.literal(1),
  pixelsPerTile: z.literal(16),
  unitsPerTile: z.literal(1),
  upAxis: z.literal('Y'),
  geometry: z.array(
    asset.extend({ material: z.string(), sizeTiles: xyz, bounds: z.tuple([xyz, xyz]) }),
  ),
  materials: z.array(
    asset.extend({
      pixels: xy,
      repeatTiles: xy,
      filter: z.literal('nearest'),
      wrap: z.literal('repeat'),
    }),
  ),
  sprites: z.array(
    asset.extend({
      pixels: xy,
      anchorPixels: xy,
      sizeTiles: xy,
      placement: z.enum(['wall', 'billboard']),
      filter: z.literal('nearest'),
    }),
  ),
});

export type ArchitectureManifest = z.infer<typeof manifestSchema>;
export type ArchitectureKit = ArchitectureManifest & { root: string; floors: string[] };

export function parseArchitectureKit(source: string, json: unknown): ArchitectureKit {
  const manifest = manifestSchema.parse(json);
  for (const entries of [manifest.geometry, manifest.materials, manifest.sprites]) {
    if (new Set(entries.map(({ id }) => id)).size !== entries.length)
      throw new Error('The kit has duplicate asset IDs.');
  }
  for (const piece of manifest.geometry) {
    if (!manifest.materials.some(({ id }) => id === piece.material))
      throw new Error(`Piece ${piece.id} references unknown material ${piece.material}.`);
  }
  const floors = manifest.materials
    .filter(({ category }) => category === 'floor')
    .map(({ id }) => id);
  if (!floors.length) throw new Error('The kit needs a floor material.');
  return { ...manifest, root: source.slice(0, source.lastIndexOf('/') + 1), floors };
}

export const isKitManifestPath = (source: string) => /\.json$/i.test(source);

export interface ShellPiece {
  id: string;
  material?: string;
  /** Coordinates in glTF axes, with the ground origin at the south-west footprint corner. */
  position: [number, number, number];
  turn?: number;
  scale?: [number, number, number];
  /** A fitted gable cap above the stock wall bays, expressed as base width and ridge rise. */
  gable?: [number, number];
  roof?: true;
}

const shellIds = ['floor_slab', 'exterior_wall', 'gable_roof'] as const;
const windowSizes: Record<WindowSize, { width: number; bottom: number; top: number }> = {
  small: { width: 0.5, bottom: 1.45, top: 2.05 },
  medium: { width: 0.85, bottom: 1.15, top: 2.15 },
  large: { width: 1.2, bottom: 0.85, top: 2.3 },
};

function exteriorSide(grid: Grid, { x, y }: BuildingOpening) {
  if (y === 0) return 'north';
  if (y === grid.depth - 1) return 'south';
  if (x === 0) return 'west';
  if (x === grid.width - 1) return 'east';
}

function interiorDoorTurn(grid: Grid, x: number, y: number) {
  const alongX = isFloor(grid, x, y - 1) && isFloor(grid, x, y + 1);
  const alongY = isFloor(grid, x - 1, y) && isFloor(grid, x + 1, y);
  return alongX === alongY ? undefined : alongX ? 0 : 1;
}

function openingSpan(opening: BuildingOpening, center: number, interior = false) {
  const profile =
    opening.kind === 'window'
      ? windowSizes[opening.size]
      : { width: interior ? 0.85 : 1.2, bottom: 0, top: 2.2 };
  return {
    id: opening.id,
    start: center - profile.width / 2,
    end: center + profile.width / 2,
    bottom: profile.bottom,
    top: profile.top,
  };
}

function exteriorOpenings(
  grid: Grid,
  openings: BuildingOpening[],
  side: ReturnType<typeof exteriorSide>,
) {
  return openings
    .filter((opening) => exteriorSide(grid, opening) === side)
    .map((opening) =>
      openingSpan(opening, (side === 'east' || side === 'west' ? opening.y : opening.x) + 0.5),
    )
    .sort((a, b) => a.start - b.start);
}

export function architecturePlanProblems(building: Building, kit: ArchitectureKit): string[] {
  const errors = shellIds
    .filter((id) => !kit.geometry.some((piece) => piece.id === id))
    .map((id) => `The kit is missing ${id}.`);
  const floor = building.floors[0];
  if (building.floors.length !== 1 || floor.stairsUp)
    return [...errors, 'The 3D preview supports one floor without stairs.'];
  if (building.roof.kind !== 'front-gable' || building.chimney)
    errors.push('The 3D house needs a front gable and no chimney.');
  if (floor.innerWalls.length && !kit.geometry.some(({ id }) => id === 'interior_wall'))
    errors.push('The kit is missing interior_wall.');
  const plan = floorPlan(building, 0);
  const grid = buildGrid(plan);
  const regions = findRegions(grid);
  const { roomsIn } = roomsByRegion(plan, regions);
  if (
    !roomsIn.length ||
    roomsIn.some((rooms) => rooms.length !== 1) ||
    roomsIn.flat().length !== floor.rooms.length
  )
    errors.push('Place one room label in each floor area.');

  const exteriorDoors = floor.openings.filter(
    (opening) => opening.kind === 'door' && exteriorSide(grid, opening),
  );
  if (exteriorDoors.length !== 1 || exteriorSide(grid, exteriorDoors[0]) !== 'south')
    errors.push('The 3D house needs one entrance in the south wall.');

  const wallHeight = kit.geometry.find(({ id }) => id === 'exterior_wall')?.sizeTiles[1];
  const occupiedOpenings = new Set<string>();
  for (const opening of floor.openings) {
    const { x, y } = opening;
    const side = exteriorSide(grid, opening);
    const cell = `${x},${y}`;
    if (occupiedOpenings.has(cell))
      errors.push(`Multiple openings use the wall cell (${x}, ${y}).`);
    occupiedOpenings.add(cell);
    if (
      !isWall(grid, x, y) ||
      ((x === 0 || x === grid.width - 1) && (y === 0 || y === grid.depth - 1))
    )
      errors.push(`Opening ${opening.id} needs a wall cell away from corners.`);
    else if (!side && (opening.kind !== 'door' || interiorDoorTurn(grid, x, y) === undefined))
      errors.push(
        `Opening ${opening.id} needs a straight wall between two rooms for a door or an exterior wall for a window.`,
      );
    if (wallHeight !== undefined && openingSpan(opening, 0).top >= wallHeight)
      errors.push(`Opening ${opening.id} is too tall for the kit walls.`);
  }
  for (const side of ['north', 'south', 'east', 'west'] as const) {
    const openings = exteriorOpenings(grid, floor.openings, side);
    for (let index = 1; index < openings.length; index++)
      if (openings[index].start < openings[index - 1].end)
        errors.push(
          `Openings ${openings[index - 1].id} and ${openings[index].id} overlap on the ${side} wall.`,
        );
  }
  return errors;
}

/** Fits the kit's solid pieces around the rooms and openings of a ground-floor plan. */
export function assembleArchitectureShell(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const problems = architecturePlanProblems(building, kit);
  if (problems.length) throw new Error(problems.join(' '));
  const { width, depth } = building;
  const floor = floorPlan(building, 0);
  const grid = buildGrid(floor);
  const regions = findRegions(grid);
  const { roomsIn } = roomsByRegion(floor, regions);
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = size('floor_slab');
  const [, wallHeight, wallThickness] = size('exterior_wall');
  const [roofWidth, , roofDepth] = size('gable_roof');
  const halfWall = wallThickness / 2;
  const pieces: ShellPiece[] = [];
  const slab = (x: number, y: number, width: number, length: number, material: string) =>
    pieces.push({
      id: 'floor_slab',
      material,
      position: [x + width / 2, -slabHeight, y + length / 2 - depth],
      scale: [width / slabWidth, 1, length / slabDepth],
    });
  const baseFloor = floor.rooms[0].floor;
  if (floor.rooms.every((room) => room.floor === baseFloor)) slab(0, 0, width, depth, baseFloor);
  else {
    for (const [y, row] of regions.regionAt.entries()) {
      const materialAt = (x: number) => (row[x] === -1 ? baseFloor : roomsIn[row[x]][0].floor);
      for (let x = 0; x < width;) {
        const material = materialAt(x);
        let end = x + 1;
        while (end < width && materialAt(end) === material) end++;
        slab(x, y, end - x, 1, material);
        x = end;
      }
    }
  }

  const wall = (
    id: string,
    turn: number,
    across: number,
    start: number,
    end: number,
    thickness: number,
    openings: ReturnType<typeof exteriorOpenings>,
  ) => {
    const [sourceWidth, sourceHeight, sourceDepth] = size(id);
    const panel = (left: number, right: number, bottom: number, top: number) => {
      if (right <= left || top <= bottom) return;
      const center = (left + right) / 2;
      pieces.push({
        id,
        position: turn ? [across, bottom, center - depth] : [center, bottom, across - depth],
        turn,
        scale: [
          (right - left) / sourceWidth,
          (top - bottom) / sourceHeight,
          thickness / sourceDepth,
        ],
      });
    };
    let cursor = start;
    for (const opening of openings) {
      panel(cursor, opening.start, 0, wallHeight);
      panel(opening.start, opening.end, 0, opening.bottom);
      panel(opening.start, opening.end, opening.top, wallHeight);
      cursor = opening.end;
    }
    panel(cursor, end, 0, wallHeight);
  };
  for (const side of ['north', 'south', 'west', 'east'] as const) {
    const turn = side === 'west' || side === 'east' ? 1 : 0;
    const across =
      side === 'north' || side === 'west' ? halfWall : (turn ? width : depth) - halfWall;
    wall(
      'exterior_wall',
      turn,
      across,
      turn ? wallThickness : 0,
      turn ? depth - wallThickness : width,
      wallThickness,
      exteriorOpenings(grid, floor.openings, side),
    );
  }

  const interiorDoors = new Map(
    floor.openings
      .filter((opening) => opening.kind === 'door' && !exteriorSide(grid, opening))
      .map((opening) => [`${opening.x},${opening.y}`, opening]),
  );
  for (let y = 1; y < depth - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      if (!isWall(grid, x, y)) continue;
      const door = interiorDoors.get(`${x},${y}`);
      const turn = door ? interiorDoorTurn(grid, x, y)! : 0;
      // Edge cells extend to meet the thinner exterior walls.
      const left = x === 1 ? wallThickness : x;
      const right = x === width - 2 ? width - wallThickness : x + 1;
      const top = y === 1 ? wallThickness : y;
      const bottom = y === depth - 2 ? depth - wallThickness : y + 1;
      const from = turn ? top : left;
      const to = turn ? bottom : right;
      const near = turn ? left : top;
      const far = turn ? right : bottom;
      const openings = door ? [openingSpan(door, (turn ? y : x) + 0.5, true)] : [];
      wall('interior_wall', turn, (near + far) / 2, from, to, far - near, openings);
    }

  // The supplied roof has a 0.2-tile overhang at each edge of its four-tile prototype shell.
  pieces.push({
    id: 'gable_roof',
    roof: true,
    position: [width / 2, wallHeight, -depth / 2],
    scale: [(width + 0.4) / roofWidth, 1, (depth + 0.4) / roofDepth],
  });
  // The fixed gable wall includes a full solid wall below it. Fill only the space between
  // the wall bays and the roof so it cannot cover the entrance.
  const plaster = kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  for (const z of [-0.001, -depth + 0.001])
    pieces.push({
      id: 'exterior_wall',
      roof: true,
      material: plaster,
      position: [width / 2, wallHeight, z],
      gable: [width, 1.3],
    });
  return pieces;
}
