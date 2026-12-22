import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { groundPainter, groundRoads, groundShore, TEXELS_PER_TILE, type GroundArt, type GroundPalette, type GroundSource } from './groundPaint';
import { decodeWaterMask } from './waterMask';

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
    beachSlope: manifest.beachSlope,
    surfaces: manifest.surfaces.map((file: string) => {
      const surface = JSON.parse(readFileSync(path.join(project, file), 'utf8'));
      return {
        ...surface,
        art: art(path.join(project, surface.tiles)),
        variations: (surface.variations ?? []).map((variation: { tiles: string }) =>
          ({ ...variation, art: art(path.join(project, variation.tiles)) })),
        scatter: (surface.scatter ?? []).map((scatter: { stamps: string }) =>
          ({ ...scatter, art: art(path.join(project, scatter.stamps)) })),
      };
    }),
  };
}

describe('groundPaint', () => {
  const stored = JSON.parse(readFileSync(path.join(assets, 'Tests/GroundPaint/ground-paint.json'), 'utf8'));
  const fixture: GroundSource = { ...stored, ponds: stored.ponds.map(decodeWaterMask),
    roads: groundRoads(stored.paths, stored.height) };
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

  // Blocks across the cliffs, across the pond's bank and across details.
  it.each([[2, 3, 3, 2], [3, 1, 2, 1], [6, 4, 3, 3]])('paints the block at %i,%i (%i by %i tiles) as the whole ground has it',
    (left, bottom, wide, high) => {
      const painter = groundPainter(fixture, testPalette());
      const whole = new Uint8Array(texels * 4);
      painter.paint(whole);
      const block = new Uint8Array(texels * 4);
      painter.paint(block, left, bottom, wide, high);
      const width = fixture.width * TEXELS_PER_TILE;
      const inside = (x: number, y: number) => x >= left * TEXELS_PER_TILE && x < (left + wide) * TEXELS_PER_TILE
        && y >= bottom * TEXELS_PER_TILE && y < (bottom + high) * TEXELS_PER_TILE;
      const differing = [];
      for (let i = 0; i < texels; i++) {
        const painted = block.subarray(i * 4, i * 4 + 4);
        // Inside the block the texels are the whole ground's; outside nothing is painted.
        const want = inside(i % width, Math.floor(i / width)) ? whole.subarray(i * 4, i * 4 + 4) : [0, 0, 0, 0];
        if ([0, 1, 2, 3].some((channel) => painted[channel] !== want[channel])) differing.push(i);
      }
      expect(differing.length, `first at texel ${differing[0] % width},${Math.floor(differing[0] / width)}`).toBe(0);
    });

  it('counts sea under rock as no open sea, so it makes no beach', () => {
    // Land in the west half of a strip, sea in its east half, with rock over the first tile of the sea.
    const source: GroundSource = { width: 6, height: 1, levels: [0, 0, 0, -1, -1, -1], slopes: new Array(6).fill(0), ladders: [], weights: [] };
    const wide = 6 * TEXELS_PER_TILE;
    const rock = new Uint8Array(wide * TEXELS_PER_TILE).map((_, index) => (index % wide < 4 * TEXELS_PER_TILE ? 1 : 0));
    const inland = (covered: Uint8Array | null) => groundShore({ ...source, rock: covered }, testPalette())!.inland[8 * wide + 2 * TEXELS_PER_TILE];
    expect(inland(null)).toBeLessThan(1.5 * TEXELS_PER_TILE);
    expect(inland(rock)).toBeCloseTo(2 * TEXELS_PER_TILE, 5);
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
