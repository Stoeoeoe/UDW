import type { EditorStore } from '../../../store/useEditorStore';
import type { Building } from '../../../types/building';
import { furnishingObjects } from '../../../lib/buildings/furnish';

/**
 * What furnishes a building's rooms: its kit's room kinds and the project's objects. An object blocks where its
 * tileset's tiles collide.
 */
export function furnishingCatalog(
  { objects, tilesets, buildingKits }: Pick<EditorStore, 'objects' | 'tilesets' | 'buildingKits'>,
  building: Building,
  tileSize: number,
) {
  return {
    roomKinds: buildingKits.find(({ id }) => id === building.kit)?.roomKinds ?? [],
    objects: furnishingObjects(objects, (object, index) =>
      (tilesets.get(object.tilesetId)?.tiles[index]?.collision?.type ?? 'none') !== 'none', tileSize),
  };
}
