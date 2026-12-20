import type { Building } from '../../types/building';
import type { BuildingExtent } from './exteriorBake';
import { fileSystem } from '../fileSystem';
import { resourceIdToFileStem } from '../resourceIds';

/**
 * The extents the buildings' exterior bakes recorded (`exterior.vbake` in `buildings/baked/<building>/`), by building
 * ID. A building that is not baked, or was baked before bakes recorded an extent, has none.
 */
export async function loadBakedExtents(
  buildings: readonly Building[],
  idPrefix: string | undefined,
): Promise<Record<string, BuildingExtent>> {
  const extents: Record<string, BuildingExtent> = {};
  await Promise.all(
    buildings.map(async (building) => {
      const path = `buildings/baked/${resourceIdToFileStem(building.id, idPrefix)}/exterior.vbake`;
      let text: string;
      try {
        text = await (await fileSystem.loadAsset(path)).text();
      } catch {
        return; // Not baked yet.
      }
      const manifest: { extent?: BuildingExtent } = JSON.parse(text);
      if (manifest.extent) extents[building.id] = manifest.extent;
    }),
  );
  return extents;
}
