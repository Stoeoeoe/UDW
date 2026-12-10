import { describe, expect, it } from 'vitest';
import type { ArchitectureKit } from './architectureKit';
import { kitPropObjects, kitPropSprites, padProp, propLayout } from './kitProps';

type Sprite = ArchitectureKit['sprites'][number];

const sprite = (id: string, pixels: [number, number], anchorPixels: [number, number], changes: Partial<Sprite> = {}) =>
  ({ id, file: `props/${id}.png`, category: 'furniture', pixels, anchorPixels, sizeTiles: [1, 1],
    placement: 'billboard', filter: 'nearest', ...changes }) as Sprite;

const kit = { id: 'test:kit', name: 'Test kit' };

describe('kit props', () => {
  it('takes standing furniture and clutter, not wall art or other billboards', () => {
    const sprites = [
      sprite('table', [8, 8], [4, 7]),
      sprite('jar', [4, 6], [2, 5], { category: 'clutter' }),
      sprite('lamp', [4, 6], [2, 5], { placement: 'wall' }),
      sprite('tree', [8, 16], [4, 15], { category: 'plant' }),
    ];
    expect(kitPropSprites({ sprites }).map(({ id }) => id)).toEqual(['table', 'jar']);
  });

  it('stands the anchor pixel on the middle of the bottom row', () => {
    expect(propLayout(sprite('stool', [10, 12], [5, 11]), 16)).toEqual({ columns: 1, rows: 1, left: 3, top: 4 });
    expect(propLayout(sprite('bench', [20, 8], [10, 7]), 16)).toEqual({ columns: 2, rows: 1, left: 6, top: 8 });
    expect(propLayout(sprite('shelf', [12, 30], [6, 29]), 16)).toEqual({ columns: 1, rows: 2, left: 2, top: 2 });
  });

  it('widens a prop whose anchor is off-centre until the art fits', () => {
    expect(propLayout(sprite('cart', [14, 8], [2, 7]), 16)).toEqual({ columns: 2, rows: 1, left: 14, top: 8 });
  });

  it('places the art on its tiles with transparency around it', () => {
    const art = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]) };
    const padded = padProp(art, { columns: 1, rows: 1, left: 3, top: 4 }, 8);
    expect([padded.width, padded.height]).toEqual([8, 8]);
    const pixel = (x: number, y: number) => [...padded.data.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
    expect(pixel(3, 4)).toEqual([255, 0, 0, 255]);
    expect(pixel(4, 4)).toEqual([0, 255, 0, 255]);
    expect(pixel(2, 4)).toEqual([0, 0, 0, 0]);
    expect(padded.data.filter((value, index) => index % 4 === 3 && value > 0)).toHaveLength(2);
  });

  it('makes an object per prop from its tiles, keeping what was given to one made before', () => {
    const sprites = [sprite('table', [8, 8], [4, 7]), sprite('jar_pile', [4, 6], [2, 5], { category: 'clutter' })];
    const tiles = [[[0, null], [1, 2]], [[3]]];
    const before = { formatVersion: 1 as const, id: 'test:kit_table', name: 'Dining table', description: 'Seats four',
      tags: ['dining'], tilesetId: 'test:kit_props', tiles: [], folderPath: 'Furniture' };
    expect(kitPropObjects(kit, sprites, tiles, [before])).toEqual([
      { formatVersion: 1, id: 'test:kit_table', name: 'Dining table', description: 'Seats four', tags: ['dining'],
        tilesetId: 'test:kit_props', folderPath: 'Furniture',
        tiles: [{ x: 0, y: 0, tileIndex: 0 }, { x: 0, y: 1, tileIndex: 1 }, { x: 1, y: 1, tileIndex: 2 }] },
      { formatVersion: 1, id: 'test:kit_jar_pile', name: 'Jar pile', tags: ['jar_pile', 'clutter'],
        tilesetId: 'test:kit_props', tiles: [{ x: 0, y: 0, tileIndex: 3 }] },
    ]);
  });
});
