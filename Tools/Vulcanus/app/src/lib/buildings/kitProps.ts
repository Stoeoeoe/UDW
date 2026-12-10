import type { BuildingKit } from '../../types/building';
import type { ObjectDefinition } from '../../types/object';
import type { ArchitectureKit } from './architectureKit';
import type { Pixels } from './interiorBake';

type Sprite = ArchitectureKit['sprites'][number];

/** The kit's props: standing furniture and clutter. Wall-hung art stays with the walls. */
export const kitPropSprites = (kit: Pick<ArchitectureKit, 'sprites'>) =>
  kit.sprites.filter(({ placement, category }) =>
    placement === 'billboard' && (category === 'furniture' || category === 'clutter'));

export const kitPropsTilesetId = (kit: Pick<BuildingKit, 'id'>) => `${kit.id}_props`;
export const kitPropObjectId = (kit: Pick<BuildingKit, 'id'>, sprite: Pick<Sprite, 'id'>) => `${kit.id}_${sprite.id}`;

/**
 * The whole tiles a prop takes and where its art sits in them. Objects stand on the middle of their bottom edge, so
 * the art's anchor pixel goes to the bottom row, centred across the columns.
 */
export function propLayout({ pixels: [width, height], anchorPixels: [anchorX, anchorY] }: Sprite, tileSize: number) {
  let columns = Math.max(1, Math.ceil(width / tileSize));
  const left = () => Math.round((columns * tileSize) / 2 - anchorX);
  while (left() < 0 || left() + width > columns * tileSize) columns++;
  const rows = Math.max(1, Math.ceil((anchorY + 1) / tileSize), Math.ceil(height / tileSize));
  return { columns, rows, left: left(), top: rows * tileSize - 1 - Math.floor(anchorY) };
}

/** The prop's art placed on its tiles, transparent around it. */
export function padProp(art: Pixels, layout: ReturnType<typeof propLayout>, tileSize: number): Pixels {
  const width = layout.columns * tileSize;
  const height = layout.rows * tileSize;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < art.height; y++) {
    const row = layout.top + y;
    if (row < 0 || row >= height) continue;
    data.set(art.data.subarray(y * art.width * 4, (y + 1) * art.width * 4), (row * width + layout.left) * 4);
  }
  return { width, height, data };
}

const propName = (id: string) => (id.charAt(0).toUpperCase() + id.slice(1)).replace(/_/g, ' ');

/**
 * One object per prop over the props tileset, from each prop's tile indices by row. An object made before keeps the
 * name, description and tags given it.
 */
export function kitPropObjects(
  kit: Pick<BuildingKit, 'id' | 'name'>,
  sprites: Sprite[],
  tiles: (number | null)[][][],
  existing: readonly ObjectDefinition[],
): ObjectDefinition[] {
  return sprites.map((sprite, index) => {
    const id = kitPropObjectId(kit, sprite);
    const before = existing.find((object) => object.id === id);
    return {
      formatVersion: 1,
      id,
      name: before?.name ?? propName(sprite.id),
      ...(before?.description && { description: before.description }),
      tags: before?.tags ?? [sprite.id, sprite.category],
      tilesetId: kitPropsTilesetId(kit),
      tiles: tiles[index].flatMap((row, y) =>
        row.flatMap((tileIndex, x) => (tileIndex === null ? [] : [{ x, y, tileIndex }]))),
      ...(before?.furnishing && { furnishing: before.furnishing }),
      ...(before?.folderPath !== undefined && { folderPath: before.folderPath }),
    };
  });
}
