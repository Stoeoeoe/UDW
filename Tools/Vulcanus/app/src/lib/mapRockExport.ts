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

/** Exports `baked/<map stem>/rock.vrock` and its images/meshes beside the map when it contains rock. */
export async function exportMapRockIfNeeded(map: GameMap): Promise<void> {
  if (!mapHasRock(map)) return;
  const filename = fileSystem.resolveFilename(
    resourceRegistry.location.folder,
    resourceFileKey('location', map.id),
  );
  const stem = filename.slice(0, -resourceRegistry.location.extension.length);
  const { exportRock } = await import('../components/screens/map/bakeRock');
  await exportRock(map, `${resourceRegistry.location.folder}/baked/${stem}`);
}
