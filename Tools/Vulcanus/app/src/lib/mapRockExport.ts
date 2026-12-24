import type { Map as GameMap } from '../types/schema';
import { fileSystem } from './fileSystem';
import { resourceFileKey, resourceRegistry } from './resourceRegistry';

/** Whether the map has painted rock or placed rock pieces that need a `rock.vrock` bake for Unity. */
export function mapHasRock(map: GameMap): boolean {
  return Boolean(
    map.relief?.rockHeights?.some((height) => height > 0) ||
      (map.relief?.rockPieces && map.relief.rockPieces.length > 0),
  );
}

/** Writes what the game needs baked from the map, into `maps/baked/<map stem>/` wherever the map lies: its rock and its cliffs. */
export async function exportMapBakes(map: GameMap): Promise<void> {
  if (!mapHasRock(map) && !map.relief) return;
  const path = fileSystem.resolvePath(resourceRegistry.location.folder, resourceFileKey('location', map.id));
  const stem = path.slice(path.lastIndexOf('/') + 1, -resourceRegistry.location.extension.length);
  const folder = `${resourceRegistry.location.folder}/baked/${stem}`;
  if (mapHasRock(map)) {
    const { exportRock } = await import('../components/screens/map/bakeRock');
    await exportRock(map, folder);
  }
  if (map.relief) {
    const { exportCliffs } = await import('./cliffExport');
    await exportCliffs(map, folder);
  }
}
