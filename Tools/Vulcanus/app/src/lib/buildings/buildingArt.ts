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

/** How far, in tiles, a part must stand in front of what lies behind it for the inner outline to trace it. */
const INNER_EDGE_STEP = 0.3;

/**
 * Draw the kit's outline inside the opaque house too, on the far side of every step in depth: a pixel lies further
 * from the camera than its neighbour by more than the step, beyond the slope its own surface runs at. `depth` holds
 * each pixel's distance from the camera in tiles, row by row like the image.
 */
export function inkInnerEdges(image: ImageData, depth: Float32Array, grade: KitAppearance['grade']) {
  const { data, width, height } = image;
  const ink = Number.parseInt(grade.outlineColor.slice(1), 16);
  const rgb = [ink >> 16, (ink >> 8) & 255, ink & 255];
  const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[4 * (y * width + x) + 3] === 255;
  const inked: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!opaque(x, y)) continue;
      const here = depth[y * width + x];
      const behind = [[0, 1], [1, 0], [-1, 0], [0, -1]].some(([dx, dy]) => {
        // The pixel on the other side shows how fast this pixel's own surface recedes. Without one, the silhouette's
        // outline already runs there.
        if (!opaque(x + dx, y + dy) || !opaque(x - dx, y - dy)) return false;
        const slope = Math.abs(here - depth[(y - dy) * width + x - dx]);
        return here - depth[(y + dy) * width + x + dx] - slope > INNER_EDGE_STEP;
      });
      if (behind) inked.push(y * width + x);
    }
  }
  for (const pixel of inked)
    for (let channel = 0; channel < 3; channel++)
      data[4 * pixel + channel] = rgb[channel] + data[4 * pixel + channel] * grade.litEdgeMix;
}
