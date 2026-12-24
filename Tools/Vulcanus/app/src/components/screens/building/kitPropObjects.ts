import { resourceFolder } from '../../../store/useResourceInfoStore';
import { useEditorStore } from '../../../store/useEditorStore';
import { fileSystem } from '../../../lib/fileSystem';
import { loadKitImage } from '../../../lib/buildings/kitAssets';
import type { BuildingKit } from '../../../types/building';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { buildingColorFilter } from '../../../lib/buildings/buildingArt';
import { sliceInteriorTiles, type Pixels } from '../../../lib/buildings/interiorBake';
import { kitPropObjects, kitPropSprites, kitPropsTilesetId, padProp, propLayout } from '../../../lib/buildings/kitProps';

/** A prop's art as the game camera shows it: its pixels in the kit's colour grade. */
async function propArt(kit: ArchitectureKit, sprite: ArchitectureKit['sprites'][number]): Promise<Pixels> {
  const bitmap = await createImageBitmap(await loadKitImage(sprite.file));
  try {
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })!;
    context.filter = buildingColorFilter(kit.appearance.grade);
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/**
 * Makes each of the kit's props an object resource over a tileset of their art, so they can be placed on maps.
 * Making them again redraws the art and keeps the objects' names, descriptions and tags. Returns how many there are.
 */
export async function makeKitPropObjects(document: BuildingKit, kit: ArchitectureKit) {
  const state = useEditorStore.getState();
  const tileSize = state.project?.tileSize ?? kit.pixelsPerTile;
  if (tileSize !== kit.pixelsPerTile)
    throw new Error(`The project draws ${tileSize} px tiles but the kit ${kit.pixelsPerTile} px.`);
  const sprites = kitPropSprites(kit);
  if (!sprites.length) throw new Error('The kit has no standing furniture or clutter.');
  const images = await Promise.all(sprites.map(async (sprite) => ({
    image: padProp(await propArt(kit, sprite), propLayout(sprite, tileSize), tileSize),
  })));
  const sliced = sliceInteriorTiles(images, tileSize);

  const { sheet } = sliced;
  const canvas = new OffscreenCanvas(sheet.width, sheet.height);
  canvas.getContext('2d')!.putImageData(new ImageData(sheet.data, sheet.width, sheet.height), 0, 0);
  const png = await canvas.convertToBlob({ type: 'image/png' });
  const tilesetId = kitPropsTilesetId(document);
  const spriteSheet = await fileSystem.saveAsset(`${tilesetId.split(':').pop()}.png`, png, 'props');
  const tiles: Record<number, { spriteIndex: number; collision: { type: 'none' } }> = {};
  for (let index = 0; index < sliced.tileCount; index++) tiles[index] = { spriteIndex: index, collision: { type: 'none' } };
  // New ones lie beside the kit.
  const folderPath = resourceFolder('building-kit', document.id);
  const tileset = {
    version: 1, id: tilesetId, name: `${document.name} props`, spriteSheet, columns: sliced.columns,
    tileCount: sliced.tileCount, tiles, folderPath,
  };
  if (state.tilesets.has(tilesetId)) {
    await state.updateTileset(tilesetId, tileset);
    await state.loadSprite(spriteSheet, png);
  } else await state.addTileset(tileset);

  for (const object of kitPropObjects(document, sprites, sliced.layers, state.objects)) {
    if (useEditorStore.getState().objects.some(({ id }) => id === object.id)) {
      useEditorStore.getState().updateObject(object.id, object);
      await useEditorStore.getState().saveObject(object.id);
    } else await useEditorStore.getState().addObject({ ...object, folderPath });
  }
  return sprites.length;
}
