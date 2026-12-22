import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { GroundArt, GroundPalette } from './groundPaint';

// For tests: the Vulcanus test project's palette, which Unity's GroundPaintParityTests paint with too.
const project = path.resolve(__dirname, '../../../../../Assets/Tests/Vulcanus');

/** A PNG as Unity reads it: rows from the south. */
export function readArt(file: string): GroundArt {
  const png = PNG.sync.read(readFileSync(file));
  const rgba = new Uint8Array(png.data.length);
  const row = png.width * 4;
  for (let y = 0; y < png.height; y++) rgba.set(png.data.subarray(y * row, (y + 1) * row), (png.height - 1 - y) * row);
  return { width: png.width, height: png.height, rgba };
}

export function testPalette(): GroundPalette {
  const manifest = JSON.parse(readFileSync(path.join(project, 'terrain.terrainpalette'), 'utf8'));
  return {
    rimTint: manifest.rimTint,
    beachSlope: manifest.beachSlope,
    surfaces: manifest.surfaces.map((file: string) => {
      const surface = JSON.parse(readFileSync(path.join(project, file), 'utf8'));
      return {
        ...surface,
        art: readArt(path.join(project, surface.tiles)),
        variations: (surface.variations ?? []).map((variation: { tiles: string }) =>
          ({ ...variation, art: readArt(path.join(project, variation.tiles)) })),
        scatter: (surface.scatter ?? []).map((scatter: { stamps: string }) =>
          ({ ...scatter, art: readArt(path.join(project, scatter.stamps)) })),
      };
    }),
  };
}
