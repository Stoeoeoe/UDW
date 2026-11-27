import { isSandbankRecipe, sandbankHeight, sandbankIndex, sandbankWidth } from './sandbank';
import {
  islandArchetypes,
  islandValidationError,
  isIslandArchetype,
  type IslandTerrain,
} from './islandTerrain';

const format = 'vulcanus:pixel-island/1';
const pngPrefix = 'data:image/png;base64,';

export interface IslandResource {
  id: string;
  name: string;
  folderPath?: string;
  terrain: IslandTerrain;
}

export type IslandFile = ReturnType<typeof packIsland> & Omit<IslandResource, 'terrain'>;

function heightMapCanvas({ levels, archetype }: IslandTerrain): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = sandbankWidth;
  canvas.height = sandbankHeight;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(sandbankWidth, sandbankHeight);
  for (let y = 0; y < sandbankHeight; y++) {
    for (let x = 0; x < sandbankWidth; x++) {
      const pixel = sandbankIndex(x, sandbankHeight - 1 - y) * 4;
      const value = levels[sandbankIndex(x, y)] * islandArchetypes[archetype].heightShade;
      image.data.set([value, value, value, 255], pixel);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

export function encodeHeightMap(terrain: IslandTerrain): Promise<Blob> {
  return new Promise((resolve, reject) => {
    heightMapCanvas(terrain).toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode the height map.'));
    }, 'image/png');
  });
}

export function heightMapImage(terrain: IslandTerrain): string {
  return heightMapCanvas(terrain).toDataURL('image/png');
}

export function packIsland(island: IslandTerrain) {
  const error = islandValidationError(island);
  if (error) throw new Error(error);
  return {
    format,
    archetype: island.archetype,
    generatorRevision: 1,
    width: sandbankWidth,
    height: sandbankHeight,
    recipe: island.recipe,
    arrival: island.arrival,
    ...(island.archetype === 'base:forested_island' ? { trees: island.trees } : {}),
    heightMapPng: heightMapImage(island).slice(pngPrefix.length),
  };
}

export async function decodeIsland(input: unknown): Promise<IslandTerrain> {
  const data = input as Partial<ReturnType<typeof packIsland>> | null;
  if (
    data?.format !== format ||
    !isIslandArchetype(data.archetype) ||
    data.generatorRevision !== 1 ||
    data.width !== sandbankWidth ||
    data.height !== sandbankHeight ||
    !isSandbankRecipe(data.recipe) ||
    !data.arrival ||
    (data.archetype === 'base:forested_island'
      ? !Array.isArray(data.trees)
      : data.trees !== undefined) ||
    typeof data.heightMapPng !== 'string'
  ) {
    throw new Error('This file is not a supported island.');
  }

  const bytes = Uint8Array.from(atob(data.heightMapPng), (byte) => byte.charCodeAt(0));
  if (
    bytes.length < 24 ||
    ![137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)
  ) {
    throw new Error('The height map must be a PNG.');
  }
  const header = new DataView(bytes.buffer);
  if (header.getUint32(16) !== sandbankWidth || header.getUint32(20) !== sandbankHeight) {
    throw new Error('The height map dimensions do not match the island.');
  }
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
    colorSpaceConversion: 'none',
  });
  const canvas = document.createElement('canvas');
  canvas.width = sandbankWidth;
  canvas.height = sandbankHeight;
  const context = canvas.getContext('2d')!;
  try {
    context.drawImage(image, 0, 0);
  } finally {
    image.close();
  }
  const pixels = context.getImageData(0, 0, sandbankWidth, sandbankHeight).data;
  const levels = new Uint8Array(sandbankWidth * sandbankHeight);
  const shade = islandArchetypes[data.archetype].heightShade;
  for (let y = 0; y < sandbankHeight; y++) {
    for (let x = 0; x < sandbankWidth; x++) {
      const i = sandbankIndex(x, sandbankHeight - 1 - y) * 4;
      const red = pixels[i];
      if (
        red % shade !== 0 ||
        pixels[i + 1] !== red ||
        pixels[i + 2] !== red ||
        pixels[i + 3] !== 255
      ) {
        throw new Error('Height map pixels must be opaque grayscale at exact elevation steps.');
      }
      levels[sandbankIndex(x, y)] = red / shade;
    }
  }
  const island = {
    archetype: data.archetype,
    recipe: data.recipe,
    levels,
    arrival: data.arrival,
    trees: data.trees ?? [],
  };
  const error = islandValidationError(island);
  if (error) throw new Error(error);
  return island;
}
