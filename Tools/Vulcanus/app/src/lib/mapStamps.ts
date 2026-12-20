import type { Layer, StampInstance, Tileset } from '../types/schema';

type Cell = { x: number; y: number };
export type StampSource = Pick<StampInstance, 'tilesetId' | 'tileX' | 'tileY' | 'width' | 'height'>;

export function createStampInstanceId(): string {
  return `stamp_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/** The rectangle around the tiles selected in a tileset, or null when none is selected. */
export function stampSource(tileset: Tileset, tileIndices: readonly number[]): StampSource | null {
  if (tileIndices.length === 0) return null;
  const xs = tileIndices.map((index) => index % tileset.columns);
  const ys = tileIndices.map((index) => Math.floor(index / tileset.columns));
  const tileX = Math.min(...xs);
  const tileY = Math.min(...ys);
  return {
    tilesetId: tileset.id,
    tileX,
    tileY,
    width: Math.max(...xs) - tileX + 1,
    height: Math.max(...ys) - tileY + 1,
  };
}

/** The topmost stamp covering the map tile. */
export function stampAt(layer: Layer, tile: Cell): StampInstance | undefined {
  return [...(layer.stamps ?? [])]
    .reverse()
    .find(
      (stamp) =>
        tile.x >= stamp.x && tile.y >= stamp.y && tile.x < stamp.x + stamp.width && tile.y < stamp.y + stamp.height,
    );
}

/** Each tile of the stamp: its index in the tileset and its offset from the stamp's north-west tile. */
export function stampTiles(stamp: StampSource, columns: number): { tileIndex: number; dx: number; dy: number }[] {
  const tiles = [];
  for (let dy = 0; dy < stamp.height; dy++)
    for (let dx = 0; dx < stamp.width; dx++)
      tiles.push({ tileIndex: (stamp.tileY + dy) * columns + stamp.tileX + dx, dx, dy });
  return tiles;
}
