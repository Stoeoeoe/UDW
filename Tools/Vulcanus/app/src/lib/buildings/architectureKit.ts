import { z } from 'zod';
import type { Building } from '../../types/building';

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
}

const shellIds = ['floor_slab', 'exterior_wall', 'doorway', 'gable_roof'] as const;

export function doorwayFits(kit: ArchitectureKit, width: number, column: number) {
  const bay = kit.geometry.find(({ id }) => id === 'doorway');
  if (!bay) return false;
  const center = column + 0.5;
  return center - bay.sizeTiles[0] / 2 >= 0 && center + bay.sizeTiles[0] / 2 <= width;
}

export function architecturePlanProblems(building: Building, kit: ArchitectureKit): string[] {
  const errors = shellIds
    .filter((id) => !kit.geometry.some((piece) => piece.id === id))
    .map((id) => `The kit is missing ${id}.`);
  const floor = building.floors[0];
  if (
    building.floors.length !== 1 ||
    floor?.rooms.length !== 1 ||
    floor.innerWalls.length ||
    floor.stairsUp
  )
    errors.push('This kit preview needs one floor with one room and no interior walls or stairs.');
  if (building.roof.kind !== 'front-gable' || building.chimney)
    errors.push('The 3D house needs a front gable and no chimney.');
  const door = floor?.openings[0];
  if (floor?.openings.length !== 1 || door?.kind !== 'door' || door.y !== building.depth - 1)
    errors.push('This kit preview needs one entrance in the south wall.');
  else if (!doorwayFits(kit, building.width, door.x))
    errors.push('Move the entrance so its full doorway bay fits between the side walls.');
  return errors;
}

/** Fits the supplied straight bays to one rectangular plan. Door geometry keeps its authored width. */
export function assembleArchitectureShell(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const problems = architecturePlanProblems(building, kit);
  if (problems.length) throw new Error(problems.join(' '));
  const { width, depth } = building;
  const floor = building.floors[0];
  const doorX = floor.openings[0].x + 0.5;
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = size('floor_slab');
  const [wallWidth, wallHeight, wallThickness] = size('exterior_wall');
  const [doorWidth] = size('doorway');
  const [roofWidth, , roofDepth] = size('gable_roof');
  const halfWall = wallThickness / 2;
  const pieces: ShellPiece[] = [
    {
      id: 'floor_slab',
      material: floor.rooms[0].floor,
      position: [width / 2, -slabHeight, -depth / 2],
      scale: [width / slabWidth, 1, depth / slabDepth],
    },
    { id: 'doorway', position: [doorX, 0, -halfWall] },
  ];
  const wall = (start: number, end: number, z: number) => {
    if (end > start)
      pieces.push({
        id: 'exterior_wall',
        position: [(start + end) / 2, 0, z],
        scale: [(end - start) / wallWidth, 1, 1],
      });
  };
  wall(0, doorX - doorWidth / 2, -halfWall);
  wall(doorX + doorWidth / 2, width, -halfWall);
  wall(0, width, -depth + halfWall);
  for (const x of [halfWall, width - halfWall])
    pieces.push({
      id: 'exterior_wall',
      position: [x, 0, -depth / 2],
      turn: 1,
      scale: [(depth - 2 * wallThickness) / wallWidth, 1, 1],
    });

  // The supplied roof has a 0.2-tile overhang at each edge of its four-tile prototype shell.
  pieces.push({
    id: 'gable_roof',
    position: [width / 2, wallHeight, -depth / 2],
    scale: [(width + 0.4) / roofWidth, 1, (depth + 0.4) / roofDepth],
  });
  // The fixed gable wall includes a full solid wall below it. Fill only the space between
  // the wall bays and the roof so it cannot cover the entrance.
  const plaster = kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  for (const z of [-0.001, -depth + 0.001])
    pieces.push({
      id: 'exterior_wall',
      material: plaster,
      position: [width / 2, wallHeight, z],
      gable: [width, 1.3],
    });
  return pieces;
}
