import type { KitAppearance } from './kitAppearance';

export function buildingColorFilter(grade: KitAppearance['grade']) {
  return `saturate(${grade.saturation}) contrast(${grade.contrast})`;
}

/** Short contact shadows and ambient occlusion from the visible surfaces around each texel. */
export function shadeFacade(image: ImageData, { depth, normal, pixel }: {
  depth: Float32Array; normal: Float32Array; pixel: number;
}, { contactColor, contactOpacity }: KitAppearance['shadows']) {
  const { data, width, height } = image;
  const tint = [1, 3, 5].map((i) => parseInt(contactColor.slice(i, i + 2), 16) / 255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const nx = normal[3 * i], ny = normal[3 * i + 1], nz = normal[3 * i + 2];
    if (!data[4 * i + 3]) continue;
    // Look above and left of the receiver. Measure relief above its own plane, so a
    // continuous sloped face or a change of paint never casts a shadow.
    let rim = 0;
    const occlusion = (left: number, up: number) => {
      let amount = 0;
      for (let step = 1; step <= 5; step++) {
        const dx = -Math.round(left * step), rise = Math.round(up * step);
        if (x + dx < 0 || x + dx >= width || y < rise || y - rise >= height) break;
        const other = i + dx - rise * width;
        if (!data[4 * other + 3]) break;
        // Camera depth gives y + z, screen height gives y - z.
        const delta = (depth[i] - depth[other]) / pixel;
        const relief = nx * dx + ny * (delta + rise) / 2 + nz * (delta - rise) / 2;
        // A narrow bevel on the lit edge of raised moulding. Ignore silhouette gaps
        // and distant backgrounds, which would give the whole building a halo.
        if (step === 1 && relief < -0.65 && Math.abs(delta) < 9 && nz > 0.5) {
          if (up === 1 && !left) rim = 1;
          if (left === 1 && !up) rim = Math.max(rim, 0.55);
        }
        // A distant foreground silhouette is not in contact with the wall behind it.
        const blocked = Math.min(1, Math.max(0, relief - 0.3 * step))
          * Math.min(1, Math.max(0, (24 - Math.abs(delta)) / 12));
        amount = Math.max(amount, blocked * (6 - step) / 5);
      }
      return amount;
    };
    const above = occlusion(0, 1), left = occlusion(1, 0);
    const ambient = (above + left + occlusion(-1, 0) + occlusion(0, -1)) / 4;
    const direct = 0.25 * above + 0.45 * occlusion(0.6, 1) + 0.2 * occlusion(1, 0.5) + 0.1 * left;
    const band = Math.round(5 * Math.min(1, 0.8 * direct + 0.65 * ambient)) / 5;
    const shade = contactOpacity * band;
    if (shade || rim) for (let c = 0; c < 3; c++) {
      const glint = rim * (1 - band) * [0.19, 0.15, 0.08][c];
      data[4 * i + c] *= 1 + glint - shade * (1 - tint[c]);
    }
  }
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
      // Visit each pair just once. The ink belongs to the background surface,
      // regardless of whether the foreground object is left or right of it.
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        if (!opaque(x + dx, y + dy)) continue;
        const stride = dy * width + dx;
        const there = here + stride;
        if (piece[there] === DRAWN_ART) continue;
        const dz = depth[here] - depth[there];
        const far = dz >= 0 ? here : there;
        const otherSide = dz >= 0 ? -1 : 2;
        if (!opaque(x + dx * otherSide, y + dy * otherSide)) continue;
        const beyond = here + otherSide * stride;
        // A single pixel of wall between two projecting pieces has no slope
        // sample. The second projection mustn't cancel the first one's edge.
        const slope = piece[far] === piece[beyond] ? Math.abs(depth[far] - depth[beyond]) : 0;
        const gap = Math.abs(dz) - slope;
        if (gap < INLINE_STEP && piece[here] !== piece[there]) continue;

        // Project the step onto both tangent planes. A grazing surface can recede
        // many pixels between samples without a break in the surface.
        const offset = (i: number) => dx * pixel * facing[3 * i] - dy * pixel * facing[3 * i + 1] + dz * facing[3 * i + 2];
        const a = offset(here), b = offset(there);
        const separation = Math.min(Math.abs(a), Math.abs(b));
        if (gap > OUTLINE_STEP && separation > OUTLINE_STEP) {
          edges[far] = OUTLINE_EDGE;
          continue;
        }
        const dot = facing[3 * here] * facing[3 * there] + facing[3 * here + 1] * facing[3 * there + 1]
          + facing[3 * here + 2] * facing[3 * there + 2];
        const creaseInward = dot < crease && a > b;
        const raised = piece[here] !== piece[there] && separation > INLINE_STEP;
        if ((creaseInward || raised) && !edges[far]) edges[far] = INLINE_EDGE;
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
      // Ink may darken a joint but must never brighten a dark shingle or painted border.
      const outline = Math.min(surface, rgb[channel] + surface * grade.litEdgeMix);
      if (edge === OUTLINE_EDGE) data[4 * pixel + channel] = outline;
      else if (edge === INLINE_EDGE) data[4 * pixel + channel] = surface + (outline - surface) * grade.inlineShade;
    }
  });
}
