import { noiseField, randomStream } from '../islandGeography';
import type { ArchitectureKit } from './architectureKit';

/** The input is the tiled, Y-flipped roof artwork in texture coordinates. */
export function weatherRoof(image: Pick<ImageData, 'width' | 'height' | 'data'>, seed: string,
  mossAmount: number, chipAmount: number, fineWear: number,
  finish: ArchitectureKit['materials'][number]['roofWear'] = 'tile') {
  const { width, height, data } = image;
  const pixel = (x: number, y: number) => 4 * (y * width + x);
  const brightness = (i: number) => (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
  if (finish === 'tile' && chipAmount) {
    const random = randomStream(0, seed + '/chips');
    for (let n = 0; n < Math.floor(width * height * chipAmount / 150); n++) {
      const x = 2 + Math.floor(random() * (width - 4));
      const y = 2 + Math.floor(random() * (height - 9));
      // Find a lip in the tile artwork. Cut a small notch on its brighter side.
      let edge = 0, contrast = 0, inward = 1;
      for (let row = y; row < y + 5; row++) {
        const step = brightness(pixel(x, row + 1)) - brightness(pixel(x, row));
        if (Math.abs(step) <= contrast) continue;
        contrast = Math.abs(step);
        inward = Math.sign(step);
        edge = step > 0 ? row + 1 : row;
      }
      if (contrast < 12) continue;
      const side = random() < 0.5 ? -1 : 1;
      const shadow = pixel(x, edge - inward);
      const notch = pixel(x, edge), lip = pixel(x + side, edge);
      for (let c = 0; c < 3; c++) {
        data[notch + c] += (data[shadow + c] - data[notch + c]) * 0.48;
        data[lip + c] += (255 - data[lip + c]) * 0.045;
      }
    }
  }
  const flecks = randomStream(0, seed + '/fine-wear');
  // Give each 6×6 area at most one mark so adjacent pits cannot stack into a dark blot.
  for (let row = 0; fineWear && row + 6 <= height; row += 6) {
    for (let col = 0; col + 6 <= width; col += 6) {
      const x = col + Math.floor(flecks() * 5), y = row + Math.floor(flecks() * 6);
      const pit = flecks() < 0.65;
      if (flecks() >= fineWear) continue;
      const i = pixel(x, y);
      if (finish === 'fiber') {
        // Catch the light along one straw in the bundle, following the vertical grain.
        const end = Math.min(row + 6, y + 3);
        for (let strandY = y; strandY < end; strandY++) {
          const p = pixel(x, strandY);
          for (let c = 0; c < 3; c++) data[p + c] += (255 - data[p + c]) * 0.06;
        }
        continue;
      }
      if (Math.abs(brightness(i) - brightness(i + 4)) > 10) continue;
      for (let c = 0; c < 3; c++) {
        if (pit) data[i + c] *= 0.91;
        else {
          data[i + c] += (255 - data[i + c]) * 0.055;
          data[i + 4 + c] += (255 - data[i + 4 + c]) * 0.025;
        }
      }
    }
  }
  // Subtle stepped noise-driven dust/erosion patches on mineral flat roofs & decks (no muddy smudge).
  if (finish === 'mineral' && chipAmount) {
    const random = randomStream(0, seed + '/mineral-erosion');
    const erosion = noiseField(width, height, 7, random);
    const detail = noiseField(width, height, 3, random);
    const threshold = 0.84 - chipAmount * 0.22;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const val = erosion({ x, y }) * 0.75 + detail({ x, y }) * 0.25;
        const depth = val - threshold;
        if (depth <= 0) continue;
        const i = pixel(x, y);
        // Subtle 3-step pixel cluster close to the warm limestone slab value
        if (depth < 0.045) {
          data[i] = 148;
          data[i + 1] = 134;
          data[i + 2] = 111;
        } else if (depth < 0.14) {
          data[i] = 182;
          data[i + 1] = 167;
          data[i + 2] = 140;
        } else {
          data[i] = 166;
          data[i + 1] = 151;
          data[i + 2] = 126;
        }
      }
    }
  }
  if ((finish !== 'tile' && finish !== 'mineral') || !mossAmount) return;
  const random = randomStream(0, seed + '/moss');
  const damp = noiseField(width, height, 4, random);
  if (finish === 'mineral') {
    const threshold = 0.9 - mossAmount * 0.24;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const growth = damp({ x, y }) - threshold;
        if (growth <= 0) continue;
        const i = pixel(x, y);
        // Muted dusty sage-olive moss cluster (subtle against warm stone)
        if (growth < 0.075) {
          data[i] = 136;
          data[i + 1] = 144;
          data[i + 2] = 104;
        } else {
          data[i] = 150;
          data[i + 1] = 156;
          data[i + 2] = 116;
        }
      }
    }
    return;
  }
  const threshold = 0.98 - mossAmount * 0.35;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const grain = random();
      const growth = damp({ x, y }) + grain * 0.13 - threshold;
      if (growth <= 0) continue;
      const i = pixel(x, y);
      const value = brightness(i);
      const mix = Math.min(0.36, growth * 3);
      // Keep the underlying courses visible through the olive and lichen flecks.
      const green = 39 + value * 0.47 + grain * 23;
      data[i] += (green * 0.85 - data[i]) * mix;
      data[i + 1] += (green - data[i + 1]) * mix;
      data[i + 2] += (green * 0.48 - data[i + 2]) * mix;
    }
  }
}
