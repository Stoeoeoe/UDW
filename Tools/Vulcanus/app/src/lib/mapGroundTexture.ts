import * as THREE from 'three';
import type { Map as GameMap } from '../types/schema';
import { CELLS_PER_TILE, usesGroundWeights } from './groundWeights';
import {
  groundPainter, groundRoads, groundShore, reshapeShore, TEXELS_PER_TILE, type GroundPalette, type GroundRoad, type GroundShore, type GroundSource,
} from './groundPaint';
import { WATER_SEA, waterCells } from './mapGameMesh';
import type { Content } from './paintCache';
import { rockFootprint, type RockSurface } from './rockMesh';
import { rockSurface } from './rockSurfaces';
import { getWaterBitmap } from './waterMaskCache';
import { tileLevels } from './reliefCells';
import { srgbBytes } from './waterColors';

/**
 * Tiles repainted around a changed tile: sand rounding, outline smoothing and blends reach this far, and so do a pond's
 * bank and the details whose stamp or clearance covers the tile.
 */
const REPAINT_MARGIN = 2;
/** How far a rock placed on its own throws its shadow at most, in tiles. */
const LONGEST_SHADOW = 2.6;
const TEXELS_PER_CELL = TEXELS_PER_TILE / CELLS_PER_TILE;

/** Tiles each way of a block of ground that is painted on its own. */
const BLOCK = 4;

/** What the water's tints are laid from, a value per texel, rows from the south. */
interface WaterField {
  offshore: Float32Array | null;
  roundedSea: Uint8Array | null;
  landDist: Float32Array | null;
  pondDist: Float32Array | null;
}

/** Tiles of the map as [x, y, width, height], from the south-west. */
export type GroundBlock = [number, number, number, number];

/** What the ground was last painted from, to find the tiles a change touched. */
interface Painted {
  map: GameMap;
  palette: GroundPalette;
  levels: number[];
  /** The relief's level cells, never changed in place. */
  cells: readonly number[];
  slopes: number[];
  moisture: number[];
  ladders: string;
  weights: Map<string, readonly number[]>;
  water: Uint8Array;
  /** Every pond's water, a byte per texel, rows from the north. */
  ponds: Uint8Array;
  roads: GroundRoad[];
  /** The texels rock covers on a map with sea, where it changes the beach; else null. */
  rock: Uint8Array | null;
}

/** A painted ground with what it takes long to measure, as the disk cache keeps it. */
export interface SavedGround {
  pixels: Uint8Array;
  shore: GroundShore | null;
  coast: Pick<Coast, 'offshore' | 'roundedSea' | 'landDist'> | null;
}

/** The sea's edge and what it was measured from. */
interface Coast {
  water: Uint8Array;
  ponds: Uint8Array;
  /** See `cliffsBySea`. */
  cliffs: string;
  offshore: Float32Array;
  roundedSea: Uint8Array;
  landDist: Float32Array;
}

/** What a map's ground is painted from, and the same as content for the disk cache's key. */
export interface GroundLook {
  painted: Painted;
  content: Content;
}

/**
 * An outdoor map's ground as the game paints it (`groundPaint`), one texel per world texel, rows from the south, with
 * sea and ponds in their game-view colours over it: the sea by cell, as the mesh draws it, and ponds by texel, so
 * their banks meet the water. After a change only the blocks around the changed tiles are
 * painted again, a few at a time where asked, so painting with a brush does not block.
 */
export class MapGroundTexture {
  readonly texture: THREE.DataTexture;
  private readonly pixels: Uint8Array;
  private painted: Painted | null = null;
  /** The tiles `sketchCoast` coloured since the last update, and whether each shows sea. */
  private readonly sketched = new Map<number, boolean>();
  /** The water masks last seen and all of them in one. */
  private pondMasks: { masks: Uint8Array[]; ponds: Uint8Array } | null = null;
  /** How far each pond texel is from its bank, for the ponds it was measured from; null without ponds. */
  private pondDepth: { ponds: Uint8Array; depth: Float32Array | null } | null = null;
  /** The rock last seen and the texels it covers. */
  private footprint: { rock: RockSurface; covered: Uint8Array } | null = null;
  /** The coast last measured, kept while the coast and the palette stay the same. */
  private shore: GroundShore | null = null;
  /** The sea's edge last measured and what it was measured from. */
  private coast: Coast | null = null;
  /** Optional biome ocean tint (0..255 RGB) overriding the default Mediterranean sea ramp. */
  private oceanColor: readonly [number, number, number] | null = null;
  /** The blocks still to paint, and how the last update paints one. */
  private readonly waiting = new Set<number>();
  private paintBlock: ((block: GroundBlock) => void) | null = null;
  /** Set while the ground was restored and `update` has not reported it yet. */
  private restored = false;
  private tileSize = 0;
  /** Whether the ground was painted since it was last saved or restored. */
  private unsaved = false;

  constructor(readonly width: number, readonly height: number) {
    this.pixels = new Uint8Array(width * TEXELS_PER_TILE * height * TEXELS_PER_TILE * 4);
    this.texture = new THREE.DataTexture(this.pixels, width * TEXELS_PER_TILE, height * TEXELS_PER_TILE, THREE.RGBAFormat);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
  }

  /** Whether blocks are still waiting to be painted. */
  get pending() {
    return this.waiting.size > 0;
  }

  /**
   * Paints what changed since the last update, or as much of it as `budget` milliseconds allow (`paint` goes on), and
   * says what changed. Throws where the palette cannot paint the map.
   */
  /** Sets the preview sea tint (0..255 RGB) and returns whether it changed. */
  setOceanColor(color: readonly [number, number, number] | null): boolean {
    const prev = this.oceanColor;
    if (
      prev === color ||
      (prev && color && prev[0] === color[0] && prev[1] === color[1] && prev[2] === color[2])
    ) {
      return false;
    }
    this.oceanColor = color;
    if (this.painted) {
      this.painted = null;
      this.unsaved = true;
    }
    return true;
  }

  update(map: GameMap, palette: GroundPalette, tileSize: number, budget = Infinity): GroundBlock | null {
    if (map.width !== this.width || map.height !== this.height) throw new Error('The ground texture is for another map size.');
    const { next, relief, ground } = this.read(map, palette, tileSize);
    this.tileSize = tileSize;
    const rockByShore = !!this.painted && this.rockChangedBySea(this.painted, next);
    const marks = this.sketched.size ? 'all' : this.changedTiles(this.painted, next, rockByShore);
    const before = this.painted;
    this.painted = next;
    this.sketched.clear();
    const restored = this.restored;
    this.restored = false;
    const blocks = this.blocksOf(marks);
    if (!blocks.length && !this.waiting.size) {
      if (!restored) return null;
      this.texture.needsUpdate = true;
      return [0, 0, this.width, this.height];
    }
    for (const block of blocks) this.waiting.add(block);
    if (blocks.length) this.unsaved = true;

    const source: GroundSource = {
      width: map.width,
      height: map.height,
      levels: next.levels,
      levelCells: map.relief?.levelCells,
      // The map's own, so what `cliffLine` has worked out for it is found again.
      slopes: relief.slopes,
      ladders: relief.ladders,
      moisture: relief.moisture,
      weights: ground,
      ponds: [next.ponds],
      roads: next.roads,
      rock: next.rock,
    };
    const reliefKept = before && !rockByShore && before.palette === palette && before.ladders === next.ladders
      && same(before.slopes, next.slopes) && same(before.cells, next.cells);
    // A change to the levels that leaves the coast where it is only needs their heights brought up to date.
    const coastKept = reliefKept || (before?.palette === palette && !!this.shore && marks !== 'all'
      && !rockByShore && reshapeShore(this.shore, source, blocks.map((block) => this.tilesIn(block))));
    if (!coastKept) this.shore = groundShore(source, palette);
    const painter = groundPainter(source, palette, this.shore);
    const water = this.waterField(next, next.levels);
    this.paintBlock = (block) => {
      painter.paint(this.pixels, ...block);
      this.paintPieceShadows(map, block, next.levels);
      this.paintWater(next, water, block, next.levels);
    };
    // All that this and earlier, unfinished updates changed, as one block around it.
    const tiles = [...this.waiting].map((block) => this.tilesIn(block));
    this.paint(budget);
    if (restored) return [0, 0, this.width, this.height];
    const left = Math.min(...tiles.map(([x]) => x));
    const bottom = Math.min(...tiles.map(([, y]) => y));
    return [left, bottom, Math.max(...tiles.map(([x, , wide]) => x + wide)) - left,
      Math.max(...tiles.map(([, y, , high]) => y + high)) - bottom];
  }

  /** What the map's ground is painted from. */
  private read(map: GameMap, palette: GroundPalette, tileSize: number) {
    // A map without painted heights is flat ground at level 0.
    const flat = new Array<number>(map.width * map.height).fill(0);
    const relief = map.relief ?? { slopes: flat, ladders: [], moisture: undefined };
    const levels = map.relief ? [...tileLevels(map.relief, map.width)] : flat;
    const ground = map.layers.find((layer) => usesGroundWeights(map, layer))?.groundWeights?.materials ?? [];
    const rock = rockSurface(map);
    const ponds = this.ponds(map);
    const sameWater = this.painted?.ponds === ponds && same(this.painted.levels, levels);
    const next: Painted = {
      map,
      palette,
      levels,
      cells: map.relief?.levelCells ?? [],
      slopes: [...relief.slopes],
      moisture: [...(relief.moisture ?? [])],
      ladders: JSON.stringify(relief.ladders),
      weights: new Map(ground.map(({ terrainId, weights }) => [terrainId, weights])),
      water: sameWater ? this.painted!.water : waterCells(map, tileSize),
      ponds,
      roads: groundRoads(map.spatialPrimitives?.paths ?? [], map.height),
      rock: rock && levels.some((level) => level < 0) ? this.rockTexels(rock) : null,
    };
    return { next, relief, ground };
  }

  /** What a map's ground would be painted from, to look for it in the disk cache. */
  look(map: GameMap, palette: GroundPalette, tileSize: number): GroundLook {
    const painted = this.read(map, palette, tileSize).next;
    return { painted, content: groundContent(painted, tileSize) };
  }

  /** Takes over a saved ground that was painted from what `look` found; the next `update` paints what differs since. */
  restore({ painted }: GroundLook, { pixels, shore, coast }: SavedGround) {
    this.pixels.set(pixels);
    this.painted = painted;
    this.shore = shore;
    this.coast = coast && { ...coast, water: painted.water, ponds: painted.ponds, cliffs: this.cliffsBySea(painted.levels) };
    this.waiting.clear();
    this.paintBlock = null;
    this.sketched.clear();
    this.restored = true;
    this.unsaved = false;
  }

  /** The ground to save and what it was painted from, or null while it is saved already, unfinished or partly a sketch. */
  toSave(): { content: Content; palette: GroundPalette; saved: SavedGround } | null {
    if (!this.painted || !this.unsaved || this.sketched.size || this.waiting.size) return null;
    this.unsaved = false;
    const { offshore, roundedSea, landDist } = this.coast ?? {};
    return {
      content: groundContent(this.painted, this.tileSize),
      palette: this.painted.palette,
      saved: {
        pixels: this.pixels.slice(),
        // A later change of levels brings the heights up to date in place, and this is written after a while.
        shore: this.shore && { heights: this.shore.heights.slice(), inland: this.shore.inland },
        coast: offshore && roundedSea && landDist ? { offshore, roundedSea, landDist } : null,
      },
    };
  }

  /** Paints waiting blocks for up to `budget` milliseconds, and says whether all are painted. */
  paint(budget: number): boolean {
    const started = performance.now();
    if (budget === Infinity && this.waiting.size === this.blocksWide * Math.ceil(this.height / BLOCK)) {
      this.paintBlock!([0, 0, this.width, this.height]);
      this.waiting.clear();
    }
    for (const block of this.waiting) {
      if (performance.now() - started > budget) return false;
      this.paintBlock!(this.tilesIn(block));
      this.waiting.delete(block);
    }
    this.texture.needsUpdate = true;
    return true;
  }

  private get blocksWide() {
    return Math.ceil(this.width / BLOCK);
  }

  private tilesIn(block: number): GroundBlock {
    const [x, y] = [(block % this.blocksWide) * BLOCK, Math.floor(block / this.blocksWide) * BLOCK];
    return [x, y, Math.min(BLOCK, this.width - x), Math.min(BLOCK, this.height - y)];
  }

  /** The blocks within reach of the changed tiles. */
  private blocksOf(marks: ReadonlySet<number> | 'all' | null): number[] {
    if (marks === 'all') return Array.from({ length: this.blocksWide * Math.ceil(this.height / BLOCK) }, (_, block) => block);
    const blocks = new Set<number>();
    for (const tile of marks ?? []) {
      const [x, y] = [tile % this.width, Math.floor(tile / this.width)];
      for (let ny = Math.max(y - REPAINT_MARGIN, 0); ny <= Math.min(y + REPAINT_MARGIN, this.height - 1); ny++)
        for (let nx = Math.max(x - REPAINT_MARGIN, 0); nx <= Math.min(x + REPAINT_MARGIN, this.width - 1); nx++)
          blocks.add(Math.floor(ny / BLOCK) * this.blocksWide + Math.floor(nx / BLOCK));
    }
    return [...blocks];
  }

  /**
   * Shows tiles that turned from land to sea or back since the last update in flat colours (`cellColors`), a quick
   * stand-in while a stroke is held: the next update paints the whole ground. Returns whether it changed any tile.
   */
  sketchCoast(levels: readonly number[], colors: Float32Array): boolean {
    const painted = this.painted;
    if (!painted) return false;
    const cellsWide = this.width * CELLS_PER_TILE;
    const texelsWide = this.width * TEXELS_PER_TILE;
    let changed = false;
    levels.forEach((level, tile) => {
      const sea = level < 0;
      if (sea === (this.sketched.get(tile) ?? painted.levels[tile] < 0)) return;
      this.sketched.set(tile, sea);
      changed = true;
      const [x, y] = [tile % this.width, Math.floor(tile / this.width)];
      for (let ty = y * TEXELS_PER_TILE; ty < (y + 1) * TEXELS_PER_TILE; ty++)
        for (let tx = x * TEXELS_PER_TILE; tx < (x + 1) * TEXELS_PER_TILE; tx++) {
          const cell = (Math.floor(ty / TEXELS_PER_CELL) * cellsWide + Math.floor(tx / TEXELS_PER_CELL)) * 3;
          this.pixels.set(srgbBytes([colors[cell], colors[cell + 1], colors[cell + 2]]), (ty * texelsWide + tx) * 4);
        }
    });
    if (changed) this.texture.needsUpdate = true;
    return changed;
  }

  /** The tiles that changed, from the south-west; 'all' where the whole ground follows the change, null for none. */
  private changedTiles(before: Painted | null, after: Painted, rockByShore: boolean): ReadonlySet<number> | 'all' | null {
    const whole = 'all';
    if (!before || before.palette !== after.palette || before.ladders !== after.ladders
      || before.moisture.length !== after.moisture.length || rockByShore
      || before.weights.size !== after.weights.size || [...after.weights.keys()].some((id) => !before.weights.has(id)))
      return whole;
    const marks = new Set<number>();
    const mark = (tileX: number, tileY: number) => marks.add(tileY * this.width + tileX);
    // The tiles under an area in tiles, as far as the map reaches.
    const markArea = (west: number, south: number, east: number, north: number) => {
      for (let y = clamp(Math.floor(south), 0, this.height - 1); y <= clamp(Math.floor(north), 0, this.height - 1); y++)
        for (let x = clamp(Math.floor(west), 0, this.width - 1); x <= clamp(Math.floor(east), 0, this.width - 1); x++) mark(x, y);
    };
    // A changed coastline moves every texel's distance inland, which shore variations and beach details follow: a tile
    // changed by the sea, whose outline the sea's edge follows, repaints the whole ground.
    for (let tile = 0; tile < this.width * this.height; tile++)
      if (before.levels[tile] !== after.levels[tile] || before.slopes[tile] !== after.slopes[tile]) {
        // Land turned to sea or back, or a ramp by the sea, moves the coast.
        if (before.levels[tile] < 0 !== after.levels[tile] < 0
          || (before.slopes[tile] !== after.slopes[tile] && this.bySea(before, after, tile))) return whole;
        mark(tile % this.width, Math.floor(tile / this.width));
      } else if (before.moisture[tile] !== after.moisture[tile]) mark(tile % this.width, Math.floor(tile / this.width));
    const cellsWide = this.width * CELLS_PER_TILE;
    const cellsHigh = this.height * CELLS_PER_TILE;
    const markCell = (cx: number, cy: number) => mark(Math.floor(cx / CELLS_PER_TILE), Math.floor(cy / CELLS_PER_TILE));
    // Weights and level cells run from the north, water from the south. A cliff line follows its level cells.
    if (before.cells !== after.cells)
      for (let stored = 0; stored < after.cells.length; stored++)
        if (before.cells[stored] !== after.cells[stored]) markCell(stored % cellsWide, cellsHigh - 1 - Math.floor(stored / cellsWide));
    if (before.water !== after.water) for (let cell = 0; cell < cellsWide * cellsHigh; cell++)
      if (before.water[cell] !== after.water[cell]) markCell(cell % cellsWide, Math.floor(cell / cellsWide));
    for (const [id, weights] of after.weights) {
      const known = before.weights.get(id)!;
      if (known === weights) continue;
      for (let stored = 0; stored < weights.length; stored++)
        if (known[stored] !== weights[stored]) markCell(stored % cellsWide, cellsHigh - 1 - Math.floor(stored / cellsWide));
    }
    // A changed road repaints the tiles it covered and covers, with the reach of its edge and trail patches.
    const roadKey = (road: GroundRoad) => JSON.stringify(road);
    const kept = new Set(before.roads.map(roadKey));
    const now = new Set(after.roads.map(roadKey));
    for (const road of [...before.roads.filter((road) => !now.has(roadKey(road))), ...after.roads.filter((road) => !kept.has(roadKey(road)))]) {
      const reach = (road.width * 1.12) / 2 + 1;
      // Along each stretch a tile at a time, as points may lie far apart.
      road.points.slice(1).forEach(([x1, y1], at) => {
        const [x0, y0] = road.points[at];
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
        for (let step = 0; step <= steps; step++) {
          const [x, y] = [x0 + ((x1 - x0) * step) / steps, y0 + ((y1 - y0) * step) / steps];
          markArea(x - reach, y - reach, x + reach, y + reach);
        }
      });
    }
    this.markRockShadows(before, after, markArea);
    const texelsWide = this.width * TEXELS_PER_TILE;
    const texelsHigh = this.height * TEXELS_PER_TILE;
    if (before.ponds !== after.ponds) for (let texel = 0; texel < after.ponds.length; texel++)
      if (before.ponds[texel] !== after.ponds[texel])
        mark(Math.floor((texel % texelsWide) / TEXELS_PER_TILE), Math.floor((texelsHigh - 1 - Math.floor(texel / texelsWide)) / TEXELS_PER_TILE));
    return marks.size ? marks : null;
  }

  /** Marks the tiles whose shadows (`paintPieceShadows`) a changed rock had or has. */
  private markRockShadows(before: Painted, after: Painted, markArea: (west: number, south: number, east: number, north: number) => void) {
    const [was, now] = [before.map.relief?.rockHeights, after.map.relief?.rockHeights];
    const cellsWide = this.width * CELLS_PER_TILE;
    if (was !== now)
      for (let cell = 0; cell < cellsWide * this.height * CELLS_PER_TILE; cell++) {
        if ((was?.[cell] ?? 0) === (now?.[cell] ?? 0)) continue;
        const x = Math.floor((cell % cellsWide) / CELLS_PER_TILE);
        const y = this.height - 1 - Math.floor(cell / cellsWide / CELLS_PER_TILE);
        markArea(x - 1, y - 4, x + 5, y + 1);
      }
    // A rock placed on its own throws its shadow only over ground of the level it stands on.
    const placed = ({ map, levels }: Painted) => new Map((map.relief?.rockPieces ?? []).map((piece) =>
      [JSON.stringify([piece, levels[Math.floor(piece.y) * this.width + Math.floor(piece.x)]]), piece]));
    const [old, current] = [placed(before), placed(after)];
    for (const [key, { x, y, radius }] of [...old, ...current]) {
      if (old.has(key) && current.has(key)) continue;
      const around = radius * 1.12 + 1;
      const thrown = radius + LONGEST_SHADOW + 1;
      markArea(x - around, y - thrown, x + thrown, y + around);
    }
  }

  /** Whether the tile or one beside it is sea, before or after. */
  private bySea(before: Painted, after: Painted, tile: number): boolean {
    const [x, y] = [tile % this.width, Math.floor(tile / this.width)];
    for (let ny = Math.max(y - 1, 0); ny <= Math.min(y + 1, this.height - 1); ny++)
      for (let nx = Math.max(x - 1, 0); nx <= Math.min(x + 1, this.width - 1); nx++)
        if (before.levels[ny * this.width + nx] < 0 || after.levels[ny * this.width + nx] < 0) return true;
    return false;
  }

  private rockTexels(rock: RockSurface): Uint8Array {
    if (this.footprint?.rock !== rock) this.footprint = { rock, covered: rockFootprint(rock, this.width, this.height) };
    return this.footprint.covered;
  }

  /** Whether the rock changed by the sea, where it changes the beach; rock further inland leaves the beach alone. */
  private rockChangedBySea(before: Painted, after: Painted): boolean {
    if (before.rock === after.rock) return false;
    const texelsWide = this.width * TEXELS_PER_TILE;
    for (let texel = 0; texel < this.width * this.height * TEXELS_PER_TILE ** 2; texel++) {
      if ((before.rock?.[texel] ?? 0) === (after.rock?.[texel] ?? 0)) continue;
      const tile = Math.floor(texel / texelsWide / TEXELS_PER_TILE) * this.width + Math.floor((texel % texelsWide) / TEXELS_PER_TILE);
      if (this.bySea(before, after, tile)) return true;
    }
    return false;
  }

  /**
   * Every water layer's mask in one: the same array as last time while no mask changed. The masks are copied, as a brush
   * stroke edits a layer's bitmap in place.
   */
  private ponds(map: GameMap): Uint8Array {
    const texels = this.width * TEXELS_PER_TILE * this.height * TEXELS_PER_TILE;
    const masks = map.layers.flatMap((layer) => {
      if (layer.kind !== 'water' || !layer.waterMask) return [];
      const mask = getWaterBitmap(layer.id, layer.waterMask);
      if (mask.length !== texels) throw new Error(`Water layer '${layer.name}' is not one pixel per texel of the map.`);
      return [mask];
    });
    const known = this.pondMasks;
    if (known?.masks.length === masks.length && masks.every((mask, i) => sameBytes(mask, known.masks[i]))) return known.ponds;
    const ponds = new Uint8Array(texels);
    for (const mask of masks) for (let i = 0; i < texels; i++) if (mask[i]) ponds[i] = 1;
    this.pondMasks = { masks: masks.map((mask) => mask.slice()), ponds };
    return ponds;
  }

  /**
   * Soft contact AO and directional cast shadows matching the cliff light (top-left -> down-right) under standalone
   * land rock pieces and painted rock masses. Uses a per-texel minimum multiplier so overlapping shadows never stack black.
   */
  private paintPieceShadows(map: GameMap, [x, y, wide, high]: GroundBlock, levels: readonly number[]) {
    const pieces = map.relief?.rockPieces;
    const rockHeights = map.relief?.rockHeights;
    if (!pieces?.length && !rockHeights?.length) return;
    const texelsWide = this.width * TEXELS_PER_TILE;
    const texelsHigh = this.height * TEXELS_PER_TILE;
    const minTx = x * TEXELS_PER_TILE;
    const maxTx = (x + wide) * TEXELS_PER_TILE - 1;
    const minTy = y * TEXELS_PER_TILE;
    const maxTy = (y + high) * TEXELS_PER_TILE - 1;
    const blockW = maxTx - minTx + 1;
    const blockH = maxTy - minTy + 1;
    const shadeBuf = new Float32Array(blockW * blockH).fill(1);
    const apply = (tx: number, ty: number, factor: number) => {
      if (tx < minTx || tx > maxTx || ty < minTy || ty > maxTy || factor >= 1) return;
      const idx = (ty - minTy) * blockW + (tx - minTx);
      if (factor < shadeBuf[idx]) shadeBuf[idx] = factor;
    };

    // Light comes from top-left; shadows stretch down-right in (east, north) space.
    const dirX = 0.82;
    const dirY = -0.44;
    const perpX = -dirY;
    const perpY = dirX;
    const dirLen = Math.hypot(dirX, dirY);
    const ux = dirX / dirLen;
    const uy = dirY / dirLen;
    const px = perpX / dirLen;
    const py = perpY / dirLen;

    for (const piece of pieces ?? []) {
      const tileX = Math.floor(piece.x);
      const tileY = Math.floor(piece.y);
      if (tileX < 0 || tileY < 0 || tileX >= this.width || tileY >= this.height) continue;
      const baseLevel = levels[tileY * this.width + tileX] ?? -1;
      if (baseLevel < 0) continue;

      const cx = piece.x * TEXELS_PER_TILE;
      const cy = (piece.y - 0.08) * TEXELS_PER_TILE;
      const rPx = piece.radius * TEXELS_PER_TILE;
      const rx = rPx * 1.12;
      const ry = rPx * 0.78;
      // Tight contact AO directly under the boulder.
      const aoX0 = Math.max(0, minTx, Math.floor(cx - rx));
      const aoX1 = Math.min(texelsWide - 1, maxTx, Math.ceil(cx + rx));
      const aoY0 = Math.max(0, minTy, Math.floor(cy - ry));
      const aoY1 = Math.min(texelsHigh - 1, maxTy, Math.ceil(cy + ry));
      for (let ty = aoY0; ty <= aoY1; ty++) {
        for (let tx = aoX0; tx <= aoX1; tx++) {
          if (levels[Math.floor(ty / TEXELS_PER_TILE) * this.width + Math.floor(tx / TEXELS_PER_TILE)] !== baseLevel) continue;
          const d = Math.hypot((tx + 0.5 - cx) / rx, (ty + 0.5 - cy) / ry);
          if (d < 1) apply(tx, ty, d < 0.74 ? 0.46 : 0.68);
        }
      }

      // Soft directional cast shadow scaled by piece height.
      const shadowLen = Math.min(LONGEST_SHADOW, 0.42 + piece.height * 0.46) * TEXELS_PER_TILE;
      const halfW = rPx * 0.94;
      const reach = Math.ceil(shadowLen + halfW + 2);
      const sx0 = Math.max(0, minTx, Math.floor(cx - halfW - 2));
      const sx1 = Math.min(texelsWide - 1, maxTx, Math.ceil(cx + reach));
      const sy0 = Math.max(0, minTy, Math.floor(cy - reach));
      const sy1 = Math.min(texelsHigh - 1, maxTy, Math.ceil(cy + halfW + 2));
      for (let ty = sy0; ty <= sy1; ty++) {
        for (let tx = sx0; tx <= sx1; tx++) {
          if (levels[Math.floor(ty / TEXELS_PER_TILE) * this.width + Math.floor(tx / TEXELS_PER_TILE)] !== baseLevel) continue;
          const ox = tx + 0.5 - cx;
          const oy = ty + 0.5 - cy;
          const along = ox * ux + oy * uy;
          if (along < 0 || along > shadowLen) continue;
          const t = along / shadowLen;
          const across = Math.abs(ox * px + oy * py);
          const localHalfW = halfW * (1 - 0.35 * t);
          if (across >= localHalfW) continue;
          const edgeFade = Math.min(1, (localHalfW - across) / Math.max(1.5, localHalfW * 0.35));
          const lenFade = 1 - t * 0.65;
          apply(tx, ty, 1 - 0.44 * edgeFade * lenFade);
        }
      }
    }

    // Soft cast shadows from painted rock masses (`rockHeights` is 4×4 cells/tile, north-west row-major, in texels).
    const cellsWide = this.width * CELLS_PER_TILE;
    const cellsHigh = this.height * CELLS_PER_TILE;
    if (rockHeights?.length === cellsWide * cellsHigh) {
      const sampleRock = (wx: number, wy: number) => {
        const fx = wx * CELLS_PER_TILE - 0.5;
        const fy = (this.height - wy) * CELLS_PER_TILE - 0.5;
        const cx = Math.round(fx);
        const cy = Math.round(fy);
        if (cx < 0 || cy < 0 || cx >= cellsWide || cy >= cellsHigh) return 0;
        return rockHeights[cy * cellsWide + cx];
      };
      // Only test tiles within 4 tiles of any tile containing rock.
      const rockNear = new Uint8Array(this.width * this.height);
      const maxReach = 4.0;
      for (let cy = 0; cy < cellsHigh; cy++) {
        const tileY = this.height - 1 - Math.floor(cy / CELLS_PER_TILE);
        for (let cx = 0; cx < cellsWide; cx++) {
          if (rockHeights[cy * cellsWide + cx] <= 0) continue;
          const tileX = Math.floor(cx / CELLS_PER_TILE);
          for (let dy = -4; dy <= 1; dy++) {
            const ny = tileY + dy;
            if (ny < 0 || ny >= this.height) continue;
            for (let dx = -1; dx <= 5; dx++) {
              const nx = tileX + dx;
              if (nx < 0 || nx >= this.width) continue;
              rockNear[ny * this.width + nx] = 1;
            }
          }
        }
      }
      const stepTiles = 0.25;
      const steps = Math.ceil(maxReach / stepTiles);
      for (let ty = minTy; ty <= maxTy; ty++) {
        const tileY = Math.floor(ty / TEXELS_PER_TILE);
        const wy = (ty + 0.5) / TEXELS_PER_TILE;
        for (let tx = minTx; tx <= maxTx; tx++) {
          const tileX = Math.floor(tx / TEXELS_PER_TILE);
          const tile = tileY * this.width + tileX;
          if (!rockNear[tile]) continue;
          const baseLevel = levels[tile];
          if (baseLevel < 0) continue;
          const wx = (tx + 0.5) / TEXELS_PER_TILE;
          if (sampleRock(wx, wy) > 0) continue;
          const groundTexels = baseLevel * TEXELS_PER_TILE;
          let maxShadow = 0;
          for (let s = 1; s <= steps; s++) {
            const dist = s * stepTiles;
            const sx = wx - ux * dist;
            const sy = wy - uy * dist;
            const rockH = sampleRock(sx, sy);
            if (rockH <= groundTexels) continue;
            const excess = (rockH - groundTexels) / TEXELS_PER_TILE;
            // Sun elevation slope: cast clearly onto the terrace without streaking too far.
            const shadowHeight = excess - dist * 1.25;
            if (shadowHeight > 0) {
              const penumbra = Math.min(1, shadowHeight / 0.65);
              const strength = 0.4 * penumbra * (1 - dist / (maxReach + 0.8));
              if (strength > maxShadow) maxShadow = strength;
            }
          }
          if (maxShadow > 0.01) apply(tx, ty, 1 - maxShadow);
        }
      }
    }

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const shade = shadeBuf[(ty - minTy) * blockW + (tx - minTx)];
        if (shade >= 0.999) continue;
        const p = (ty * texelsWide + tx) * 4;
        this.pixels[p] = Math.round(this.pixels[p] * shade);
        this.pixels[p + 1] = Math.round(this.pixels[p + 1] * shade);
        this.pixels[p + 2] = Math.round(this.pixels[p + 2] * shade);
      }
    }
  }

  /** The water's field. The sea's part is kept while the water and the land along the sea stay the same. */
  private waterField({ water, ponds }: Painted, levels: readonly number[]): WaterField {
    const cliffs = this.cliffsBySea(levels);
    const cellsWide = this.width * CELLS_PER_TILE;
    const texelsWide = this.width * TEXELS_PER_TILE;
    const texelsHigh = this.height * TEXELS_PER_TILE;
    const total = texelsWide * texelsHigh;

    // Fast smooth-coastline mask via separable box blur of the land/sea mask + organic wobble.
    // Smooths convex corners, concave bays, and 1-tile stair-steps while keeping cliffs and ponds crisp.
    let offshore: Float32Array | null = null;
    let roundedSea: Uint8Array | null = null;
    let landDist: Float32Array | null = null;
    const hasSea = levels.some((level) => level < 0);
    const kept = this.coast && this.coast.cliffs === cliffs && same(this.coast.water, water) && same(this.coast.ponds, ponds) ? this.coast : null;
    if (kept) ({ offshore, roundedSea, landDist } = kept);
    else if (hasSea) {
      const rawLand = new Float32Array(total);
      for (let ty = 0; ty < texelsHigh; ty++) {
        const cy = Math.floor(ty / TEXELS_PER_CELL);
        for (let tx = 0; tx < texelsWide; tx++) {
          const cx = Math.floor(tx / TEXELS_PER_CELL);
          rawLand[ty * texelsWide + tx] = water[cy * cellsWide + cx] === WATER_SEA ? 0 : 1;
        }
      }
      const blurred = separableBoxBlur(rawLand, texelsWide, texelsHigh, 12);

      // Copy original beach texels before painting water so smooth sand extensions match seamlessly.
      const baseSeaMask = new Uint8Array(total);
      for (let ty = 0; ty < texelsHigh; ty++) {
        const cy = Math.floor(ty / TEXELS_PER_CELL);
        for (let tx = 0; tx < texelsWide; tx++) {
          const cx = Math.floor(tx / TEXELS_PER_CELL);
          if (water[cy * cellsWide + cx] === WATER_SEA) baseSeaMask[ty * texelsWide + tx] = 1;
        }
      }

      // Track whether each tile has a nearby cliff so cliffs stay crisp against the sea.
      const isCliffTile = (tileX: number, tileY: number) => {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = tileX + dx;
            const ny = tileY + dy;
            if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue;
            if (levels[ny * this.width + nx] > 0) return true;
          }
        }
        return false;
      };
      const cliffNear = new Uint8Array(this.width * this.height);
      for (let tileY = 0; tileY < this.height; tileY++) {
        for (let tileX = 0; tileX < this.width; tileX++) {
          if (isCliffTile(tileX, tileY)) cliffNear[tileY * this.width + tileX] = 1;
        }
      }

      roundedSea = new Uint8Array(total);
      for (let ty = 0; ty < texelsHigh; ty++) {
        const tileY = Math.floor(ty / TEXELS_PER_TILE);
        for (let tx = 0; tx < texelsWide; tx++) {
          const tileX = Math.floor(tx / TEXELS_PER_TILE);
          const idx = ty * texelsWide + tx;
          const tile = tileY * this.width + tileX;
          if (levels[tile] > 0 || ponds[(texelsHigh - 1 - ty) * texelsWide + tx]) {
            roundedSea[idx] = 0;
            continue;
          }
          if (cliffNear[tile] && baseSeaMask[idx]) {
            roundedSea[idx] = 1;
            continue;
          }
          const wobble = (waterNoise(tx * 0.055, ty * 0.055) - 0.5) * 0.16
            + (waterNoise(tx * 0.14 + 7.3, ty * 0.14 - 3.1) - 0.5) * 0.07;
          // Only bend the coastline right near the shore band so interior land and far sea stay untouched.
          const landVal = blurred[idx] + wobble;
          roundedSea[idx] = landVal < 0.5 ? 1 : 0;
        }
      }

      offshore = new Float32Array(total);
      const maxD = 96;
      for (let i = 0; i < total; i++) {
        offshore[i] = roundedSea[i] ? maxD : 0;
      }
      chamferDistance(offshore, texelsWide, texelsHigh);
      landDist = new Float32Array(total);
      for (let i = 0; i < total; i++) landDist[i] = roundedSea[i] ? 0 : 14;
      chamferDistance(landDist, texelsWide, texelsHigh);
      this.coast = { water, ponds, cliffs, offshore, roundedSea, landDist };
    }

    if (this.pondDepth?.ponds !== ponds) this.pondDepth = { ponds, depth: pondDistances(ponds, texelsWide, texelsHigh) };
    return { offshore, roundedSea, landDist, pondDist: this.pondDepth.depth };
  }

  /** Where higher land stands by the sea, which keeps the coast crisp beside it. */
  private cliffsBySea(levels: readonly number[]): string {
    let cliffs = '';
    for (let tile = 0; tile < levels.length; tile++)
      if (levels[tile] < 0)
        for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) cliffs += levels[tile + dy * this.width + dx] > 0 ? 1 : 0;
    return cliffs;
  }

  private paintWater({ ponds }: Painted, { offshore, roundedSea, landDist, pondDist }: WaterField,
    [x, y, wide, high]: GroundBlock, levels: readonly number[]) {
    const texelsWide = this.width * TEXELS_PER_TILE;
    const texelsHigh = this.height * TEXELS_PER_TILE;

    // Subtle wet-sand shoreline darkening (and crisp sand fill for sea texels absorbed into smooth bays).
    if (offshore && roundedSea && landDist) {
      for (let ty = y * TEXELS_PER_TILE; ty < (y + high) * TEXELS_PER_TILE; ty++) {
        const tileY = Math.floor(ty / TEXELS_PER_TILE);
        for (let tx = x * TEXELS_PER_TILE; tx < (x + wide) * TEXELS_PER_TILE; tx++) {
          const tileX = Math.floor(tx / TEXELS_PER_TILE);
          const tile = tileY * this.width + tileX;
          if (levels[tile] > 0) continue;
          const idx = ty * texelsWide + tx;
          if (roundedSea[idx]) continue;
          const d = landDist[idx];
          const wetEdge = 4.5 + 2.5 * waterNoise(tx * 0.08, ty * 0.08);
          if (d <= 0 || d >= wetEdge) continue;
          const p = idx * 4;
          const k = 1 - (d / wetEdge);
          const darken = 1 - 0.16 * k * k;
          this.pixels[p] = Math.round(this.pixels[p] * darken);
          this.pixels[p + 1] = Math.round(this.pixels[p + 1] * darken);
          this.pixels[p + 2] = Math.round(this.pixels[p + 2] * (1 - 0.1 * k * k));
        }
      }
    }

    // Layered Mediterranean sea: foam rim -> warm aqua shallows -> cerulean shelf -> deep blue + subtle waves.
    if (offshore && roundedSea) {
      for (let ty = y * TEXELS_PER_TILE; ty < (y + high) * TEXELS_PER_TILE; ty++) {
        for (let tx = x * TEXELS_PER_TILE; tx < (x + wide) * TEXELS_PER_TILE; tx++) {
          const idx = ty * texelsWide + tx;
          if (!roundedSea[idx]) continue;
          {
            {
              const p = idx * 4;
              const d = offshore[idx];
              const wobble = (waterNoise(tx * 0.075, ty * 0.075) - 0.5) * 7.5
                + (waterNoise(tx * 0.21 + 13.7, ty * 0.21 - 5.3) - 0.5) * 3.0;
              const depth = Math.max(0, d + wobble);

              // Pick stepped-smooth palette bands matching Unity's coastal look (or biome oceanColor).
              const tint = this.oceanColor;
              let r: number;
              let g: number;
              let b: number;
              if (tint) {
                const deepR = tint[0] * 0.42;
                const deepG = tint[1] * 0.42;
                const deepB = tint[2] * 0.42;
                const midR = tint[0] * 0.85;
                const midG = tint[1] * 0.85;
                const midB = tint[2] * 0.85;
                const shalR = lerp(tint[0], 220, 0.22);
                const shalG = lerp(tint[1], 145, 0.16);
                const shalB = lerp(tint[2], 130, 0.16);
                const foamR = lerp(tint[0], 235, 0.42);
                const foamG = lerp(tint[1], 185, 0.36);
                const foamB = lerp(tint[2], 175, 0.36);
                if (depth < 2.1) {
                  const crest = waterNoise(tx * 0.35 + 4.1, ty * 0.35 + 9.2);
                  const foam = crest > 0.3 ? 0.85 : 0.45;
                  r = lerp(shalR, foamR, foam);
                  g = lerp(shalG, foamG, foam);
                  b = lerp(shalB, foamB, foam);
                } else if (depth < 14) {
                  const t = (depth - 2.1) / 11.9;
                  r = lerp(shalR, midR, t);
                  g = lerp(shalG, midG, t);
                  b = lerp(shalB, midB, t);
                } else if (depth < 34) {
                  const t = (depth - 14) / 20;
                  r = lerp(midR, tint[0] * 0.62, t);
                  g = lerp(midG, tint[1] * 0.62, t);
                  b = lerp(midB, tint[2] * 0.62, t);
                } else if (depth < 72) {
                  const t = (depth - 34) / 38;
                  r = lerp(tint[0] * 0.62, deepR, t);
                  g = lerp(tint[1] * 0.62, deepG, t);
                  b = lerp(tint[2] * 0.62, deepB, t);
                } else {
                  r = deepR;
                  g = deepG;
                  b = deepB;
                }
                const surfRing = Math.abs(depth - 10.5);
                if (surfRing < 0.85 && waterNoise(tx * 0.14 + 2.3, ty * 0.14) > 0.42) {
                  r = lerp(r, foamR, 0.34);
                  g = lerp(g, foamG, 0.34);
                  b = lerp(b, foamB, 0.34);
                }
                if (depth > 6) {
                  const wave = Math.sin(ty * 0.38 + waterNoise(tx * 0.05, ty * 0.05) * 6.0);
                  const patch = waterNoise(tx * 0.06 + 31.1, ty * 0.14 - 7.4);
                  if (wave > 0.84 && patch > 0.56) {
                    r = Math.min(255, r + 26);
                    g = Math.min(255, g + 16);
                    b = Math.min(255, b + 12);
                  } else if (wave < -0.82 && patch < 0.44) {
                    r = Math.max(0, r - 8);
                    g = Math.max(0, g - 6);
                    b = Math.max(0, b - 6);
                  }
                }
              } else {
                if (depth < 2.1) {
                  // Broken bright surf foam hugging the beach.
                  const crest = waterNoise(tx * 0.35 + 4.1, ty * 0.35 + 9.2);
                  const foam = crest > 0.3 ? 0.85 : 0.45;
                  r = lerp(98, 224, foam);
                  g = lerp(188, 240, foam);
                  b = lerp(194, 242, foam);
                } else if (depth < 14) {
                  const t = (depth - 2.1) / 11.9;
                  r = lerp(114, 72, t);
                  g = lerp(201, 174, t);
                  b = lerp(196, 189, t);
                  // Hint of warm sand showing through the very shallowest water.
                  if (depth < 7) {
                    const sandMix = (1 - (depth - 2.1) / 4.9) * 0.26;
                    r = lerp(r, 214, sandMix);
                    g = lerp(g, 204, sandMix);
                    b = lerp(b, 176, sandMix);
                  }
                } else if (depth < 34) {
                  const t = (depth - 14) / 20;
                  r = lerp(72, 42, t);
                  g = lerp(174, 126, t);
                  b = lerp(189, 170, t);
                } else if (depth < 72) {
                  const t = (depth - 34) / 38;
                  r = lerp(42, 26, t);
                  g = lerp(126, 82, t);
                  b = lerp(170, 138, t);
                } else {
                  r = 26;
                  g = 82;
                  b = 138;
                }

                // Subtle secondary surf ring in the shallows for crisp coastal readability.
                const surfRing = Math.abs(depth - 10.5);
                if (surfRing < 0.85 && waterNoise(tx * 0.14 + 2.3, ty * 0.14) > 0.42) {
                  r = lerp(r, 212, 0.38);
                  g = lerp(g, 236, 0.38);
                  b = lerp(b, 238, 0.38);
                }

                // Gentle pixel-art horizontal wave glints across open water.
                if (depth > 6) {
                  const wave = Math.sin(ty * 0.38 + waterNoise(tx * 0.05, ty * 0.05) * 6.0);
                  const patch = waterNoise(tx * 0.06 + 31.1, ty * 0.14 - 7.4);
                  if (wave > 0.84 && patch > 0.56) {
                    r = Math.min(255, r + 16);
                    g = Math.min(255, g + 22);
                    b = Math.min(255, b + 20);
                  } else if (wave < -0.82 && patch < 0.44) {
                    r = Math.max(0, r - 6);
                    g = Math.max(0, g - 8);
                    b = Math.max(0, b - 10);
                  }
                }
              }

              this.pixels[p] = Math.round(r);
              this.pixels[p + 1] = Math.round(g);
              this.pixels[p + 2] = Math.round(b);
              this.pixels[p + 3] = 255;
            }
          }
        }
      }
    }

    // Ponds with a gentle shallow-to-deep teal gradient and subtle bank rim.
    if (pondDist) {
      for (let ty = y * TEXELS_PER_TILE; ty < (y + high) * TEXELS_PER_TILE; ty++) {
        const srcRow = (texelsHigh - 1 - ty) * texelsWide;
        for (let tx = x * TEXELS_PER_TILE; tx < (x + wide) * TEXELS_PER_TILE; tx++) {
          if (!ponds[srcRow + tx]) continue;
          const idx = ty * texelsWide + tx;
          const d = pondDist[idx];
          const t = Math.min(1, d / 16);
          const p = idx * 4;
          let r = lerp(74, 34, t);
          let g = lerp(148, 92, t);
          let b = lerp(156, 134, t);
          if (d < 1.6) {
            r = lerp(r, 146, 0.35);
            g = lerp(g, 198, 0.35);
            b = lerp(b, 196, 0.35);
          } else if (waterNoise(tx * 0.16, ty * 0.28) > 0.78) {
            r += 12;
            g += 18;
            b += 18;
          }
          this.pixels[p] = Math.round(Math.min(255, r));
          this.pixels[p + 1] = Math.round(Math.min(255, g));
          this.pixels[p + 2] = Math.round(Math.min(255, b));
          this.pixels[p + 3] = 255;
        }
      }
    }
  }

  dispose() {
    this.texture.dispose();
  }
}

/** Each texel's distance to the bank of the pond it lies in, rows from the south, or null without ponds. */
function pondDistances(ponds: Uint8Array, width: number, height: number): Float32Array | null {
  if (!ponds.includes(1)) return null;
  const distances = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) distances[y * width + x] = ponds[(height - 1 - y) * width + x] ? 48 : 0;
  chamferDistance(distances, width, height);
  return distances;
}

/** Whether two byte arrays of the same length hold the same, compared four bytes at a time. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  const words = a.byteOffset % 4 || b.byteOffset % 4 ? 0 : a.length >> 2;
  const [left, right] = [new Uint32Array(a.buffer, a.byteOffset, words), new Uint32Array(b.buffer, b.byteOffset, words)];
  for (let i = 0; i < words; i++) if (left[i] !== right[i]) return false;
  for (let i = words * 4; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function groundContent({ map, levels, slopes, moisture, ladders, weights, water, ponds, roads, rock }: Painted, tileSize: number): Content {
  return [
    JSON.stringify([map.width, map.height, tileSize, ladders, roads, map.relief?.rockPieces ?? [], [...weights.keys()], !!rock]),
    ...[levels, map.relief?.levelCells ?? [], slopes, moisture, map.relief?.rockHeights ?? []].map((values) => Float64Array.from(values)),
    ...[...weights.values()].map((values) => new Uint8Array(values)),
    water, ponds, ...(rock ? [rock] : []),
  ];
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function waterNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Fast O(W*H) separable box blur for smooth SDF shoreline rounding. */
function separableBoxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const horiz = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x++) {
      sum += src[row + clamp(x, 0, width - 1)];
    }
    for (let x = 0; x < width; x++) {
      horiz[row + x] = sum / span;
      sum += src[row + clamp(x + radius + 1, 0, width - 1)] - src[row + clamp(x - radius, 0, width - 1)];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) {
      sum += horiz[clamp(y, 0, height - 1) * width + x];
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / span;
      sum += horiz[clamp(y + radius + 1, 0, height - 1) * width + x] - horiz[clamp(y - radius, 0, height - 1) * width + x];
    }
  }
  return out;
}

/** Two-pass 3-4 chamfer distance transform approximating Euclidean distance in texels. */
function chamferDistance(dist: Float32Array, width: number, height: number): void {
  const diag = Math.SQRT2;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y > 0) {
        const up = i - width;
        if (dist[up] + 1 < d) d = dist[up] + 1;
        if (x > 0 && dist[up - 1] + diag < d) d = dist[up - 1] + diag;
        if (x < width - 1 && dist[up + 1] + diag < d) d = dist[up + 1] + diag;
      }
      dist[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x < width - 1 && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y < height - 1) {
        const down = i + width;
        if (dist[down] + 1 < d) d = dist[down] + 1;
        if (x > 0 && dist[down - 1] + diag < d) d = dist[down - 1] + diag;
        if (x < width - 1 && dist[down + 1] + diag < d) d = dist[down + 1] + diag;
      }
      dist[i] = d;
    }
  }
}

/** Whether two lists hold the same numbers. */
function same(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export { srgbBytes };
