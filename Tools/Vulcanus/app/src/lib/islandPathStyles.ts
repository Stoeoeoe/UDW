import { noiseField, randomStream, tileIndex } from './islandGeography';
import type { IslandCandidate, IslandPathStyle, Tile } from './islandPlanningModel';
import { pickWeighted } from './weightedChoice';

export function selectedIslandPathStyle({ seed, specification }: IslandCandidate['provenance']) {
  const { pathStyles } = specification.intent;
  return pathStyles && pickWeighted(pathStyles, randomStream(seed, 'island-path-style'));
}

export function paintPathNetwork(
  {
    width,
    height,
    terrain,
    instances,
    provenance,
  }: Pick<IslandCandidate, 'width' | 'height' | 'terrain' | 'instances' | 'provenance'>,
  routes: { tiles: Tile[] }[],
  style: IslandPathStyle,
) {
  const random = randomStream(provenance.seed, 'path-surface');
  const index = (tile: Tile) => tileIndex(tile, width);
  const path = new Map<number, Tile>();
  for (const { tiles } of routes) for (const tile of tiles) path.set(index(tile), tile);

  if (style === 'scattered') {
    const wear = noiseField(width, height, 3, random);
    for (const [cell, tile] of path) if (wear(tile) >= 0.5) terrain[cell] = 2;
    return;
  }

  for (const cell of path.keys()) terrain[cell] = 2;
  if (style !== 'deadEnds' || !path.size) return;

  // A spur may touch existing dirt only at its start and may not reconnect to itself.
  const occupied = new Set(
    instances.flatMap(({ anchor, footprint }) => [anchor, ...footprint]).map(index),
  );
  const neighbors = ({ x, y }: Tile) =>
    [
      { x: x + 1, y },
      { x: x - 1, y },
      { x, y: y + 1 },
      { x, y: y - 1 },
    ].filter((point) => point.x >= 0 && point.y >= 0 && point.x < width && point.y < height);
  const starts = [...path.values()];
  const first = Math.floor(random() * starts.length);
  const desiredLength = 4 + Math.floor(random() * 4);
  let longest: number[] = [];

  for (let i = 0; i < starts.length; i++) {
    let current = starts[(i + first) % starts.length];
    const spur = new Set<number>();
    while (spur.size < desiredLength) {
      const next = neighbors(current).filter((tile) => {
        const cell = index(tile);
        return (
          terrain[cell] === 1 &&
          !occupied.has(cell) &&
          !spur.has(cell) &&
          neighbors(tile).filter((neighbor) => {
            const adjacent = index(neighbor);
            return terrain[adjacent] === 2 || spur.has(adjacent);
          }).length === 1
        );
      });
      if (!next.length) break;
      current = next[Math.floor(random() * next.length)];
      spur.add(index(current));
    }
    if (spur.size > longest.length) longest = [...spur];
    if (longest.length === desiredLength) break;
  }
  if (longest.length >= 3) for (const cell of longest) terrain[cell] = 2;
}
