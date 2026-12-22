import type { KitAppearance } from '../lib/buildings/kitAppearance';

/**
 * Buildings and the kits they are built from. See docs/building-editor.md for the rules that turn a building into its
 * exterior and interior.
 */

/** A project resource that points to a modular 3D kit manifest. */
export interface BuildingKit {
  formatVersion: 1;
  id: string;
  name: string;
  /** Project-relative path of the 3D kit manifest. */
  source: string;
  appearance?: KitAppearance;
  /** The kinds of room a plan room can be, and how a bake furnishes each. */
  roomKinds?: RoomKind[];
  folderPath?: string;
}

/**
 * Places `count` objects tagged `tag`, chosen at random; each object's own furnishing says where it stands. Objects
 * sharing a tag with the room or one of its areas are tried first, and one sharing an area's tag stands in that area.
 */
export interface FurnishingRule {
  id: string;
  tag: string;
  /** The fewest and most to place. */
  count: [number, number];
  /** Places `count` again for every this many floor tiles of the room, so larger rooms get more. */
  perTiles?: number;
  /** Places `count` again for every this many tiles of the room's north wall, for things hung on it. */
  perWall?: number;
  /** Caps successful placements by this rule across all eligible rooms on one floor. */
  maxPerFloor?: number;
  /** Caps successful placements by this rule across all floors of this building. */
  maxPerBuilding?: number;
  /** Each object keeps away from what already stands in the room, instead of joining it. */
  spread?: boolean;
  /** Only in rooms with this tag, or within their areas with it. */
  onlyIn?: string;
  /** Keeps each object close to what already stands or lies in the room with this tag, such as sacks near the oven. */
  near?: string;
}

export interface RoomKind {
  id: string;
  name: string;
  /** Applied in order; earlier rules take their places first. */
  rules: FurnishingRule[];
}

/** A straight run of wall cells inside the outer walls. */
export interface BuildingInnerWall {
  x: number;
  y: number;
  direction: 'east' | 'south';
  length: number;
}

/** A room: the floor region containing the cell `at`. */
export interface BuildingRoom {
  id: string;
  at: { x: number; y: number };
  name: string;
  /** ID of a floor material in the kit. */
  floor: string;
  /** ID of a kit material lining the inside of the room's north wall; without one the kit's wall shows. */
  wall?: string;
  /** ID of one of the kit's room kinds; a bake furnishes the room by its rules. */
  kind?: string;
  /** Steer the furnishing: objects with these tags are preferred, and rules only for them apply. */
  tags?: string[];
}

/** A rectangle of a floor whose tags steer the furnishing of the room cells inside it. */
export interface TaggedArea extends BuildingArea {
  id: string;
  tags: string[];
}

export type WindowSize = 'small' | 'medium' | 'large';

/** A door, or a window of a size: small is a slit, medium two tiles tall, large as tall as the wall allows. */
export type BuildingOpening =
  | { id: string; kind: 'door'; x: number; y: number }
  | { id: string; kind: 'window'; size: WindowSize; x: number; y: number };

/**
 * One floor's plan on the building's grid: inner walls, rooms, doors and windows, and the stairs up to the floor
 * above. The first floor is the ground floor.
 */
export interface BuildingFloor {
  innerWalls: BuildingInnerWall[];
  rooms: BuildingRoom[];
  openings: BuildingOpening[];
  /** The southern start cell of a two-cell stair rising north, with a landing at its head. */
  stairsUp?: { x: number; y: number };
  /**
   * Rectangles painted into the plan, outer walls included. Joining rectangles leaves their common edge open. The
   * footprints of all floors together size the building's plan.
   */
  footprint: (BuildingArea & { height?: number })[];
  /** Clear wall height above this floor, in tiles. */
  height?: number;
  /** Parts of rooms furnished with their own tags, such as a corner for fish in a storeroom. */
  areas?: TaggedArea[];
}

export interface BuildingArea {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export type CompassSide = 'north' | 'south' | 'east' | 'west';

/** A roof over one block. A gable's ridge runs along `ridge`; `rise` is the roof's height above the wall head. */
export type BlockRoof =
  | { kind: 'flat' }
  | { kind: 'gable'; ridge: 'x' | 'y'; rise: number }
  | { kind: 'hip'; rise: number }
  /** A lean-to falling towards `side`, where its eave is. */
  | { kind: 'shed'; side: CompassSide; rise: number };

/** A box of the exterior, in exterior tiles. Blocks merge into one shell. */
export interface BuildingBlock extends BuildingArea {
  id: string;
  storeys: number;
  /** Wall head in exterior tiles. Without it, the kit's storey height times `storeys`. */
  height?: number;
  roof: BlockRoof;
  /** Inclusive tile range sampled from an archetype. The block's west edge stays anchored. */
  widthRange?: [number, number];
  /** The feature this block was stamped from; it moves and goes with it. */
  feature?: string;
}

/** An open area cut through every block it overlaps, such as a courtyard. */
export interface BuildingHole extends BuildingArea {
  id: string;
}

/**
 * A free-standing wall, such as round a yard, standing through the middle of a row of tiles. It runs straight between
 * its points, back to the first when `closed`. A gate leaves its tile open.
 */
export interface CompoundWall {
  id: string;
  points: { x: number; y: number }[];
  closed?: boolean;
  /** The kit fence style ID. Omit for the kit's solid compound wall. */
  fence?: string;
  /** In exterior tiles. Without it, use the style's height. */
  height?: number;
  gates?: { x: number; y: number }[];
}

/** The exterior's shape: blocks, the holes cut through them, the entrance and pinned windows. */
export interface BuildingMassing {
  blocks: BuildingBlock[];
  holes?: BuildingHole[];
  /** The map-facing threshold of the ground floor door with the same ID. */
  entrance: { id: string; x: number; y: number; side: CompassSide; open?: boolean };
  /**
   * Placed kit modules, such as a belfry. Each was stamped into a block and windows that carry its ID in `feature`;
   * placing it again, or moving it, stamps them anew. An open module stamps neither, so it may stand between tiles.
   */
  features?: { id: string; module: string; x: number; y: number }[];
  /** Free-standing walls between and round the blocks. */
  walls?: CompoundWall[];
  /** Further outside ends of ground floor doors with the same IDs, such as a door onto a hole's court. */
  doors?: { id: string; x: number; y: number; side: CompassSide }[];
  /**
   * Windows on wall faces. With `halfStep`, a window sits half a tile further along its wall (east on a north or south
   * wall, south on an east or west wall), centred on the line to the next tile.
   */
  windows?: { id: string; x: number; y: number; side: CompassSide; size: WindowSize; bottom: number; halfStep?: boolean;
    feature?: string }[];
}

export interface Courtyard {
  x: number;
  y: number;
  width: number;
  depth: number;
}

/**
 * A building: its floors' plans on one grid, as large as their footprints together (outer walls included), and the
 * massing blocks that build its compact exterior.
 */
export interface Building {
  formatVersion: 1;
  id: string;
  name: string;
  /** The kit it is built from; empty until one is chosen. */
  kit: string;
  floors: BuildingFloor[];
  massing?: BuildingMassing;
  courtyards?: Courtyard[];
  roof: { material?: string };
  /** The map that is this building's interior. */
  interiorMapId?: string;
  /** Picks among the ways the rooms can be furnished; another seed furnishes them another way. */
  furnishingSeed?: number;
  /** Tags every room has for furnishing, such as `fish` for a fisher's house. */
  tags?: string[];
  folderPath?: string;
}
