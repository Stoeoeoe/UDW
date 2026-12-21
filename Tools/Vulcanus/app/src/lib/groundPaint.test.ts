import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { groundPainter, TEXELS_PER_TILE, type GroundArt, type GroundPalette, type GroundSource } from './groundPaint';

// The fixture Unity's GroundPaintParityTests paints too, with the Vulcanus test project's palette.
const assets = path.resolve(__dirname, '../../../../../Assets');
const project = path.join(assets, 'Tests/Vulcanus');

/** A PNG as Unity reads it: rows from the south. */
function art(file: string): GroundArt {
  const png = PNG.sync.read(readFileSync(file));
  const rgba = new Uint8Array(png.data.length);
  const row = png.width * 4;
  for (let y = 0; y < png.height; y++) rgba.set(png.data.subarray(y * row, (y + 1) * row), (png.height - 1 - y) * row);
  return { width: png.width, height: png.height, rgba };
}

function testPalette(): GroundPalette {
  const manifest = JSON.parse(readFileSync(path.join(project, 'terrain.terrainpalette'), 'utf8'));
  return {
    rimTint: manifest.rimTint,
    surfaces: manifest.surfaces.map((file: string) => {
      const surface = JSON.parse(readFileSync(path.join(project, file), 'utf8'));
      return {
        ...surface,
        art: art(path.join(project, surface.tiles)),
        variations: (surface.variations ?? []).map((variation: { tiles: string }) =>
          ({ ...variation, art: art(path.join(project, variation.tiles)) })),
      };
    }),
  };
}

describe('groundPaint', () => {
  const fixture: GroundSource = JSON.parse(readFileSync(path.join(assets, 'Tests/GroundPaint/ground-paint.json'), 'utf8'));
  const expected = art(path.join(assets, 'Tests/GroundPaint/ground-paint.png'));
  const texels = fixture.width * TEXELS_PER_TILE * fixture.height * TEXELS_PER_TILE;

  it('paints every texel as Unity paints the shared fixture', () => {
    const pixels = new Uint8Array(texels * 4);
    groundPainter(fixture, testPalette()).paint(pixels);
    const differing = [];
    for (let i = 0; i < texels; i++)
      if ([0, 1, 2, 3].some((channel) => pixels[i * 4 + channel] !== expected.rgba[i * 4 + channel])) differing.push(i);
    expect(differing.length, `first at texel ${differing[0] % expected.width},${Math.floor(differing[0] / expected.width)}`).toBe(0);
  });

  it('paints a block of tiles as the whole ground has them', () => {
    const painter = groundPainter(fixture, testPalette());
    const whole = new Uint8Array(texels * 4);
    painter.paint(whole);
    const block = new Uint8Array(texels * 4);
    painter.paint(block, 2, 3, 3, 2);
    const width = fixture.width * TEXELS_PER_TILE;
    for (let y = 3 * TEXELS_PER_TILE; y < 5 * TEXELS_PER_TILE; y++)
      for (let x = 2 * TEXELS_PER_TILE; x < 5 * TEXELS_PER_TILE; x++)
        expect(block.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)).toEqual(whole.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
    // Outside the block nothing is painted.
    expect(block[0]).toBe(0);
  });

  it('refuses a palette without a surface for every material', () => {
    const palette = testPalette();
    palette.surfaces = palette.surfaces.filter((surface) => surface.material !== 'Mud');
    expect(() => groundPainter(fixture, palette)).toThrow(/material Mud/);
  });

  it('refuses a map terrain no surface lists', () => {
    const unknown = { ...fixture, weights: [{ terrainId: 'lava', weights: fixture.weights[0].weights }] };
    expect(() => groundPainter(unknown, testPalette())).toThrow(/lava/);
  });
});
