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
  folderPath?: string;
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
  /** Rectangles painted into the plan. Joining rectangles leaves their common edge open. */
  footprint?: (BuildingArea & { height?: number })[];
  /** Clear wall height above this floor, in tiles. */
  height?: number;
}

export interface BuildingArea {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export type CompassSide = 'north' | 'south' | 'east' | 'west';

/** A roof over one block. A gable's ridge runs along `ridge`; `rise` is the ridge height above the wall head. */
export type BlockRoof =
  | { kind: 'flat' }
  | { kind: 'gable'; ridge: 'x' | 'y'; rise: number }
  | { kind: 'hip'; rise: number };

/** A box of the exterior, in exterior tiles. Blocks merge into one shell. */
export interface BuildingBlock extends BuildingArea {
  id: string;
  storeys: number;
  /** Wall head in exterior tiles. Without it, the kit's storey height times `storeys`. */
  height?: number;
  roof: BlockRoof;
  /** Inclusive tile range sampled from an archetype. The block's west edge stays anchored. */
  widthRange?: [number, number];
}

/** An open area cut through every block it overlaps, such as a courtyard. */
export interface BuildingHole extends BuildingArea {
  id: string;
}

/** The exterior's shape: blocks, the holes cut through them, the entrance and pinned windows. */
export interface BuildingMassing {
  blocks: BuildingBlock[];
  holes?: BuildingHole[];
  /** The map-facing threshold of the ground floor door with the same ID. */
  entrance: { id: string; x: number; y: number; side: CompassSide };
  windows?: { id: string; x: number; y: number; side: CompassSide; size: WindowSize; bottom: number }[];
}

export type BuildingRoofKind = 'side-gable' | 'front-gable' | 'cross-gable' | 'flat';

/** Ground-floor room projecting east of the main plan. Offset and span run south from its north edge. */
export interface BuildingWing {
  offset: number;
  span: number;
  projection: number;
  passage: number;
  room: string;
  floor: string;
}

export interface Courtyard {
  x: number;
  y: number;
  width: number;
  depth: number;
}

/** A hipped entrance tower projecting from the nave's south wall. */
export interface BuildingTower {
  width: number;
  depth: number;
  levels: number;
  roofMaterial?: string;
  roofPitch?: number;
}

/**
 * A building: its floors' plans on one grid of `width × depth` cells (outer walls included), its roof and chimney. The
 * 3D shell uses the same tile dimensions as the plan.
 */
export interface Building {
  formatVersion: 1;
  id: string;
  name: string;
  /** The kit it is built from; empty until one is chosen. */
  kit: string;
  width: number;
  depth: number;
  floors: BuildingFloor[];
  massing?: BuildingMassing;
  wing?: BuildingWing;
  courtyards?: Courtyard[];
  tower?: BuildingTower;
  /** The column of the plan the chimney rises from. */
  chimney?: { column: number };
  roof: { kind: BuildingRoofKind; material?: string };
  /** The map that is this building's interior. */
  interiorMapId?: string;
  folderPath?: string;
}
