import { useEditorStore } from '../../../store/useEditorStore';
import { fileSystem } from '../../../lib/fileSystem';
import { validateMapFloors } from '../../../lib/mapFloors';
import type { Building } from '../../../types/building';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import {
  bakeInteriorMap,
  bakedProps,
  buildingPassages,
  interiorFloorId,
  interiorFrame,
  interiorMapId,
  interiorTileset,
  interiorTilesetId,
  cutawayWalls,
  sliceInteriorTiles,
  wallCollisions,
  withBuildingDoors,
  withPropShadows,
  type Placement,
} from '../../../lib/buildings/interiorBake';
import { renderInteriorFloors } from './interiorRender';
import { asDrawn, furnishFloor, type UnplacedRule } from '../../../lib/buildings/furnish';
import { furnishingCatalog } from './furnishingCatalog';
import { propShapes } from './interiorPreview';

/**
 * Bakes the building's floors into its interior map: a tileset drawn for the building, a floor and a walls layer per
 * floor, solid walls, and stairs between floors. Where the building is placed, its doors lead between the interior
 * and that map. Creates the map and links it on the first bake; later bakes replace only baked content. Returns the
 * interior map's ID, and the furnishing rules that could not place everything.
 */
export async function bakeInterior(building: Building, kit: ArchitectureKit) {
  const state = useEditorStore.getState();
  const tileSize = state.project?.tileSize ?? kit.pixelsPerTile;
  if (tileSize !== kit.pixelsPerTile)
    throw new Error(`The project draws ${tileSize} px tiles but the kit ${kit.pixelsPerTile} px.`);
  const frame = interiorFrame(building, kit);
  const furnishing = furnishingCatalog(useEditorStore.getState(), building, tileSize);
  const furnished = building.floors.map((_, index) => {
    const { placed, unplaced } = furnishFloor(building, index, furnishing.roomKinds, furnishing.objects,
      cutawayWalls(kit));
    return { placed: asDrawn(placed), unplaced };
  });
  const rendered = await renderInteriorFloors(building, kit, frame, tileSize);
  // The furniture's shadows are part of the floor, so the floor tiles carry them.
  const { objects: definitions, tilesets, loadedSprites } = useEditorStore.getState();
  const art = (objectId: string) => {
    const object = definitions.find(({ id }) => id === objectId);
    const tileset = object && tilesets.get(object.tilesetId);
    const sprite = tileset && loadedSprites.get(tileset.spriteSheet);
    return object && tileset && sprite ? { sprite, columns: tileset.columns, tiles: object.tiles } : undefined;
  };
  const images = rendered.map((image) => {
    if (image.part !== 'floor') return image;
    const { placed } = furnished[building.floors.findIndex((_, index) => interiorFloorId(index) === image.floor)];
    return { ...image, image: withPropShadows(image.image, propShapes(placed, furnishing.objects, art, frame, tileSize),
      kit.appearance.interior) };
  });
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
  const { maps, currentMap } = useEditorStore.getState();
  const existing = maps.find(({ id }) => id === mapId);
  // The map being edited holds its latest changes.
  const latest = maps.map((map) => (map.id === currentMap?.id ? currentMap : map));
  const placedOn = latest.find((map) => map.layers.some((layer) =>
    layer.buildings?.some(({ buildingId }) => buildingId === building.id)));
  const placement: Placement | undefined = placedOn && {
    map: placedOn,
    instance: placedOn.layers.flatMap((layer) => layer.buildings ?? []).find(({ buildingId }) => buildingId === building.id)!,
  };
  const passages = buildingPassages(building, frame, tileSize, mapId, placement);
  const unplaced: (UnplacedRule & { floor: number })[] = [];
  const props = furnished.map(({ placed, unplaced: missing }, index) => {
    unplaced.push(...missing.map((entry) => ({ ...entry, floor: index })));
    return { floor: interiorFloorId(index), ...bakedProps(placed, index, frame, tileSize, definitions) };
  }).filter(({ standing, on, rugs }) => standing.length || on.length || rugs.length);
  const map = bakeInteriorMap({
    building,
    existing,
    frame,
    tilesetId,
    layers: images.map(({ floor, part }, index) => ({ floor, part, data: sliced.layers[index] })),
    collisions: wallCollisions(building, frame, tileSize, passages.openDoors),
    passages: passages.inside,
    props,
  });
  // Hand content left on a floor the building no longer has would not load.
  validateMapFloors(map);
  await useEditorStore.getState().overwriteMap(map);
  if (placedOn && passages.outside) await useEditorStore.getState().overwriteMap(withBuildingDoors(placedOn, building, passages.outside));
  if (building.interiorMapId !== map.id) state.updateBuilding(building.id, { interiorMapId: map.id });
  return { mapId: map.id, unplaced };
}
