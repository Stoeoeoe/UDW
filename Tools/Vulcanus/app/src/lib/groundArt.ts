import type { CliffRocks } from './cliffArt';
import type { RockType } from './rockTypes';
import { fileSystem } from './fileSystem';
import type { GroundArt, GroundPalette } from './groundPaint';
import type { Palette } from './terrainPalette';

/**
 * The terrain palette with its tile art decoded as Unity reads it: the PNG's own bytes, with no colour profile applied,
 * rows from the south.
 */
export function loadGroundPalette(palette: Palette): Promise<GroundPalette> {
  let loaded = palettes.get(palette);
  if (!loaded) palettes.set(palette, loaded = decodePalette(palette));
  return loaded;
}

/** Each palette's decoded art, so the game view and the rock's export decode it once. */
const palettes = new WeakMap<Palette, Promise<GroundPalette>>();

async function decodePalette(palette: Palette): Promise<GroundPalette> {
  const { rimTint, beachSlope, macroContrast, cliffGrounding } = palette as Palette & {
    rimTint?: string;
    beachSlope?: number;
    macroContrast?: number;
    cliffGrounding?: number;
  };
  if (!rimTint || !/^#[0-9a-fA-F]{6}$/.test(rimTint)) throw new Error('The terrain palette needs a rim tint as #rrggbb.');
  if (typeof beachSlope !== 'number' || !(beachSlope >= 0)) throw new Error('The terrain palette needs a beach slope in texels.');
  const images = new Map<string, Promise<GroundArt>>();
  const art = (path: string) => {
    if (!images.has(path)) images.set(path, decodeArt(path));
    return images.get(path)!;
  };
  const surfaces = await Promise.all(palette.surfaces.map(async (surface) => ({
    material: surface.material,
    mapTerrainIds: surface.mapTerrainIds,
    edgePriority: surface.edgePriority,
    tileWeights: surface.tileWeights,
    art: await art(surface.tiles),
    variations: await Promise.all((surface.variations ?? []).map(async (variation) => ({
      tileWeights: variation.tileWeights,
      patchSize: variation.patchSize,
      coverage: variation.coverage,
      rule: variation.rule,
      art: await art(variation.tiles),
    }))),
    scatter: await Promise.all(surface.scatter.map(async (scatter) => ({ ...scatter, art: await art(scatter.stamps) }))),
  })));
  return {
    rimTint,
    beachSlope,
    ...(typeof macroContrast === 'number' && macroContrast > 0 ? { macroContrast } : {}),
    ...(typeof cliffGrounding === 'number' && cliffGrounding > 0 ? { cliffGrounding } : {}),
    surfaces,
  };
}

/** A project PNG's own bytes, rows from the south. */
export async function decodeArt(path: string): Promise<GroundArt> {
  const bitmap = await createImageBitmap(await fileSystem.loadAsset(path),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = context.getImageData(0, 0, width, height).data;
  const rgba = new Uint8Array(data.length);
  const row = width * 4;
  for (let y = 0; y < height; y++) rgba.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return { width, height, rgba };
}
/** The rocks cliffs can be drawn as, with their detail sprites; `defaultId` names the one cliffs without a type get. */
export async function loadCliffRocks(rockTypes: readonly RockType[], defaultId: string): Promise<CliffRocks> {
  const rocks = new Map(await Promise.all(rockTypes.map(async (type) =>
    [type.id, { type, detail: await decodeArt(type.detail) }] as const)));
  const fallback = rocks.get(defaultId);
  if (!fallback) throw new Error(`Cliffs have rock type '${defaultId}', which the terrain palette does not list.`);
  // '' is the cliffs without a type of their own.
  return rocks.set('', fallback);
}

