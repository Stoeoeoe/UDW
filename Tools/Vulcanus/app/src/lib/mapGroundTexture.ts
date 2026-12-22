import * as THREE from 'three';
import type { Map as GameMap } from '../types/schema';
import { CELLS_PER_TILE, usesGroundWeights } from './groundWeights';
import {
  groundPainter, groundRoads, groundShore, TEXELS_PER_TILE, type GroundPalette, type GroundRoad, type GroundShore, type GroundSource,
} from './groundPaint';
import { POND_COLOR, SEA_COLOR, WATER_SEA, waterCells } from './mapGameMesh';
import { rockFootprint, rockSurface } from './rockMesh';
import { getWaterBitmap } from './waterMaskCache';

/**
 * Tiles repainted around a changed tile: sand rounding, outline smoothing and blends reach this far, and so do a pond's
 * bank and the details whose stamp or clearance covers the tile.
 */
const REPAINT_MARGIN = 2;
const TEXELS_PER_CELL = TEXELS_PER_TILE / CELLS_PER_TILE;

/** Tiles of the map as [x, y, width, height], from the south-west. */
export type GroundBlock = [number, number, number, number];

/** What the ground was last painted from, to find the tiles a change touched. */
interface Painted {
  map: GameMap;
  palette: GroundPalette;
  levels: number[];
  slopes: number[];
  moisture: number[];
  ladders: string;
  weights: Map<string, Uint8Array>;
  water: Uint8Array;
  /** Every pond's water, a byte per texel, rows from the north. */
  ponds: Uint8Array;
  roads: GroundRoad[];
  /** The texels rock covers on a map with sea, where it changes the beach; else null. */
  rock: Uint8Array | null;
}

/**
 * An outdoor map's ground as the game paints it (`groundPaint`), one texel per world texel, rows from the south, with
 * sea and ponds in their game-view colours over it: the sea by cell, as the mesh draws it, and ponds by texel, so
 * their banks meet the water. After a change only the tiles around the changed ones are
 * painted again, so painting with a brush stays quick.
 */
export class MapGroundTexture {
  readonly texture: THREE.DataTexture;
  private readonly pixels: Uint8Array;
  private painted: Painted | null = null;
  /** The tiles `sketchCoast` coloured since the last update, and whether each shows sea. */
  private readonly sketched = new Map<number, boolean>();
  /** The coast last measured, kept while the relief and the palette stay the same. */
  private shore: GroundShore | null = null;

  constructor(readonly width: number, readonly height: number) {
    this.pixels = new Uint8Array(width * TEXELS_PER_TILE * height * TEXELS_PER_TILE * 4);
    this.texture = new THREE.DataTexture(this.pixels, width * TEXELS_PER_TILE, height * TEXELS_PER_TILE, THREE.RGBAFormat);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
  }

  /** Paints what changed since the last update, and says whether anything did. Throws where the palette cannot paint the map. */
  update(map: GameMap, palette: GroundPalette, tileSize: number): GroundBlock | null {
    if (map.width !== this.width || map.height !== this.height) throw new Error('The ground texture is for another map size.');
    // A map without painted heights is flat ground at level 0.
    const flat = new Array<number>(map.width * map.height).fill(0);
    const relief = map.relief ?? { levels: flat, slopes: flat, ladders: [] };
    const ground = map.layers.find((layer) => usesGroundWeights(map, layer))?.groundWeights?.materials ?? [];
    const rock = rockSurface(map);
    const next: Painted = {
      map,
      palette,
      levels: [...relief.levels],
      slopes: [...relief.slopes],
      moisture: [...(relief.moisture ?? [])],
      ladders: JSON.stringify(relief.ladders),
      weights: new Map(ground.map(({ terrainId, weights }) => [terrainId, Uint8Array.from(weights)])),
      water: waterCells(map, tileSize),
      ponds: this.ponds(map),
      roads: groundRoads(map.spatialPrimitives?.paths ?? [], map.height),
      rock: rock && relief.levels.some((level) => level < 0) ? rockFootprint(rock, map.width, map.height) : null,
    };
    const block: GroundBlock | null = this.sketched.size ? [0, 0, this.width, this.height] : this.changedBlock(this.painted, next);
    const before = this.painted;
    this.painted = next;
    this.sketched.clear();
    if (!block) return null;

    const source: GroundSource = {
      width: map.width,
      height: map.height,
      levels: next.levels,
      slopes: next.slopes,
      ladders: relief.ladders,
      moisture: relief.moisture,
      weights: ground,
      ponds: [next.ponds],
      roads: next.roads,
      rock: next.rock,
    };
    const [x, y, wide, high] = block;
    const sameRelief = before && !this.rockChangedBySea(before, next) && before.palette === palette && before.ladders === next.ladders
      && before.levels.every((level, tile) => level === next.levels[tile] && before.slopes[tile] === next.slopes[tile]);
    if (!sameRelief) this.shore = groundShore(source, palette);
    groundPainter(source, palette, this.shore).paint(this.pixels, x, y, wide, high);
    this.paintWater(next, block);
    this.texture.needsUpdate = true;
    return block;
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

  /** The tiles to paint again, as [x, y, width, height], or null when nothing changed. */
  private changedBlock(before: Painted | null, after: Painted): GroundBlock | null {
    const whole: GroundBlock = [0, 0, this.width, this.height];
    if (!before || before.palette !== after.palette || before.ladders !== after.ladders
      || before.moisture.length !== after.moisture.length || this.rockChangedBySea(before, after)
      || before.weights.size !== after.weights.size || [...after.weights.keys()].some((id) => !before.weights.has(id)))
      return whole;
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    const mark = (tileX: number, tileY: number) => {
      left = Math.min(left, tileX);
      bottom = Math.min(bottom, tileY);
      right = Math.max(right, tileX);
      top = Math.max(top, tileY);
    };
    // A changed coastline moves every texel's distance inland, which shore variations and beach details follow: a tile
    // changed by the sea, whose outline the sea's edge follows, repaints the whole ground.
    for (let tile = 0; tile < this.width * this.height; tile++)
      if (before.levels[tile] !== after.levels[tile] || before.slopes[tile] !== after.slopes[tile]) {
        if (this.bySea(before, after, tile)) return whole;
        mark(tile % this.width, Math.floor(tile / this.width));
      } else if (before.moisture[tile] !== after.moisture[tile]) mark(tile % this.width, Math.floor(tile / this.width));
    const cellsWide = this.width * CELLS_PER_TILE;
    const cellsHigh = this.height * CELLS_PER_TILE;
    for (let cell = 0; cell < cellsWide * cellsHigh; cell++) {
      const cx = cell % cellsWide;
      const cy = Math.floor(cell / cellsWide);
      // Weights run from the north, water from the south.
      const stored = (cellsHigh - 1 - cy) * cellsWide + cx;
      let changed = before.water[cell] !== after.water[cell];
      for (const [id, weights] of after.weights) changed ||= before.weights.get(id)![stored] !== weights[stored];
      if (changed) mark(Math.floor(cx / CELLS_PER_TILE), Math.floor(cy / CELLS_PER_TILE));
    }
    // A changed road repaints the tiles it covered and covers, with the reach of its edge and trail patches.
    const roadKey = (road: GroundRoad) => JSON.stringify(road);
    const kept = new Set(before.roads.map(roadKey));
    const now = new Set(after.roads.map(roadKey));
    for (const road of [...before.roads.filter((road) => !now.has(roadKey(road))), ...after.roads.filter((road) => !kept.has(roadKey(road)))]) {
      const reach = (road.width * 1.12) / 2 + 1;
      for (const [x, y] of road.points) {
        mark(clamp(Math.floor(x - reach), 0, this.width - 1), clamp(Math.floor(y - reach), 0, this.height - 1));
        mark(clamp(Math.floor(x + reach), 0, this.width - 1), clamp(Math.floor(y + reach), 0, this.height - 1));
      }
    }
    const texelsWide = this.width * TEXELS_PER_TILE;
    const texelsHigh = this.height * TEXELS_PER_TILE;
    for (let texel = 0; texel < after.ponds.length; texel++)
      if (before.ponds[texel] !== after.ponds[texel])
        mark(Math.floor((texel % texelsWide) / TEXELS_PER_TILE), Math.floor((texelsHigh - 1 - Math.floor(texel / texelsWide)) / TEXELS_PER_TILE));
    if (right < left) return null;
    left = Math.max(left - REPAINT_MARGIN, 0);
    bottom = Math.max(bottom - REPAINT_MARGIN, 0);
    right = Math.min(right + REPAINT_MARGIN, this.width - 1);
    top = Math.min(top + REPAINT_MARGIN, this.height - 1);
    return [left, bottom, right - left + 1, top - bottom + 1];
  }

  /** Whether the tile or one beside it is sea, before or after. */
  private bySea(before: Painted, after: Painted, tile: number): boolean {
    const [x, y] = [tile % this.width, Math.floor(tile / this.width)];
    for (let ny = Math.max(y - 1, 0); ny <= Math.min(y + 1, this.height - 1); ny++)
      for (let nx = Math.max(x - 1, 0); nx <= Math.min(x + 1, this.width - 1); nx++)
        if (before.levels[ny * this.width + nx] < 0 || after.levels[ny * this.width + nx] < 0) return true;
    return false;
  }

  /** Whether the rock changed by the sea, where it changes the beach; rock further inland leaves the beach alone. */
  private rockChangedBySea(before: Painted, after: Painted): boolean {
    const texelsWide = this.width * TEXELS_PER_TILE;
    for (let texel = 0; texel < this.width * this.height * TEXELS_PER_TILE ** 2; texel++) {
      if ((before.rock?.[texel] ?? 0) === (after.rock?.[texel] ?? 0)) continue;
      const tile = Math.floor(texel / texelsWide / TEXELS_PER_TILE) * this.width + Math.floor((texel % texelsWide) / TEXELS_PER_TILE);
      if (this.bySea(before, after, tile)) return true;
    }
    return false;
  }

  /** Every water layer's mask in one, copied: a brush stroke edits the layer's bitmap in place. */
  private ponds(map: GameMap): Uint8Array {
    const ponds = new Uint8Array(this.width * TEXELS_PER_TILE * this.height * TEXELS_PER_TILE);
    for (const layer of map.layers) {
      if (layer.kind !== 'water' || !layer.waterMask) continue;
      const mask = getWaterBitmap(layer.id, layer.waterMask);
      if (mask.length !== ponds.length) throw new Error(`Water layer '${layer.name}' is not one pixel per texel of the map.`);
      for (let i = 0; i < mask.length; i++) if (mask[i]) ponds[i] = 1;
    }
    return ponds;
  }

  private paintWater({ water, ponds }: Painted, [x, y, wide, high]: GroundBlock) {
    const sea = srgbBytes(SEA_COLOR);
    const pond = srgbBytes(POND_COLOR);
    const cellsWide = this.width * CELLS_PER_TILE;
    const texelsWide = this.width * TEXELS_PER_TILE;
    const texelsHigh = this.height * TEXELS_PER_TILE;
    for (let cy = y * CELLS_PER_TILE; cy < (y + high) * CELLS_PER_TILE; cy++)
      for (let cx = x * CELLS_PER_TILE; cx < (x + wide) * CELLS_PER_TILE; cx++) {
        if (water[cy * cellsWide + cx] !== WATER_SEA) continue;
        for (let ty = cy * TEXELS_PER_CELL; ty < (cy + 1) * TEXELS_PER_CELL; ty++)
          for (let tx = cx * TEXELS_PER_CELL; tx < (cx + 1) * TEXELS_PER_CELL; tx++)
            this.pixels.set(sea, (ty * texelsWide + tx) * 4);
      }
    for (let ty = y * TEXELS_PER_TILE; ty < (y + high) * TEXELS_PER_TILE; ty++)
      for (let tx = x * TEXELS_PER_TILE; tx < (x + wide) * TEXELS_PER_TILE; tx++)
        if (ponds[(texelsHigh - 1 - ty) * texelsWide + tx]) this.pixels.set(pond, (ty * texelsWide + tx) * 4);
  }

  dispose() {
    this.texture.dispose();
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** A game-view colour (linear, as the mesh's vertex colours are) as sRGB bytes for the texture. */
export function srgbBytes(linear: readonly number[]): Uint8Array {
  const color = new THREE.Color().setRGB(linear[0], linear[1], linear[2], THREE.LinearSRGBColorSpace);
  const srgb = { r: 0, g: 0, b: 0 };
  color.getRGB(srgb, THREE.SRGBColorSpace);
  return Uint8Array.from([srgb.r, srgb.g, srgb.b, 1].map((channel) => Math.round(channel * 255)));
}
