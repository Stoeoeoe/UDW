import { useEditorStore } from '../../../store/useEditorStore';
import { fileSystem } from '../../../lib/fileSystem';
import { validateMapFloors } from '../../../lib/mapFloors';
import type { Building } from '../../../types/building';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import {
  bakeInteriorMap,
  interiorFrame,
  interiorMapId,
  interiorTileset,
  interiorTilesetId,
  sliceInteriorTiles,
  wallCollisions,
} from '../../../lib/buildings/interiorBake';
import { renderInteriorFloors } from './interiorRender';

/**
 * Bakes the building's floors into its interior map: a tileset drawn for the building, a floor and a walls layer per
 * floor, and solid walls. Creates the map and links it on the first bake; later bakes replace only baked content.
 * Returns the interior map's ID.
 */
export async function bakeInterior(building: Building, kit: ArchitectureKit) {
  const state = useEditorStore.getState();
  const tileSize = state.project?.tileSize ?? kit.pixelsPerTile;
  if (tileSize !== kit.pixelsPerTile)
    throw new Error(`The project draws ${tileSize} px tiles but the kit ${kit.pixelsPerTile} px.`);
  const frame = interiorFrame(building, kit);
  const images = await renderInteriorFloors(building, kit, frame, tileSize);
  const sliced = sliceInteriorTiles(images, tileSize);

  const { sheet } = sliced;
  const canvas = new OffscreenCanvas(sheet.width, sheet.height);
  canvas.getContext('2d')!.putImageData(new ImageData(sheet.data, sheet.width, sheet.height), 0, 0);
  const png = await canvas.convertToBlob({ type: 'image/png' });
  const tilesetId = interiorTilesetId(building);
  const spriteSheet = await fileSystem.saveAsset(`${tilesetId.split(':').pop()}.png`, png, 'interiors');
  const tileset = interiorTileset(building, spriteSheet, sliced);
  if (state.tilesets.has(tilesetId)) {
    await state.updateTileset(tilesetId, tileset);
    await state.loadSprite(spriteSheet, png);
  } else await state.addTileset(tileset);

  const mapId = building.interiorMapId ?? interiorMapId(building);
  const existing = useEditorStore.getState().maps.find(({ id }) => id === mapId);
  const map = bakeInteriorMap({
    building,
    existing,
    frame,
    tilesetId,
    layers: images.map(({ floor, part }, index) => ({ floor, part, data: sliced.layers[index] })),
    collisions: wallCollisions(building, frame, tileSize),
  });
  // Hand content left on a floor the building no longer has would not load.
  validateMapFloors(map);
  await useEditorStore.getState().overwriteMap(map);
  if (building.interiorMapId !== map.id) state.updateBuilding(building.id, { interiorMapId: map.id });
  return map.id;
}
