import type { Building } from '../../../types/building';
import type { ObjectDefinition } from '../../../types/object';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { FurnishingObject, PlacedObject } from '../../../lib/buildings/furnish';
import {
  interiorDrawOrder, interiorFrame, withPropShadows, type InteriorFrame, type Pixels, type PropShape,
} from '../../../lib/buildings/interiorBake';
import { renderInteriorFloor } from './interiorRender';

/** How the preview draws an object: its definition's tiles on its tileset's loaded sheet. */
export interface PreviewArt {
  sprite: CanvasImageSource;
  columns: number;
  tiles: ObjectDefinition['tiles'];
}

/**
 * The shapes of the objects standing on the floor, from their art, for their shadows. Rugs lie flat, hung objects
 * are on the wall, and what stands on furniture shades the furniture, so none of those cast one.
 */
export function propShapes(placed: PlacedObject[], objects: FurnishingObject[], art: (objectId: string) => PreviewArt | undefined,
  frame: InteriorFrame, tileSize: number): PropShape[] {
  return placed.flatMap(({ objectId, x, y, on, under }) => {
    const look = art(objectId);
    if (on || under || !look || objects.find(({ id }) => id === objectId)?.furnishing?.stance === 'wall-hung') return [];
    const width = (Math.max(...look.tiles.map((tile) => tile.x)) + 1) * tileSize;
    const height = (Math.max(...look.tiles.map((tile) => tile.y)) + 1) * tileSize;
    const context = new OffscreenCanvas(width, height).getContext('2d')!;
    for (const tile of look.tiles)
      context.drawImage(look.sprite,
        (tile.tileIndex % look.columns) * tileSize, Math.floor(tile.tileIndex / look.columns) * tileSize, tileSize, tileSize,
        tile.x * tileSize, tile.y * tileSize, tileSize, tileSize);
    const mask: Pixels = context.getImageData(0, 0, width, height);
    return [{ x: Math.round(x * tileSize), y: Math.round((y + frame.margin) * tileSize), mask }];
  });
}

/**
 * Draws a floor of the building as its bake would show it: the floor shaded beside the walls and under what stands
 * on it, then the furniture
 * placed on it, sorted with the walls. Writes nothing to the project. Objects whose sheet is not loaded yet are left
 * out. Stops without drawing when `active` turns false while the floor renders.
 */
export async function drawInteriorPreview({ canvas, building, kit, floor, placed, objects, art, active }: {
  canvas: HTMLCanvasElement;
  building: Building;
  kit: ArchitectureKit;
  floor: number;
  placed: PlacedObject[];
  objects: FurnishingObject[];
  art: (objectId: string) => PreviewArt | undefined;
  active: () => boolean;
}) {
  const tileSize = kit.pixelsPerTile;
  const frame = interiorFrame(building, kit);
  const [ground, walls] = await renderInteriorFloor(building, kit, frame, tileSize, floor);
  if (!active()) return;
  const { width, height } = ground.image;
  const wallSheet = new OffscreenCanvas(width, height);
  wallSheet.getContext('2d')!.putImageData(new ImageData(walls.image.data, width, height), 0, 0);
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = `${width * 2}px`;
  canvas.style.height = `${height * 2}px`;
  const context = canvas.getContext('2d')!;
  const shaded = withPropShadows(ground.image, propShapes(placed, objects, art, frame, tileSize), kit.appearance.interior);
  context.putImageData(new ImageData(shaded.data, width, height), 0, 0);
  // A hung object goes with the wall it hangs on, whose row is just above the floor cell below the object.
  const bottom = (objectId: string) => {
    const { footprint, furnishing, size } = objects.find(({ id }) => id === objectId)!;
    return furnishing?.stance === 'wall-hung' ? (furnishing.hang ?? 0) + size.depth : footprint.y + footprint.depth;
  };
  for (const step of interiorDrawOrder(walls, placed, bottom, frame, tileSize)) {
    if ('wall' in step) {
      const x = step.wall.column * tileSize;
      const y = step.wall.row * tileSize;
      context.drawImage(wallSheet, x, y, tileSize, tileSize, x, y, tileSize, tileSize);
      continue;
    }
    const { objectId, x, y } = placed[step.object];
    const look = art(objectId);
    if (!look) continue;
    for (const tile of look.tiles)
      context.drawImage(look.sprite,
        (tile.tileIndex % look.columns) * tileSize, Math.floor(tile.tileIndex / look.columns) * tileSize, tileSize, tileSize,
        Math.round((x + tile.x) * tileSize), Math.round((y + frame.margin + tile.y) * tileSize), tileSize, tileSize);
  }
}
