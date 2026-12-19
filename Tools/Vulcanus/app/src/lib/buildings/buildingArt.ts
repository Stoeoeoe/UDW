import type { KitAppearance } from './kitAppearance';

export function buildingColorFilter(grade: KitAppearance['grade']) {
  return `saturate(${grade.saturation}) contrast(${grade.contrast})`;
}

/**
 * Draw the kit's native-pixel outline around the opaque house, above its translucent shadow, but not round drawn art,
 * which brings its own.
 */
export function inkBuildingSilhouette(image: ImageData, grade: KitAppearance['grade'], geometry?: GeometryPasses) {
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
          (index) => source[index + 3] === 255 && geometry?.piece[index / 4] !== DRAWN_ART,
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

/**
 * How far, in tiles, a part must stand in front of what lies behind it for an outline to trace it: under one and a
 * half art pixels, so trim that projects two pixels gets one.
 */
const OUTLINE_STEP = 0.09;
/**
 * How far, in tiles, a piece must stand in front of another beside it, beyond its own slope, for an inline between
 * them: half an art pixel, so a piece one pixel proud of a wall gets one and decals lying on a wall get none.
 */
const INLINE_STEP = 0.03;
/** How sharply two faces must meet for an inline along their crease; curved pieces stay smooth below it. */
const CREASE_DEGREES = 50;

/** The game camera's view of the scene's geometry, pixel by pixel, row by row like the image. */
export type GeometryPasses = {
  /** Each pixel's distance from the camera in tiles. */
  depth: Float32Array;
  /** Three numbers a pixel: the way its surface faces. */
  facing: Float32Array;
  /** Which piece of the scene the pixel shows; DRAWN_ART for drawn art. */
  piece: Uint32Array;
  /** How wide one pixel is, in tiles. */
  pixel: number;
};

/**
 * The piece number of drawn art, sprites and trim with an inked border: it brings its own lines, so none is drawn on
 * or round it.
 */
export const DRAWN_ART = 0;

export const OUTLINE_EDGE = 1;
export const INLINE_EDGE = 2;

/**
 * Where lines fall inside the opaque house. An outline lies on the far side of every step in depth of about two
 * pixels or more beyond the slope its own surface runs at. An inline lies where faces of one piece meet at a sharp crease
 * that folds inward, as at the foot of a step, or where a piece stands a little in front of another beside it; it runs
 * once along each, on the farther pixel. An outward crease, as along a step's nosing, stays clean, as painted art
 * leaves a lit edge there.
 */
export function geometryEdges(image: ImageData, { depth, facing, piece, pixel }: GeometryPasses) {
  const { data, width, height } = image;
  const crease = Math.cos(CREASE_DEGREES * Math.PI / 180);
  const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[4 * (y * width + x) + 3] === 255;
  const edges = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const here = y * width + x;
      if (!opaque(x, y) || piece[here] === DRAWN_ART) continue;
      for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        // The pixel on the other side shows how fast this pixel's own surface recedes. Without one, the silhouette's
        // outline already runs there.
        if (!opaque(x + dx, y + dy) || !opaque(x - dx, y - dy)) continue;
        const there = (y + dy) * width + x + dx;
        if (piece[there] === DRAWN_ART) continue;
        const slope = Math.abs(depth[here] - depth[(y - dy) * width + x - dx]);
        const step = depth[here] - depth[there] - slope;
        if (step > OUTLINE_STEP) {
          edges[here] = OUTLINE_EDGE;
          break;
        }
        // Each pair of pixels is looked at once, from the pixel above or left of it.
        if (dx < 0 || dy < 0) continue;
        // A crease runs within one piece; a decal or tint lying on another piece makes none.
        const same = piece[here] === piece[there];
        const normal = (at: number, k: number) => facing[3 * at + k];
        const turned = same && normal(here, 0) * normal(there, 0) + normal(here, 1) * normal(there, 1)
          + normal(here, 2) * normal(there, 2) < crease;
        // From here to there in the camera's view, right, up and toward the camera: a crease folds inward where each
        // face turns toward the other.
        const toward = [dx * pixel, -dy * pixel, depth[here] - depth[there]];
        const inward = turned && [0, 1, 2].reduce((sum, k) => sum + (normal(here, k) - normal(there, k)) * toward[k], 0) > 0;
        // Its slope may be measured across another step; the surface beyond shows the slope too, so take the gentler.
        const beyond = opaque(x + 2 * dx, y + 2 * dy) ? Math.abs(depth[(y + 2 * dy) * width + x + 2 * dx] - depth[there]) : slope;
        // A crease is judged by its faces alone: across one, the slope measured on the steep face beside it is no guide.
        const apart = !same && Math.abs(step) <= OUTLINE_STEP
          && Math.abs(depth[here] - depth[there]) - Math.min(slope, beyond) > INLINE_STEP;
        if (inward || apart) {
          const farther = depth[there] > depth[here] ? there : here;
          if (!edges[farther]) edges[farther] = INLINE_EDGE;
        }
      }
    }
  }
  return edges;
}

/**
 * Draw lines inside the house from its geometry: outlines in the kit's outline colour, mixed with the surface as the
 * silhouette's are, and inlines the kit's inline shade of the way from the surface to that outline.
 */
export function inkGeometryEdges(image: ImageData, geometry: GeometryPasses, grade: KitAppearance['grade']) {
  const { data } = image;
  const ink = Number.parseInt(grade.outlineColor.slice(1), 16);
  const rgb = [ink >> 16, (ink >> 8) & 255, ink & 255];
  geometryEdges(image, geometry).forEach((edge, pixel) => {
    for (let channel = 0; channel < 3; channel++) {
      const surface = data[4 * pixel + channel];
      const outline = rgb[channel] + surface * grade.litEdgeMix;
      if (edge === OUTLINE_EDGE) data[4 * pixel + channel] = outline;
      else if (edge === INLINE_EDGE) data[4 * pixel + channel] = surface + (outline - surface) * grade.inlineShade;
    }
  });
}
