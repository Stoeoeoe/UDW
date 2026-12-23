import type { TilesetObjectTile } from './schema';

/**
 * A reusable map object (objects/*.object.json): tiles from one tileset, placed on a map's object layer as one
 * depth-sorted piece. Collision and sorting come from the tileset's tiles. Description and tags are for finding
 * and organizing objects in Vulcanus. See Schemas/object.schema.json.
 */
export interface ObjectDefinition {
  formatVersion: 1;
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  tilesetId: string;
  /** Offsets from the object's top-left cell. */
  tiles: TilesetObjectTile[];
  /** How an interior bake stands the object in a room. */
  furnishing?: ObjectFurnishing;
  /** A local light, such as a lantern's flame, that shows as it gets dark. */
  light?: ObjectLight;
  /** Maximum whole-pixel tip bend for baked vegetation. */
  windPixels?: number;
  folderPath?: string;
}

/**
 * One light on the object. `x`, `y` is the flame in pixels from the object's top-left; the game stands the object
 * upright on its bottom edge, so the point's height above that edge is the light's height above the ground.
 * `color` is #rrggbb; `radius` in tiles reaches the light's outer ring, with full strength within half of it.
 */
export interface ObjectLight {
  x: number;
  y: number;
  color: string;
  radius: number;
}

/** What a new light starts with: warm, with a radius of 3 tiles. */
export const DEFAULT_LIGHT_COLOR = '#ffbf73';
export const DEFAULT_LIGHT_RADIUS = 3;

/**
 * Where the object stands: `back-wall` with its back to the north wall, `back-corner` in a north corner, with its back to the
 * north wall against a west or east wall, `wall` against the north, west or east wall (the south wall is cut away in the view), `corner` where two walls meet, `free` clear
 * of every wall. `wall-hung` hangs on the face of a room's north wall, `hang` pixels above
 * the floor, and takes no floor. `rug` lies flat on open floor and `doormat` inside a door; both lie under everything
 * on whole tiles and take no floor. Without a stance it stands anywhere.
 */
export type ObjectStance = 'back-wall' | 'back-corner' | 'wall' | 'corner' | 'free' | 'wall-hung' | 'rug' | 'doormat';

/** A rectangle of tiles from the object's top-left; it may reach outside the object's own tiles. */
export interface TileArea {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface ObjectFurnishing {
  stance?: ObjectStance;
  /** Floor kept walkable around the object, such as in front of an oven or beside a bed. */
  clearance?: TileArea[];
  /** Places for other objects that come with this one: stools at a table, a candle on a nightstand. */
  slots?: ObjectSlot[];
  /** How often it is chosen against the other objects with the same tag. Default 1. */
  weight?: number;
  /** For `wall-hung`: pixels from the floor up to the object's bottom. Default 0. */
  hang?: number;
}

/**
 * A place for an object tagged `tag`, chosen at random. The chosen object's bottom centre goes on the point `x`, `y`,
 * in pixels from this object's top-left. `beside` stands it on the floor, where it takes its footprint; `on` stands it
 * on this object and draws it over it; `under` lays it flat under this object, on the nearest whole tiles, like a rug.
 */
export interface ObjectSlot {
  id: string;
  tag: string;
  kind: 'beside' | 'on' | 'under';
  x: number;
  y: number;
  /** How likely the slot is filled, from 0 to 1. Default 1. */
  chance?: number;
}
