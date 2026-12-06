import type { KitAppearance } from './kitAppearance';

export function buildingColorFilter(grade: KitAppearance['grade']) {
  return `saturate(${grade.saturation}) contrast(${grade.contrast})`;
}

/** Draw the kit's native-pixel outline around the opaque house, above its translucent shadow. */
export function inkBuildingSilhouette(image: ImageData, grade: KitAppearance['grade']) {
  const { data, width, height } = image;
  const ink = Number.parseInt(grade.outlineColor.slice(1), 16);
  const rgb = [ink >> 16, (ink >> 8) & 255, ink & 255];
  for (let pass = 0; pass < grade.outlinePixels; pass++) {
    const source = new Uint8ClampedArray(data);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const offset = 4 * (y * width + x);
        if (source[offset + 3] === 255) continue;
        const neighbor = [offset + 4 * width, offset + 4, offset - 4, offset - 4 * width].find(
          (index) => source[index + 3] === 255,
        );
        if (neighbor === undefined) continue;
        const mix = neighbor > offset ? grade.litEdgeMix : grade.shadeEdgeMix;
        for (let channel = 0; channel < 3; channel++)
          data[offset + channel] = rgb[channel] + source[neighbor + channel] * mix;
        data[offset + 3] = 255;
      }
    }
  }
}
