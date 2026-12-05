import type { ObjectDefinition } from '../types/object';
import type { Tileset } from '../types/schema';
import { tileIndex } from './islandGeography';
import type { IslandCandidate } from './islandPlanningModel';
import { islandSlope } from './islandRelief';

export function isIslandSceneryObject(object: ObjectDefinition, tileset: Tileset | undefined) {
  return Boolean(tileset && object.tiles.length && object.tiles.every(({ tileIndex }) => {
    const collision = tileset.tiles[tileIndex]?.collision;
    return tileIndex >= 0 && tileIndex < tileset.tileCount &&
      (!collision || collision.type === 'none');
  }));
}

export function islandSiteScenery({ width, height, terrain, slopes, instances, provenance }: IslandCandidate) {
  const index = (tile: { x: number; y: number }) => tileIndex(tile, width);
  const reserved = new Set(instances.flatMap(({ anchor, footprint, corridor }) =>
    [anchor, ...footprint, ...corridor].map(index),
  ));
  return provenance.specification.intent.requests.flatMap(({ id, placement }) => {
    if (placement.kind !== 'population' || placement.distribution.kind !== 'site') return [];
    const site = instances.find(({ request }) => request === id);
    if (!site) return [];
    return (placement.distribution.scenery ?? []).map(({ object, east, north }, item) => {
      const position = { x: site.anchor.x + east, y: site.anchor.y + north };
      const tile = { x: Math.floor(position.x + 0.5), y: Math.floor(position.y + 0.5) };
      const cell = index(tile);
      const placed = tile.x >= 0 && tile.x < width && tile.y >= 0 && tile.y < height &&
        terrain[cell] === 1 && (!slopes || slopes[cell] === islandSlope.flat) && !reserved.has(cell);
      return { id: `scenery.${id}.${item + 1}`, object, position, placed };
    });
  });
}
