import { resourceFolder } from '../../../store/useResourceInfoStore';
import { fileSystem } from '../../../lib/fileSystem';
import { resourceIdToFileStem } from '../../../lib/resourceIds';
import { useEditorStore } from '../../../store/useEditorStore';
import type { Tileset } from '../../../types/schema';
import type { ObjectDefinition } from '../../../types/object';
import type { Plant } from '../../../lib/plants';
import { cropPlant } from './plantRender';

/** A baked plant is an ordinary one-tile-wide object, ready for an Island Element's object reference. */
export async function bakePlant(plant: Plant, canvas: HTMLCanvasElement, projectPath: string) {
  const editor = useEditorStore.getState();
  const tileSize = editor.project!.tileSize;
  const assertProject = () => {
    if (useEditorStore.getState().projectPath !== projectPath) throw new Error('The project changed during the bake.');
  };
  assertProject();
  const sheet = cropPlant(canvas, tileSize, plant.spriteSize);
  const stem = resourceIdToFileStem(plant.id, editor.project!.idPrefix);
  const spriteSheet = `assets/plants/${stem}_plant_tiles.png`;
  const tilesetId = `${plant.id}-plant-art`;
  const existing = editor.objects.find(object => object.id === plant.id);
  const existingTileset = editor.tilesets.get(tilesetId);
  if ((existing && existing.tilesetId !== tilesetId) ||
      (existingTileset && existingTileset.spriteSheet !== spriteSheet))
    throw new Error(`The bake would replace unrelated content for ${plant.id}.`);
  if (existing && existing !== editor.savedObjects[existing.id] &&
      JSON.stringify(existing) !== JSON.stringify(editor.savedObjects[existing.id]))
    throw new Error('Save or discard changes to the baked object before replacing it.');

  const rows = sheet.height / tileSize;
  const tileset: Tileset = {
    version: 1, id: tilesetId, name: plant.name, spriteSheet, columns: 1, tileCount: rows,
    tiles: Object.fromEntries(Array.from({ length: rows }, (_, i) => [
      i, i === rows - 1 ? { collision: { type: 'full' } } : { pivotY: rows - i },
    ])),
  };
  const object: ObjectDefinition = {
    ...existing, formatVersion: 1, id: plant.id, name: existing?.name ?? plant.name,
    tilesetId, tags: existing?.tags ?? ['nature'], windPixels: plant.windPixels || undefined,
    tiles: Array.from({ length: rows }, (_, y) => ({ x: 0, y, tileIndex: y })),
  };
  // New ones lie beside the plant.
  const folderPath = resourceFolder('plant', plant.id);
  const png = await new Promise<Blob>((resolve, reject) =>
    sheet.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the plant PNG.'))));
  assertProject();
  await fileSystem.saveProjectFile(spriteSheet, png);
  assertProject();
  if (existingTileset) await editor.updateTileset(tilesetId, tileset, true);
  else await editor.addTileset({ ...tileset, folderPath });
  assertProject();
  await editor.loadSprite(spriteSheet, png);
  assertProject();
  if (existing) {
    editor.updateObject(object.id, object);
    await editor.saveObject(object.id);
  } else {
    await editor.addObject({ ...object, folderPath });
  }
  return object.id;
}
