import type { EditorResource } from './editorResource';

export interface FolderedEditorResource {
  folderPath?: string;
}

export interface NamedEditorResource extends EditorResource, FolderedEditorResource {}

export interface DisplayNamedEditorResource extends FolderedEditorResource {
  id: string;
  displayName: string;
}

export interface KeyedEditorResource extends FolderedEditorResource {
  key: string;
}

export type SchemaEditorResource =
  NamedEditorResource | DisplayNamedEditorResource | KeyedEditorResource;

export function getSchemaResourceId(resource: SchemaEditorResource): string {
  if ('key' in resource) return resource.key;
  return resource.id;
}

export function getSchemaResourceName(resource: SchemaEditorResource): string {
  if ('name' in resource) return resource.name;
  if ('displayName' in resource) return resource.displayName;
  return resource.key;
}

export interface Project {
  /** Namespace for independently stored resources; legacy projects default to base. */
  idPrefix?: string;
  id: string; // Unique identifier (kebab-case)
  version: string; // File format version (starts at 1.0)
  name: string; // Display name
  tileSize: number; // Tile dimensions in pixels (e.g., 16)
  defaultMapWidth: number; // Default new map width in tiles
  defaultMapHeight: number; // Default new map height in tiles
  metadata?: {
    author?: string;
    description?: string;
    created?: string; // ISO date string
    modified?: string; // ISO date string
  };
  // Optional project-level terrain types for autotiling and labeling
  terrainTypes?: { id: string; displayName: string; color: string }[];
  // Project-level item class definitions (templates with extra property schemas)
  itemClasses?: ItemClass[];
  // Project-level emotions, picked from dropdowns such as character portraits
  emotions?: Emotion[];
  // Project-level predefined tags, offered for buildings and rooms
  tags?: ProjectTag[];
  // Default layer definitions for maps
  layerDefinitions?: LayerDefinition[];
  // Project-level entity type definitions
  entityTypes?: EntityType[];
  // Project-level tile metadata definitions shared by every tileset
  tileMetadataDefinitions?: PropertyDefinition[];
  // Project-level location metadata definitions for maps/locations
  locationMetadataDefinitions?: PropertyDefinition[];
  // Optional authoring declarations for persisted GameState.Story values.
  storyValues?: StoryValueDefinition[];
  /** The game's light, shared by every map. */
  gameLight?: import('../lib/gameLight').GameLight;
}

export type LayerType = 'tile' | 'entity' | 'terrain';

export interface LayerDefinition {
  id: string; // Unique identifier
  name: string; // Display name
  type: LayerType; // Layer type (tile or entity)
  color: string; // Hex color for display in layer list
  zIndex: number; // Z-index for rendering order
  icon?: string; // Optional icon identifier (e.g., 'tree', 'building')
  description?: string; // Optional description
}

export interface Tileset extends NamedEditorResource {
  version: number;
  spriteSheet: string; // Relative path to PNG file (from project root or assets)
  columns: number; // Number of columns in sprite sheet
  tileCount: number; // Total number of tiles
  tiles: Record<number, TileDefinition>; // Keyed by tile index (integer)
  wangSets?: WangSet[]; // Modern autotiling logic (Tiled-compatible)
  /** Set on a season twin: the tileset whose tiles this one redraws in {@link season}. */
  baseTilesetId?: string;
  season?: Season;
}

/** A season of the game year; season twin tilesets redraw a base tileset for one. */
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export interface TilesetObjectTile {
  x: number; // Relative tile offset from the object's top-left origin
  y: number; // Relative tile offset from the object's top-left origin
  tileIndex: number;
}

export interface TileDefinition {
  id?: string; // Optional semantic string ID (e.g. "player_spawn")
  spriteIndex?: number; // Optional index into the tileset sprite sheet
  tags?: string[]; // Semantic tags (e.g. ["walkable", "water"])
  collision?: CollisionDefinition;
  properties?: PropertyInstance[];
  terrain?: string; // Optional terrain id referencing a WangColor or terrain set
  probability?: number; // Optional placement probability weight for random tile selection (relative weight)
  // Tile-heights from this tile to the ground contact. Used on Y-sorted layers:
  // depth = worldY + pivotY * tileSize. Default 1 (this tile IS the ground tile).
  // For tiles above the ground (e.g. tree crown 3 rows up): set pivotY = 3 so
  // sort depth = this tile's worldY + 3*tileSize = the actual ground line.
  pivotY?: number;
  // NPC navigation cost, integer 1..100 (lower = preferred). Absent = not set (default cost 2 applies
  // to terrain tiles; other layers do not override). See docs/navigation-cost.md.
  navigationCost?: number;
  // Optional per-corner terrain assignments for corner-based Wang tiles
  // Order: [top-left, top-right, bottom-left, bottom-right]
  terrainCorners?: (string | null)[];
}

export interface CollisionDefinition {
  type: 'none' | 'full' | 'complex';
  shapes?: CollisionShape[]; // Reserved for complex geometry (rects, polygons)
}

export interface CollisionShape {
  id: string;
  type: 'rectangle' | 'polygon' | 'circle';
  points?: [number, number][]; // Local tile coordinates (0.0 to 1.0 or pixels)
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface WangSet {
  id: string;
  name: string;
  type: 'corner' | 'edge' | 'mixed';
  colors: WangColor[];
  tileMappings: Record<number, number[]>; // tileIndex -> [T, TR, R, BR, B, BL, L, TL]
}

export interface WangColor {
  id: number; // 1-indexed (0 is none/neutral)
  name: string;
  color: string; // Hex color for editor visualization
  labelIcon?: string; // Optional placeholder for terrain type
}

export interface PropertyInstance {
  key: string;
  value: PropertyValue;
}

export interface Map extends NamedEditorResource {
  format?: 'indoor' | 'outdoor';
  version: number;
  width: number; // Width in tiles
  height: number; // Height in tiles
  baseTilesetId: string; // Reference to tileset
  tilesetRefs: string[]; // Ordered list of tileset IDs used in this map
  layers: Layer[];
  entities: EntityInstance[];
  locationLinks?: LocationLink[]; // Map transition links (doors, exits, etc.)
  spatialPrimitives?: SpatialPrimitives; // Optional paths/areas/anchors
  relief?: MapRelief; // Ground levels, ramps and ladders edited through the Elevation layer
  /** An interior map's floors, ground floor first. The player sees the floor they stand on. */
  floors?: MapFloor[];
  variations?: Variation[]; // Optional seasonal/contextual variants
  metadata?: MapMetadata;
}

/** Shared location contract on disk for both indoor and outdoor `.vmap` files. */
export interface MapBase extends NamedEditorResource {
  version: number;
  width: number;
  height: number;
  metadata?: MapMetadata;
  anchors: Anchor[];
  triggers: MapTrigger[];
  locationLinks: LocationLink[];
  entities: EntityInstance[];
  variations?: Variation[];
}

/** On-disk 2D tile-layer interior map. */
export interface IndoorMap extends MapBase {
  format: 'indoor';
  baseTilesetId?: string;
  tilesetRefs: string[];
  floors?: MapFloor[];
  layers: Layer[];
  collisions?: MapCollision[];
}

/** On-disk terrain-first outdoor map (no layers[], no zOrder, no tileData, no floors, no collisions[]). */
export interface OutdoorMap extends MapBase {
  format: 'outdoor';
  relief?: MapRelief;
  ground?: GroundWeights;
  water?: WaterData;
  roads?: RoadPath[];
  stamps?: StampInstance[];
  buildings?: BuildingInstance[];
  objects: MapObjectInstance[];
  areas?: Area[];
}

export type StoredMap = IndoorMap | OutdoorMap;

export interface WaterData {
  bodies: WaterBodyDef[];
  mask: WaterMask;
}

/** Outdoor road spline (tile coordinates, y down on disk). */
export interface RoadPath {
  id: string;
  name: string;
  points: [number, number][];
  width: number;
  closed: boolean;
  terrainId: string;
  fadesIn?: boolean;
  fadesOut?: boolean;
  patchy?: boolean;
  tags?: string[];
}

export interface MapFloor {
  id: string;
  name: string;
}

export type RockPieceShape = 'stack' | 'spire' | 'boulder';

export interface RockPiece {
  id: string;
  /** Position in tiles from the south-west corner of the map. */
  x: number;
  y: number;
  /** Base elevation in tiles (world Y). */
  baseY: number;
  shape: RockPieceShape;
  /** Rock type id from terrain palette (e.g. 'base:limestone'). */
  rockTypeId: string;
  /** Approximate base radius in tiles. */
  radius: number;
  /** Height above baseY in tiles. */
  height: number;
  /** Rotation around the vertical axis, in radians. */
  rotation: number;
  /** Deterministic shape seed (integer). */
  seed: number;
}

/**
 * Ground shape for the 3D world, one entry per tile at y * width + x with y = 0 the southern row
 * (the reverse of layer rows). One level is one tile of cliff.
 */
export interface MapRelief {
  moisture?: number[]; // Island bake moisture in 0–1, one per tile
  /**
   * Ground level per cell, at 4×4 cells per tile, row-major from the north-west like the rock heights; negative is water
   * depth. Tile levels come from `tileLevels`. Never changed in place (see `reliefCells`).
   */
  levelCells: number[];
  /** The rock type of the cliffs round each cell's ground, in the same order; '' is the default. Absent: all default. */
  cliffTypes?: string[];
  /** Pull-up ledges on the cliffs round each cell's ground, in the same order. Absent: none marked. */
  cliffLedges?: boolean[];
  slopes: number[]; // 0 flat, 1/2 lower/upper half of a ramp rising north, 3 rises east, 4 rises west
  ladders: { x: number; y: number }[]; // Foot tiles, south of a cliff one level high
  /**
   * Rock height per cell in texels from level 0 (16 per level), at 4×4 cells per tile, row-major from the north-west
   * like the ground weights. A cell is rock where its rock stands above the ground; 0 is no rock. Absent: no rock.
   */
  rockHeights?: number[];
  /** Each cell's rock type id, in the same order; '' where the rock height is 0. With `rockHeights`, always. */
  rockTypes?: string[];
  /**
   * Optional per-cell rock vegetation override at 4×4 cells per tile (row-major from north-west):
   * 0 = cleared (no scrub/plants), 1 = natural (default), 2 = lush (forced vegetation).
   */
  rockVegetation?: number[];
  /** Optional per-map override for the rock type cliffs are drawn as (falls back to terrain palette's cliffRockType). */
  cliffRockType?: string;
  /** Optional ambient atmosphere preset IDs active on this map. */
  atmosphereIds?: string[];
  /** Standalone procedural rock pieces (sea stacks, spires, boulders) baked into rock.* alongside terrain rock. */
  rockPieces?: RockPiece[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Location Links — first-class map transition data
// ─────────────────────────────────────────────────────────────────────────────

export interface LocationLink {
  id: string;
  label?: string;
  // Door requires Interact; open activates on player contact.
  linkType?: 'door' | 'open';
  // Source trigger — references a MapTrigger on this map.
  triggerId: string;
  // Target map id.
  targetMapId: string;
  // Arrival anchor on the target map. Its position/facing define the landing.
  targetAnchorId: string;
  tags?: string[];
}

export interface Layer {
  id: string; // Unique within map
  name: string; // Display name
  kind: LayerKind;
  visible: boolean;
  locked: boolean; // Prevent editing
  opacity: number; // 0.0 to 1.0
  zOrder: number; // Rendering order
  // Sorting layer governs how visual/tile layers are sorted at runtime.
  // 'ground' uses the layer's fixed zOrder; 'above' always renders on top.
  sortingLayer?: SortingLayer;
  /** Each populated tile supplies an indoor floor surface on this layer's floor. */
  floorSurface?: boolean;
  icon?: string; // Optional icon identifier
  // For tile-like layers this holds encoded tile IDs, row-major [y][x]
  data?: (number | null)[][]; // Encoded tile IDs (tiles only)
  // For object layers: the placed objects.
  objectInstances?: MapObjectInstance[];
  // For building layers: the placed buildings.
  buildings?: BuildingInstance[];
  // For stamp layers: tile art placed on the ground.
  stamps?: StampInstance[];

  // For terrain layers: parallel grid storing the terrain ID painted at each cell.
  // Used to re-resolve tile graphics when terrain rules change.
  terrainData?: (string | null)[][];
  // For the main terrain layer of an outdoor map, in place of terrainData: each terrain's weight per tile.
  groundWeights?: GroundWeights;

  // For water layers: the named bodies of water and the pixel mask saying which body each pixel is.
  waterBodies?: WaterBodyDef[];
  waterMask?: WaterMask;

  // For layers that represent entities (entity layers), store instances here
  entities?: EntityInstance[];
  definitionId?: string; // Reference to LayerDefinition (if from project template)
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  /** Optional Outliner group name on outdoor maps. */
  group?: string;
}

/**
 * Hand-drawn water at the project's logical resolution (tileSize pixels per tile), row-major from the
 * top-left. `rle` is a flat list of [value, run, value, run, ...] pairs: value 0 is empty, value n is
 * `waterBodies[n - 1]`. Runs sum to width * height.
 */
export interface WaterMask {
  width: number;
  height: number;
  rle: number[];
}

/** One body of water on a water layer: what it is, how it looks at the shore, and where it flows. */
export interface WaterBodyDef {
  id: string; // Unique within the layer
  name: string;
  waterType: string; // WaterProfile name, e.g. 'Lake_1'
  isFreshwater: boolean; // Watering cans can refill from mostly-water cells
  bankProfile?: string; // Unity BankProfile name; empty means no bank
  flow: FlowStroke[]; // Freehand current hints; none means the profile's uniform current
}

/**
 * A freehand current drawn along the water. The first point is where water enters and the last is where
 * it leaves; the stroke direction guides the current within `width` map pixels of the line.
 */
export interface FlowStroke {
  id: string;
  points: [number, number][]; // Map pixels, in drawing order
  width: number; // Influence radius in map pixels
  speed: number; // Relative speed, 1 is the profile's flow speed
}

export type SortingLayer = 'ground' | 'above';

export interface MapObjectInstance {
  id: string;
  objectId: string; // The placed object (*.object.json)
  x: number; // Pixel X coordinate of the object's top-left origin; may be negative for overhangs
  y: number; // Pixel Y coordinate of the object's top-left origin; may be negative for overhangs
  group?: string; // Optional Outliner group name on outdoor maps
}

/** A building placed on a map: its footprint's north-west cell, in tiles. */
export interface BuildingInstance {
  id: string;
  buildingId: string;
  x: number;
  y: number;
}

/**
 * How much of each terrain covers each cell, from 0 to 255, at 4×4 cells per tile, row-major from the top-left. A
 * cell's weights add up to 255, or to 0 where no terrain covers it. A tile's main terrain covers most of its cells.
 */
export interface GroundWeights {
  materials: { terrainId: string; weights: number[] }[];
}

/** Tile art placed on the ground: a rectangle of tiles from a tileset, its north-west tile on a map tile. */
export interface StampInstance {
  id: string;
  tilesetId: string;
  /** The rectangle in the tileset, in tiles. */
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  /** The map tile under the stamp's north-west tile. */
  x: number;
  y: number;
}

export type LayerKind =
  | 'visual' // Rendered tile layers
  | 'object' // Placed objects
  | 'collision' // Collision data
  | 'navigation' // Combined layer for anchors, triggers, and location links
  | 'metadata' // Data-only, invisible
  | 'entity' // Layer that contains entities (EntityInstance[])
  | 'terrain' // Terrain-painted layer (autotiled)
  | 'water' // Hand-drawn pixel water mask (no tiles)
  | 'elevation' // Map-wide relief stored on the map
  | 'building' // Placed buildings (BuildingInstance[])
  | 'stamp'; // Tile art placed on the ground (StampInstance[])

export type PropertyValue =
  | string
  | number
  | boolean
  | null
  | string[]
  | number[]
  | Record<string, string | number | boolean | null>;

export type PropertyValues = Record<string, PropertyValue>;

export interface EntityInstance {
  id: string; // Unique within map
  typeId: string; // Reference to entity type definition
  position: [number, number]; // Absolute pixel coordinates [x, y]
  rotation?: number; // Degrees, 0-360
  layerId?: string; // Optional: id of the entity layer this instance belongs to
  label?: string; // Optional display label shown on map
  properties: PropertyValues;
  tags?: string[];
  timeScope?: TimeScope;
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  /** Optional Outliner group name on outdoor maps. */
  group?: string;
}

export interface TimeScope {
  startTime: number; // 0.0 to 1.0
  endTime: number; // 0.0 to 1.0 (can wrap, e.g., 0.9 to 0.1)
  seasons?: string[]; // Optional: only visible in these seasons
}

export interface SpatialPrimitives {
  paths?: Path[];
  areas?: Area[];
  anchors?: Anchor[];
  triggers?: MapTrigger[];
  collisions?: MapCollision[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Map Triggers — collision-less zones that fire game events
// ─────────────────────────────────────────────────────────────────────────────

export type TriggerType = 'locationLinkTrigger' | 'cutscene';

export type TriggerShape = 'rectangle' | 'polygon';

export interface MapTrigger {
  id: string;
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  label?: string;
  type: TriggerType;
  cutsceneId?: string;
  shape: TriggerShape;
  // Rectangle: [x, y] origin + width/height via size.  Polygon: list of absolute pixel vertices.
  position: [number, number]; // Pixel coords [x, y] — top-left for rect, first vertex for polygon
  size?: [number, number]; // Pixel [width, height] — only for rectangle shape
  points?: [number, number][]; // Absolute pixel vertices — only for polygon shape
  tags?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Map Collisions — physics collider shapes stored as spatial primitives
// ─────────────────────────────────────────────────────────────────────────────

export type MapCollisionShape = 'rectangle' | 'polygon' | 'circle';

export interface MapCollision {
  id: string;
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  label?: string;
  shape: MapCollisionShape;
  position: [number, number]; // top-left for rect, center for circle, first vertex for polygon
  size?: [number, number]; // rectangle only: [width, height]
  radius?: number; // circle only
  points?: [number, number][]; // polygon only: absolute pixel vertices
  tags?: string[];
}

export interface Path {
  id: string;
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  name: string;
  points: [number, number][]; // Tile coordinates
  closed: boolean; // Connect last to first
  width?: number; // Path width in tiles
  tags: string[];
}

export interface Area {
  id: string;
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  name: string;
  shape: 'rectangle' | 'polygon';
  points: [number, number][]; // Tile coordinates
  priority: number; // Overlapping area resolution
  tags: string[];
}

export interface Anchor {
  id: string;
  /** The floor this belongs to, from the map's floors. Without it, it belongs to every floor. */
  floor?: string;
  name: string;
  position: [number, number]; // Pixel coordinates [x, y]
  facing?: [number, number]; // Normalized facing vector
  rotation?: number; // Degrees
  tags: string[];
}

export interface Variation {
  id: string;
  kind: 'season' | 'generic';
  displayName: string;
  parentId?: string; // Variation inheritance
  tilesetSuffix?: string; // e.g., "_winter"
  layerOverrides?: Record<string, LayerOverride>;
  entityOverrides?: EntityOverride[];
  metadata?: Record<string, PropertyValue>;
}

export interface LayerOverride {
  data: (string | null)[][]; // Sparse or full replacement
  mode: 'replace' | 'merge'; // How to apply override
}

export interface EntityOverride {
  action: 'add' | 'remove' | 'modify';
  entityId?: string; // For remove/modify
  entity?: Partial<EntityInstance>;
}

export interface MapMetadata {
  locationType?: 'Indoor' | 'Outdoor';
  muteWeatherAudio?: boolean;
  description?: string;
  music?: string;
  musicCue?: string;
  musicPreset?: string;
  ambience?: string;
  swellDirection?: string;
  oceanProfile?: string;
  world?: WorldMapMetadata;
  entryPoints?: { id: string; position: [number, number] }[];
  exitPoints?: {
    id: string;
    targetMap: string;
    targetPosition: [number, number];
  }[];
}

export interface WorldMapMetadata {
  included?: boolean;
  x?: number;
  y?: number;
  category?: 'world' | 'indoor' | 'special';
}

// Game Variable Definitions — named runtime values exposed to the Lua sandbox

export interface StoryValueDefinition {
  key: string;
  type: 'boolean' | 'long' | 'double' | 'string' | 'object';
  description?: string;
}

// Item Definitions

/** A reusable template that adds extra property definitions to items of a given class. */
export interface ItemClass {
  id: string; // Unique identifier (kebab-case)
  name: string; // Display name (e.g. "Seed", "Weapon", "Equipment")
  className?: string; // C# ItemDefinition class Unity creates for these items, e.g. "Plants.ProduceItem"
  description?: string;
  properties: PropertyDefinition[]; // Extra properties for items of this class
}

export interface Item extends NamedEditorResource {
  category: string; // Category grouping (e.g. "Consumable", "Weapon")
  icon: string; // Relative path to icon image (from project assets)
  description: string; // Long description shown to the player
  maxStackSize: number; // Maximum stack size in inventory (default 99)
  pickupSound?: string; // Relative path to pickup audio clip (optional)
  classId?: string; // Optional reference to an ItemClass id
  classProperties?: PropertyValues; // Values for the extra properties defined by the assigned ItemClass
}

// Shops: a static shop with a fixed list of offerings
export interface ShopOffering {
  itemId: string; // Id of the item sold
  price: number; // Price of one item
}

export interface Shop extends NamedEditorResource {
  buysGoods: boolean; // Whether the shop buys the player's goods
  offerings: ShopOffering[]; // Items sold, in display order
}

// Character Definitions
export interface Character extends NamedEditorResource {
  defaultPortrait?: string; // Portrait used when there is none for a line's emotion
  portraits?: Record<string, string>; // Portrait image path per emotion id
  typewriterSound?: string; // Typewriter sound id played while this character speaks
  emotionTypewriterSounds?: Record<string, string>; // Typewriter sound id per emotion id
  walkSpeed?: number; // Tiles per second; absent = DEFAULT_WALK_SPEED, as in Unity
  startingSocialStanding?: number; // 0-100 in a new game; absent = DEFAULT_SOCIAL_STANDING, as in Unity
  dialogues?: CharacterDialogue[]; // What the character says when no quest and no routine sets a dialogue
  dialogueRules?: DialogueRule[]; // Editor source of `dialogues`; saving compiles the rules into it
}

/** One row of a character's dialogue table: the dialogue it says when every column it sets holds. */
export interface DialogueRule {
  dialogue: string; // Dialogue id
  standing?: string; // A standing band id, optionally followed by + (or better) or - (or worse)
  occupation?: string; // What the routine has the character busy with
  weather?: string; // Weather id
  condition?: string; // Extra read-only Lua expression
}

/** The first entry whose condition holds is said; an entry without a condition always matches. */
export interface CharacterDialogue {
  dialogue: string; // Dialogue id
  condition?: string; // Read-only Lua expression; absent = always
}

/** The walk speed Unity uses when a character leaves it out (tiles per second). */
export const DEFAULT_WALK_SPEED = 4;

/** The starting social standing Unity uses when a character leaves it out (0 is lowest, 100 highest). */
export const DEFAULT_SOCIAL_STANDING = 50;

// Emotions: a project-wide list picked from dropdowns, e.g. for character portraits
export interface Emotion {
  id: string; // Namespaced id, e.g. "base:angry"
  name: string; // Display name shown in dropdowns
  icon: string; // Icon identifier shown next to the name
}

/** A predefined tag, such as luxurious: building kits key details to it, and furnishing steers by it. */
export interface ProjectTag {
  id: string; // The tag itself, e.g. "luxurious"
  description?: string;
}

export interface DialogueNodeEditorMeta {
  branchId?: string;
  parentChoiceNodeId?: string;
  parentOptionId?: string;
  branchOrder?: number;
  position?: { x: number; y: number };
}

export type DialogueNodeType = 'line' | 'choice' | 'action' | 'jump' | 'comment';

export interface DialogueNodeBase {
  id: string;
  type: DialogueNodeType;
  editor?: DialogueNodeEditorMeta;
}

export interface DialogueLineNode extends DialogueNodeBase {
  type: 'line';
  speaker?: string;
  emotion?: string;
  text: string;
  msgKey: string;
  next?: string | null;
}

export interface DialogueChoiceOption {
  id: string;
  text: string;
  msgKey: string;
  condition?: string | null;
  targetNodeId: string;
}

export interface DialogueChoiceNode extends DialogueNodeBase {
  type: 'choice';
  options: DialogueChoiceOption[];
}

export interface DialogueActionNode extends DialogueNodeBase {
  type: 'action';
  lua: string;
  next?: string | null;
}

export interface DialogueJumpNode extends DialogueNodeBase {
  type: 'jump';
  targetDialogueId?: string | null;
  targetNodeId: string;
}

export interface DialogueCommentNode extends DialogueNodeBase {
  type: 'comment';
  text: string;
}

export type DialogueNode =
  | DialogueLineNode
  | DialogueChoiceNode
  | DialogueActionNode
  | DialogueJumpNode
  | DialogueCommentNode;

export interface DialogueDocument extends NamedEditorResource {
  version: number;
  startNodeId: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  nodes: DialogueNode[];
}

// Entity Type Definitions
export interface EntityType extends DisplayNamedEditorResource {
  category: EntityCategory;
  description?: string;
  icon?: string; // Emoji or icon identifier for display
  group?: string; // Grouping label (e.g., "Characters", "Interactables")
  placeholderColor: string; // Hex color for editor rendering
  placeholderIcon?: string; // Optional icon identifier (deprecated, use icon)
  properties: PropertyDefinition[];
  defaultSize?: [number, number]; // Pixel dimensions [width, height]
  sprite?: { path: string }; // Relative path to image asset; size locked to image dimensions
}

export type EntityCategory =
  | 'npc' // Permanent placed character instances
  | 'object' // Physical world objects
  | 'trigger' // Invisible trigger zones
  | 'spawn' // Spawn points
  | 'transition' // Map transitions
  | 'decoration'; // Visual-only elements

export interface PropertyDefinition {
  key: string;
  label: string;
  type: PropertyType;
  defaultValue: PropertyValue;
  required: boolean;
  description?: string;
  constraints?: PropertyConstraints;
}

export type PropertyType =
  | 'string'
  | 'int'
  | 'float'
  | 'number' // Legacy alias for float
  | 'boolean'
  | 'enum'
  | 'color'
  | 'vector2' // [x, y] number pair
  | 'reference'; // Reference to another entity or asset

export interface PropertyConstraints {
  min?: number; // For numbers
  max?: number; // For numbers
  pattern?: string; // Regex for strings
  options?: string[]; // For enums
  referenceType?: string; // For references
}
