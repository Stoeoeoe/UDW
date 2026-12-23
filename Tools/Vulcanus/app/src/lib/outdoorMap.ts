import type { Map as GameMap } from '../types/schema';

export function isOutdoorMap(map: GameMap | null | undefined): boolean {
  if (!map) return false;
  if (map.format) return map.format === 'outdoor';
  return map.metadata?.locationType !== 'Indoor';
}
