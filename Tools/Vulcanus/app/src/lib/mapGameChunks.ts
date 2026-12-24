import type { Map as GameMap } from '../types/schema';
import type { TerrainType } from '../types/editor';
import { buildMapGameMesh, cellColors, type MapGameMesh } from './mapGameMesh';
import { changedTiles, tileLevels } from './reliefCells';

/** Tiles each way of a part of the ground that is built, and built again, on its own. */
const CHUNK = 8;
/** The ground and the walls along its lines follow the cells this many tiles around them. */
const REACH = 1;

/** A number for each water mask, to tell whether a map's masks changed. */
const maskIds = new WeakMap<object, number>();
let nextMaskId = 1;
function maskId(mask: object) {
  if (!maskIds.has(mask)) maskIds.set(mask, nextMaskId++);
  return maskIds.get(mask);
}

/**
 * An outdoor map's terrain mesh (`mapGameMesh`) in parts, so that a change to some ground levels builds only the parts
 * around it again. Any other change builds them all, but for painting on a layer of a map whose painted ground is shown:
 * the flat colours that would follow it are hidden.
 */
export class MapGameChunks {
  private from: unknown[] = [];
  private layers: GameMap['layers'] | undefined;
  private levelCells: readonly number[] | undefined;
  private colors: Float32Array = new Float32Array(0);
  private chunks: MapGameMesh[] = [];

  update(map: GameMap, terrainTypes: readonly TerrainType[], tileSize: number, cliffColor: string | undefined, waterRevision: number,
    /** Whether the painted ground is shown over the tops. */
    painted = false,
    /** Optional RGB override (0..1) for sea cells, e.g. from a biome's oceanColor. */
    seaColor?: readonly number[]): MapGameMesh[] {
    const { width, height, relief } = map;
    const sea = relief ? tileLevels(relief, width).flatMap((level, tile) => (level < 0 ? [tile] : [])).join() : '';
    const water = map.layers.flatMap((layer) => (layer.kind === 'water' && layer.waterMask ? [maskId(layer.waterMask)] : [])).join();
    const seaKey = seaColor ? seaColor.join(',') : '';
    const from = [map.id, width, height, water, terrainTypes, tileSize, cliffColor, waterRevision, sea, relief?.slopes, relief?.ladders, seaKey];
    const same = from.every((part, at) => part === this.from[at]) && (painted || map.layers === this.layers) && !!this.levelCells && !!relief;
    if (same && this.levelCells === relief.levelCells) return this.chunks;

    const wide = Math.ceil(width / CHUNK);
    const all = Array.from({ length: wide * Math.ceil(height / CHUNK) }, (_, chunk) => chunk);
    let stale: Iterable<number> = all;
    if (same) {
      const near = new Set<number>();
      for (const tile of changedTiles(this.levelCells!, relief.levelCells, width))
        for (const dy of [-REACH, 0, REACH])
          for (const dx of [-REACH, 0, REACH]) {
            const x = Math.min(Math.max((tile % width) + dx, 0), width - 1);
            const y = Math.min(Math.max(Math.floor(tile / width) + dy, 0), height - 1);
            near.add(Math.floor(y / CHUNK) * wide + Math.floor(x / CHUNK));
          }
      stale = near;
    } else {
      this.colors = cellColors(map, terrainTypes, tileSize, seaColor);
      this.layers = map.layers;
    }

    const chunks = same ? [...this.chunks] : [];
    for (const chunk of stale) {
      const [x, y] = [(chunk % wide) * CHUNK, Math.floor(chunk / wide) * CHUNK];
      chunks[chunk] = buildMapGameMesh(map, terrainTypes, tileSize, cliffColor, [x, y, x + CHUNK, y + CHUNK], this.colors);
    }
    this.from = from;
    this.levelCells = relief?.levelCells;
    return (this.chunks = chunks);
  }
}
