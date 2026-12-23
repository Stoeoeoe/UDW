import * as THREE from 'three';
import type { GroundArt } from './groundPaint';
import type { MapRelief } from '../types/schema';
import { CLIFF_PIXELS, cliffLines, type CliffLine, type TileArea } from './cliffLine';
import { fractalNoise, lattice } from './rockMesh';
import type { RockType } from './rockTypes';

/**
 * Paints the cliffs along their lines (`cliffLine`): one face folded into uneven ridges broken into angular blocks, with
 * narrow recesses, ledges on a high face and hairline cracks, a crumbly lip closed by a dark outline along the top and a contact shade at the foot, in
 * the half shades of a rock type's outline and five shades, with the marks of its detail sprite. A turn of the line is
 * one fold: a ridge round an outer corner, a recess in an inner one.
 *
 * The art is painted a square of the screen at a time: across, and up the screen (north plus height), in pixels. Each
 * painted pixel also knows where in the world it is, so rock and placed things sort against it. Every choice is made
 * from the pixel's surroundings on the map, so a square is the same however much else is painted.
 */
export const CLIFF_SQUARE = 8;
const PIXELS = CLIFF_SQUARE * CLIFF_PIXELS;
/** Painted around a square and cut off again, for what reaches in from beside it. */
const MARGIN = 8;
const SIZE = PIXELS + 2 * MARGIN;
/** How far the face reaches out sideways at its foot, which shows a face that runs north and south. */
const LEAN = 6;
/** About how wide a fold is. */
const FOLD = 11;
const STEP = 0.55;
/** How far from a turn of the line its fold reaches, and how far other folds keep their distance. */
const CORNER = 6;
const CALM = 10;
/** The way the light comes, on the map. */
const LIGHT = [-0.82, -0.57];
/** The tone from which a face is light enough to carry marks, of the eleven from the outline to the lightest. */
const MARKED = 4;

/** A pixel standing upright at a northing, or lying flat at a height. */
const UPRIGHT = 1;
const FLAT = 2;
const SHADE = [140, 92, 51];
/** The contact shade's colour. */
const CONTACT = [5, 6, 10];

export interface CliffRock {
  type: RockType;
  /** The type's detail sprite. */
  detail: GroundArt;
}

export interface CliffPaint {
  /** RGBA, `CLIFF_SQUARE` tiles each way, rows from the bottom of the screen. */
  pixels: Uint8Array;
  /** Quads in the game view's space over the painted pixels, four corners each. */
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

/** The tiles whose cliffs can show in a screen square, on a map whose highest level is `top`. */
function squareTiles(width: number, height: number, sx: number, sy: number, top: number): TileArea {
  return [
    Math.max(sx * CLIFF_SQUARE - 2, 0),
    Math.max(sy * CLIFF_SQUARE - top - 2, 0),
    Math.min((sx + 1) * CLIFF_SQUARE + 2, width),
    Math.min((sy + 1) * CLIFF_SQUARE + 2, height),
  ];
}

const highest = (relief: MapRelief) => relief.levels.reduce((top, level) => Math.max(top, level), 0) + 1;

/** Paints the screen square `sx, sy` (in squares from the south-west); `typeOf` gives each line its rock. */
export function paintCliffSquare(
  width: number,
  height: number,
  relief: MapRelief,
  sx: number,
  sy: number,
  rockOf: (line: CliffLine) => CliffRock,
): CliffPaint {
  const lines = cliffLines(width, height, relief, squareTiles(width, height, sx, sy, highest(relief)));
  const canvas = new Canvas(sx * PIXELS - MARGIN, sy * PIXELS - MARGIN);
  const samples = sampleLines(lines, rockOf, canvas);
  for (const sample of samples) paintFace(canvas, sample);
  canvas.smooth();
  canvas.chip();
  canvas.shade();
  paintRim(canvas, samples);
  return canvas.cut();
}

interface Sample {
  x: number;
  north: number;
  /** The heights above and below, in pixels. */
  top: number;
  below: number;
  /** Out from the cliff, over the drop, halfway round the turns. */
  nx: number;
  ny: number;
  /** Out from the piece itself. */
  own: number[];
  /** Whether its face is in sight, whether it lies at an end where the line turns out of sight, and whether it borders a ramp. */
  seen: boolean;
  closing: boolean;
  ramp: boolean;
  /** The nearest turn of the line: how far along from it (negative before it), and its `CliffPoint.turn`. */
  corner: { along: number; turn: number } | null;
  rock: CliffRock;
  /** The rock's eleven tones: the outline, its five shades and the halves between them. */
  colors: number[][];
}

/** A face turned north is out of sight. */
const inSight = (line: CliffLine) => {
  const [a, b] = [line[0], line[line.length - 1]];
  return -(b.x - a.x) / (Math.hypot(b.x - a.x, b.north - a.north) || 1) <= 0.35;
};

/** Points close together along the lines that can reach the canvas, each with the way the cliff faces there. */
function sampleLines(lines: readonly CliffLine[], rockOf: (line: CliffLine) => CliffRock, canvas: Canvas): Sample[] {
  const outward = (line: CliffLine, at: number) => {
    const [dx, dy] = [line[at + 1].x - line[at].x, line[at + 1].north - line[at].north];
    const length = Math.hypot(dx, dy) || 1;
    return [dy / length, -dx / length];
  };
  const key = ({ x, north, top }: CliffLine[number]) => `${x},${north},${top}`;
  // Where pieces meet they face the way halfway between them, so the face has no gap at the turn. A piece out of sight
  // does not count towards the way a face in sight goes, so that the face ends clean.
  const facing = [new Map<string, [number, number]>(), new Map<string, [number, number]>()];
  const hidden = new Set<string>();
  for (const line of lines) {
    const seen = inSight(line);
    if (!seen) for (const point of [line[0], line[line.length - 1]]) hidden.add(key(point));
    for (let at = 0; at + 1 < line.length; at++) {
      const [nx, ny] = outward(line, at);
      for (const point of [line[at], line[at + 1]]) {
        const sum = facing[Number(seen)].get(key(point)) ?? [0, 0];
        facing[Number(seen)].set(key(point), [sum[0] + nx, sum[1] + ny]);
      }
    }
  }
  const samples: Sample[] = [];
  for (const line of lines) {
    const rock = rockOf(line);
    const six = [rock.type.outline, ...rock.type.ramp].map(rgb);
    const colors = Array.from({ length: 11 }, (_, tone) =>
      six[tone >> 1].map((channel, at) => Math.round((channel + six[(tone + 1) >> 1][at]) / 2)));
    const seen = inSight(line);
    const lengths = line.slice(1).map((b, at) => Math.hypot(b.x - line[at].x, b.north - line[at].north) * CLIFF_PIXELS);
    const full = lengths.reduce((sum, length) => sum + length, 0);
    let before = 0;
    for (let at = 0; at + 1 < line.length; at++) {
      const [a, b] = [line[at], line[at + 1]];
      const length = lengths[at];
      before += length;
      if (!canvas.reaches(a) && !canvas.reaches(b)) continue;
      const [na, nb] = [facing[Number(seen)].get(key(a))!, facing[Number(seen)].get(key(b))!];
      const own = outward(line, at);
      const steps = Math.ceil(length / 0.45);
      for (let step = 0; step < steps; step++) {
        const t = (step + 0.5) / steps;
        const mix = (from: number, to: number) => from + (to - from) * t;
        const [nx, ny] = [mix(na[0], nb[0]), mix(na[1], nb[1])];
        const norm = Math.hypot(nx, ny) || 1;
        const along = before - length + t * length;
        let corner: Sample['corner'] = null;
        let closing = false;
        for (const [point, from] of [[line[0], along], [line[line.length - 1], along - full]] as const) {
          if (point.turn && Math.abs(from) < (corner ? Math.abs(corner.along) : CALM)) corner = { along: from, turn: point.turn };
          closing ||= seen && Math.abs(from) < 1.2 && hidden.has(key(point));
        }
        // A piece's middle turns too, beside a ramp or a ladder.
        for (let k = 1, s = 0; k + 1 < line.length; k++) {
          s += lengths[k - 1];
          const turn = line[k].turn;
          if (turn && Math.abs(along - s) < (corner ? Math.abs(corner.along) : CALM)) corner = { along: along - s, turn };
        }
        samples.push({
          x: mix(a.x, b.x) * CLIFF_PIXELS,
          north: mix(a.north, b.north) * CLIFF_PIXELS,
          top: mix(a.top, b.top) * CLIFF_PIXELS,
          below: mix(a.below, b.below) * CLIFF_PIXELS,
          nx: nx / norm,
          ny: ny / norm,
          own,
          seen,
          closing,
          ramp: !!(a.ramp && b.ramp),
          corner,
          rock,
          colors,
        });
      }
    }
  }
  return samples;
}

/** A number from 0 to 1 that depends only on its arguments. */
const random = (x: number, y: number, seed: number) => Math.min(0.999, (lattice(x, y, seed) + 1) / 2);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

const lightOn = (x: number, y: number) => x * LIGHT[0] + y * LIGHT[1];

/** Each patch's scattered point, kept because every step down every face asks for the nine around it. */
const sites = new Map<number, [number, number]>();

function siteAt(i: number, j: number) {
  const key = i * 65536 + j;
  let site = sites.get(key);
  if (!site) sites.set(key, site = [(i + random(i, j, 7101)) * FOLD, (j + random(i, j, 7102)) * FOLD]);
  return site;
}

/** The fold a map point falls in: folds lie about scattered points, and the recesses run halfway between them. */
function foldAt(x: number, y: number) {
  const [column, row] = [Math.floor(x / FOLD), Math.floor(y / FOLD)];
  let [near, next, siteX, siteY, idX, idY] = [Infinity, Infinity, 0, 0, 0, 0];
  for (let j = row - 1; j <= row + 1; j++)
    for (let i = column - 1; i <= column + 1; i++) {
      const [px, py] = siteAt(i, j);
      // Squared while searching: this runs for every step down every point of the face.
      const distance = (px - x) * (px - x) + (py - y) * (py - y);
      if (distance < near) [next, near, siteX, siteY, idX, idY] = [near, distance, px, py, i, j];
      else if (distance < next) next = distance;
    }
  return { gap: (Math.sqrt(next) - Math.sqrt(near)) / 2, siteX, siteY, idX, idY };
}

/**
 * The tone of the fold at a turn of the line, in shades: round an outer corner a ridge with its lit and its shaded plane,
 * in an inner corner a recess.
 */
function cornerTone({ own, corner }: Sample) {
  const { along, turn } = corner!;
  // The way the piece on the other side of the turn faces.
  const angle = Math.asin(clamp(turn, -1, 1)) * (along < 0 ? 1 : -1);
  const other = [own[0] * Math.cos(angle) - own[1] * Math.sin(angle), own[0] * Math.sin(angle) + own[1] * Math.cos(angle)];
  const lit = lightOn(own[0], own[1]) >= lightOn(other[0], other[1]) ? 1 : -1;
  const away = Math.abs(along);
  if (turn < 0) return away < 1.2 ? 0.5 : away < 3 ? 1.5 : 2.3 + 0.6 * lit;
  return 2.4 + 0.9 * lit + (away < 1.4 ? (lit > 0 ? 0.9 : -0.6) : 0);
}

/**
 * The block of a fold that a depth down the face falls in. Each fold is broken at its own heights, each break slanting its
 * own way on either side of the crest, so neighbouring breaks never make a course.
 */
function blockAt(idX: number, idY: number, aside: number, t: number, high: boolean) {
  // A high face is broken into larger blocks.
  const height = (high ? 6.5 : 5) + 3 * random(idX, idY, 7120);
  const phase = random(idX, idY, 7121);
  const side = aside < 0 ? 0 : 1;
  const breakAt = (k: number) => (k + phase) * height + (random(idX * 131 + k, idY, 7122) - 0.5) * 3
    + aside * (random(idX * 131 + k, idY * 2 + side, 7123) - 0.5) * 2.2;
  let k = Math.floor(t / height - phase);
  if (t < breakAt(k)) k--;
  else if (t >= breakAt(k + 1)) k++;
  return { which: idX * 131 + k, over: idY, height, toTop: t - breakAt(k), toBottom: breakAt(k + 1) - t };
}

/** The face below one point of a line, down to the ground there. */
function paintFace(canvas: Canvas, sample: Sample) {
  const { x, north, top, below, nx, ny, corner, colors, rock } = sample;
  const drop = top - below;
  if (!sample.seen || drop < 0.5) return;
  const [tx, ty] = [-ny, nx];
  const turned = corner && Math.abs(corner.along) < CORNER;
  // By a turn the folds stand straight.
  const upright = corner ? clamp((Math.abs(corner.along) - CORNER) / (CALM - CORNER), 0, 1) : 1;
  const top0 = foldAt(x, north);
  const lean = (random(top0.idX, top0.idY, 7103) - 0.5) * 0.8 * upright;
  // The way along the face that the light comes from.
  const toLight = lightOn(tx, ty) >= 0 ? 1 : -1;
  // A high face has a broken ledge about halfway down, and broad light and shaded masses.
  const high = drop > 24;
  const mass = high ? clamp(fractalNoise(x / 17, north / 17, 7133, 1) * 2, -0.8, 0.8) : 0;
  const ledge = high && fractalNoise(x / 14, north / 14, 7130, 1) > -0.45
    ? drop * 0.5 + fractalNoise(x / 11, north / 11, 7131, 1) * 6
    : Infinity;
  // The foot is as uneven as the folds: proud rock reaches a little out over the ground. Ramp walls stay flush to the slope.
  const foot = sample.ramp ? drop : drop + Math.max(0, Math.min(drop / 6, Math.min(top0.gap * 0.8, 2.5) - 0.6));
  const leanOut = sample.ramp ? 4 : LEAN;
  for (let t = STEP / 2; t < foot; t += STEP) {
    const out = leanOut * Math.min(1, t / CLIFF_PIXELS);
    const across = Math.floor(x + nx * out);
    const up = Math.floor(north + top - t);
    // Nothing to work out for a pixel that rock in front, or higher on this face, already covers.
    if (canvas.covered(across, up, north, t)) continue;
    // Below the ledge the rock is set over, so no fold or recess runs through.
    const shift = (t - 8) * lean + (t > ledge + 3.5 ? 4 : 0);
    const whole = foldAt(x + tx * shift, north + ty * shift);
    const asideIn = (fold: typeof whole, by: number) =>
      (x + tx * by - fold.siteX) * tx + (north + ty * by - fold.siteY) * ty;
    // Each block sits a little to one side of the one above, which makes the folds' outlines jagged.
    const rough = blockAt(whole.idX, whole.idY, asideIn(whole, shift), t, high);
    const moved = shift + (turned || sample.ramp ? 0 : Math.round((random(rough.which, rough.over, 7124) - 0.5) * 4));
    const fold = moved === shift ? whole : foldAt(x + tx * moved, north + ty * moved);
    const { idX, idY } = fold;
    const aside = asideIn(fold, moved);
    const { which, over, height, toTop, toBottom } = blockAt(idX, idY, aside, t, high);
    let tone: number;
    if (turned) tone = cornerTone(sample);
    else {
      // A block is two or three flat facets: one towards the light, one away, and here and there a lower one.
      const cut = (random(which, over, 7125) - 0.5) * 5 + (toTop - height / 2) * (random(which, over, 7126) - 0.5) * 2.6;
      const lit = (aside - cut) * toLight > 0;
      tone = 2.45 + 1.1 * lightOn(nx, ny) - 0.5 * Math.abs(nx) + (random(which, over, 7128) - 0.5) * 0.6
        + (lit ? 0.45 : -0.35)
        // The fold as a whole has its lit and its shaded side, through all its blocks.
        + 1.05 * clamp((aside * toLight) / 3, -1, 1);
      const slope = (random(which, over, 7127) - 0.5) * 1.8;
      if (random(which, over, 7129) < 0.55 && toTop + aside * slope > height * 0.6) tone += lit ? -0.6 : 0.45;
    }
    // A break: the lit upper edge of a block under the shaded underside of the one above.
    const strength = (turned ? 0.6 : 1) * (random(which, over, 7109) < 0.85 ? 1 : 0.4);
    if (toTop < 1.3) tone += 0.95 * strength;
    else if (toBottom < 1.5) tone -= 1.15 * strength;
    tone += mass;
    // A slow run from light at the lip to dark at the foot.
    tone += 0.45 - 0.9 * Math.min(1, t / foot);
    if (t > foot - 2.4) tone -= 0.5;
    if (!corner) {
      // A recess is a narrow wedge over part of the height, with rock showing inside.
      const from = random(idX, idY, 7111) * drop * 0.7;
      const down = (t - from) / (7 + 8 * random(idX, idY, 7116));
      const wide = random(idX, idY, 7112) < 0.55 && down > 0 && down < 1 ? 0.7 + 2.1 * down : 0;
      if (fold.gap < wide) tone = fold.gap < wide * 0.5 ? (toTop < 1.3 ? 1 : 0) : toTop < 1.3 ? 1.5 : 1;
      else if (fold.gap < wide + 0.9) tone -= 0.7;
      // Between two folds a crevice, broken off at some blocks.
      else if (fold.gap < 1.4 && random(which, over, 7132) < 0.8) tone -= fold.gap < 0.7 ? 1.5 : 0.8;
    }
    // The ledge: its lit top and the shadow under it, at its own height on each fold and missing from some.
    const step = ledge + (random(idX, idY, 7134) - 0.5) * 5;
    if (random(idX, idY, 7135) < 0.75) {
      if (t >= step && t < step + 1.6) tone = 3.8 - (turned ? 0.6 : 0);
      else if (t >= step + 1.6 && t < step + 3.5) tone = Math.min(tone - 1.6, 1.5);
    }
    // Where the face turns out of sight, a dark edge closes it.
    if (sample.closing) tone = Math.min(tone, t < drop * 0.5 ? 1 : 0.5);

    const value = clamp(Math.round(tone * 2), 0, 10);
    // Each fold takes the detail sprite at its own offset, so it does not repeat in a grid.
    const patch = Math.floor(random(idX, idY, 7117) * rock.detail.width * rock.detail.height);
    // What reaches past the foot lies on the ground there, and so does what would stand below it by the rounding.
    // Ramp walls stay upright so flat quads never clip jaggedly through the sloped ground.
    if (!sample.ramp && (t > drop || up < Math.round(north) + Math.round(below))) canvas.paint(across, up, value, colors, FLAT, Math.round(below) + 0.25, north, t, below, rock.detail, patch);
    else canvas.paint(across, up, value, colors, UPRIGHT, Math.round(north), north, t, below, rock.detail, patch);
  }
}

/**
 * The top of the cliff: a lip that never breaks, of uneven width and tone, with crumbled stones as bumps in it, and a
 * dark line between it and the higher ground that goes round them.
 */
function paintRim(canvas: Canvas, samples: readonly Sample[]) {
  const CELL = 4;
  const sites = new Map<string, { sample: Sample; distance: number; i: number; j: number }>();
  const lip = (sample: Sample, x: number, up: number, tone: number) =>
    canvas.rim(x, up, tone, sample, Math.round(sample.top) + 0.25);
  for (const sample of samples) {
    if (sample.top - sample.below < 0.5) continue;
    const [nx, ny] = sample.own;
    const block = [Math.floor(sample.x / 5), Math.floor(sample.north / 5)];
    const broken = random(block[0], block[1], 7201);
    const tone = broken < 0.2 ? 8 : broken < 0.75 ? 9 : 10;
    const at = (out: number) => [Math.floor(sample.x + nx * out), Math.floor(sample.north + sample.top + ny * out - 0.5)] as const;
    lip(sample, ...at(0), tone);
    // Wider here and there, and along the top of a face out of sight, where the lip is all there is to see.
    if (!sample.seen) {
      // Out of sight of the face, its crumbled edge hangs further over the drop.
      lip(sample, ...at(1), 6);
      if (broken > 0.55) lip(sample, ...at(2), 4);
    } else if (!sample.ramp && broken > 0.55) lip(sample, ...at(-1), tone - 1);
    if (sample.ramp) continue;
    // Each patch of the map keeps the point of the line nearest its own spot, and may set a stone there.
    for (let j = Math.floor(sample.north / CELL) - 1; j <= Math.floor(sample.north / CELL) + 1; j++)
      for (let i = Math.floor(sample.x / CELL) - 1; i <= Math.floor(sample.x / CELL) + 1; i++) {
        const distance = Math.hypot((i + random(i, j, 7202)) * CELL - sample.x, (j + random(i, j, 7203)) * CELL - sample.north);
        const key = `${i},${j}`;
        if (distance < 2.4 && distance < (sites.get(key)?.distance ?? Infinity)) sites.set(key, { sample, distance, i, j });
      }
  }
  for (const { sample, i, j } of sites.values()) {
    // A turn of the line stays clean.
    if (sample.corner && Math.abs(sample.corner.along) < 4) continue;
    const size = random(i, j, 7204) + fractalNoise(sample.x / 23, sample.north / 23, 7205, 1) * 0.6;
    if (size < (sample.seen ? 0.4 : 0.2)) continue;
    const rx = 1 + random(i, j, 7206) * (size > 0.85 ? 1.2 : 0.6);
    const ry = 0.9 + random(i, j, 7207) * (size > 0.85 ? 0.9 : 0.5);
    const [nx, ny] = sample.own;
    // Set back from the edge, so it stands up into the higher ground.
    const out = (sample.seen ? -0.9 : 0) - random(i, j, 7208) * 0.8;
    const [cx, cu] = [sample.x + nx * out, sample.north + sample.top + ny * out];
    const body: [number, number, number][] = [];
    for (let up = Math.floor(cu - ry); up <= cu + ry; up++)
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const [dx, du] = [(x + 0.5 - cx) / rx, (up + 0.5 - cu) / ry];
        if (dx * dx + du * du > 1) continue;
        body.push([x, up, du > 0 && dx < 0.3 ? (random(i, j, 7209) < 0.3 ? 10 : 9) : du < -0.3 || dx > 0.55 ? 7 : 8]);
      }
    // Its shadow first, so the stone lies over it.
    for (const [x, up] of body) lip(sample, x, up - 1, 5);
    for (const [x, up, tone] of body) lip(sample, x, up, tone);
  }
  canvas.outline();
}

/** A square of the screen being painted: per pixel a tone or a shade, and where in the world it lies. */
class Canvas {
  private readonly tones = new Int8Array(SIZE * SIZE).fill(-1);
  private readonly shades = new Uint8Array(SIZE * SIZE);
  private readonly kinds = new Uint8Array(SIZE * SIZE);
  /** The northing of an upright pixel, or the height of a flat one, in pixels. */
  private readonly values = new Float32Array(SIZE * SIZE);
  /** The line's northing, the southernmost in front; then how far down the face, the highest winning. */
  private readonly front = new Float64Array(SIZE * SIZE).fill(Infinity);
  private readonly ground = new Float32Array(SIZE * SIZE);
  private readonly colors: number[][][] = new Array(SIZE * SIZE);
  private readonly details: GroundArt[] = new Array(SIZE * SIZE);
  private readonly patches = new Int32Array(SIZE * SIZE);
  /** The pixels of the lip and its stones, each with the piece it belongs to. */
  private readonly lip: (Sample | undefined)[] = new Array(SIZE * SIZE);

  constructor(private readonly left: number, private readonly bottom: number) {}

  /** Whether the art of a point of a line can fall on the canvas. */
  reaches({ x, north, top, below }: CliffLine[number]) {
    const [px, pn] = [x * CLIFF_PIXELS - this.left, north * CLIFF_PIXELS - this.bottom];
    return px > -2 * CLIFF_PIXELS && px < SIZE + 2 * CLIFF_PIXELS
      && pn + top * CLIFF_PIXELS > -2 * CLIFF_PIXELS && pn + below * CLIFF_PIXELS < SIZE + 2 * CLIFF_PIXELS;
  }

  /** Whether `paint` would leave this pixel as it is. */
  covered(x: number, up: number, north: number, depth: number) {
    const [column, row] = [x - this.left, up - this.bottom];
    return column < 0 || row < 0 || column >= SIZE || row >= SIZE || north * 1000 + depth > this.front[row * SIZE + column];
  }

  paint(x: number, up: number, tone: number, colors: number[][], kind: number, value: number, north: number, depth: number,
    ground: number, detail?: GroundArt, patch = 0) {
    const [column, row] = [x - this.left, up - this.bottom];
    if (column < 0 || row < 0 || column >= SIZE || row >= SIZE) return -1;
    const at = row * SIZE + column;
    // The rim, painted last with no depth, lies on top of its own face.
    const key = north * 1000 + depth;
    if (key > this.front[at] + (depth === 0 ? 2500 : 0)) return -1;
    this.front[at] = key;
    this.tones[at] = tone;
    this.shades[at] = 0;
    this.colors[at] = colors;
    this.kinds[at] = kind;
    this.values[at] = value;
    this.ground[at] = ground;
    if (detail) this.details[at] = detail;
    this.patches[at] = patch;
    return at;
  }

  /** A pixel of the lip or of a stone on it, flat at `height`. */
  rim(x: number, up: number, tone: number, sample: Sample, height: number) {
    const at = this.paint(x, up, tone, sample.colors, FLAT, height, sample.north, 0, sample.below);
    if (at >= 0) this.lip[at] = sample;
  }

  /** The dark line on the higher side of the lip, softer where the light falls on the edge. */
  outline() {
    for (let row = 1; row < SIZE - 1; row++)
      for (let column = 1; column < SIZE - 1; column++) {
        const at = row * SIZE + column;
        const sample = this.lip[at];
        if (!sample) continue;
        const [nx, ny] = sample.own;
        const tone = lightOn(nx, ny) > 0.55 ? 1 : 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (dx * nx + dy * ny > -0.3 || this.lip[at + dy * SIZE + dx]) continue;
          this.paint(this.left + column + dx, this.bottom + row + dy, tone, sample.colors, FLAT,
            Math.round(sample.top) + 0.25, sample.north, 0, sample.below);
        }
      }
  }

  /**
   * The fine detail of the faces' lighter planes: the marks of the rock's detail sprite, each only half a shade off, and
   * here and there a hairline crack or a small chip.
   */
  chip() {
    const face = (at: number) => this.tones[at] >= MARKED && this.kinds[at] === UPRIGHT;
    for (let at = 0; at < SIZE * SIZE; at++) {
      if (!face(at)) continue;
      const { width, height, rgba } = this.details[at];
      const [x, up] = [this.left + (at % SIZE), this.bottom + Math.floor(at / SIZE)];
      const column = (((x + (this.patches[at] % width)) % width) + width) % width;
      const row = (((up + Math.floor(this.patches[at] / width)) % height) + height) % height;
      const mark = (row * width + column) * 4;
      if (rgba[mark + 3] > 127) this.tones[at] = clamp(this.tones[at] + (rgba[mark] < 128 ? -1 : 1), 0, 10);
    }
    // Each patch of the screen may hold one crack or chip, where it all falls on one plane.
    const CELL = 7;
    for (let j = Math.floor(this.bottom / CELL); j * CELL < this.bottom + SIZE; j++)
      for (let i = Math.floor(this.left / CELL); i * CELL < this.left + SIZE; i++) {
        const kind = random(i, j, 7301);
        if (kind > 0.45) continue;
        const column = i * CELL + Math.floor(random(i, j, 7302) * CELL) - this.left;
        const row = j * CELL + Math.floor(random(i, j, 7303) * CELL) - this.bottom;
        const length = 3 + Math.floor(random(i, j, 7304) * 4);
        const marks: [number, number, number][] = [];
        if (kind < 0.3) {
          // A crack runs down, stepping aside once, with light on the edge it opens.
          const step = random(i, j, 7305) < 0.5 ? -1 : 1;
          const bend = 1 + Math.floor(random(i, j, 7306) * (length - 2));
          for (let k = 0; k < length; k++) {
            const x = column + (k >= bend ? step : 0);
            marks.push([x, row - k, -3]);
            if (k > 0 && k < length - 1 && k !== bend) marks.push([x + 1, row - k, 1]);
          }
        } else
          for (let k = 0; k < length - 1; k++) marks.push([column + k, row, 2], [column + k + 1, row - 1, -2]);
        const first = row * SIZE + column;
        const fits = marks.every(([x, y]) => x >= 0 && x < SIZE && y >= 0 && y < SIZE && face(y * SIZE + x)
          && Math.abs(this.tones[y * SIZE + x] - this.tones[first]) <= 3);
        if (fits) for (const [x, y, by] of marks) this.tones[y * SIZE + x] = clamp(this.tones[y * SIZE + x] + by, 0, 10);
      }
  }

  /** No single pixels: one that stands alone takes the tone around it that is nearest its own. */
  smooth() {
    for (let pass = 0; pass < 2; pass++) {
      const before = this.tones.slice();
      for (let row = 1; row < SIZE - 1; row++)
        for (let column = 1; column < SIZE - 1; column++) {
          const at = row * SIZE + column;
          const tone = before[at];
          if (tone < 0) continue;
          const beside = [at - 1, at + 1, at - SIZE, at + SIZE];
          if (beside.some((other) => before[other] === tone)) continue;
          const around = [...beside, at - SIZE - 1, at - SIZE + 1, at + SIZE - 1, at + SIZE + 1].map((other) => before[other]);
          if (around.filter((other) => other === tone).length > 1) continue;
          let nearest = -1;
          for (const other of around)
            if (other >= 0 && other !== tone && (nearest < 0 || Math.abs(other - tone) < Math.abs(nearest - tone))) nearest = other;
          if (nearest >= 0) this.tones[at] = nearest;
        }
    }
  }

  /** A contact shade on the ground under each foot and beside the faces turned east. */
  shade() {
    const cast = (column: number, row: number, strength: number, ground: number) => {
      if (column >= SIZE || row < 0) return;
      const at = row * SIZE + column;
      if (this.tones[at] >= 0 || this.shades[at] >= strength) return;
      this.shades[at] = strength;
      this.kinds[at] = FLAT;
      this.values[at] = Math.round(ground) + 0.125;
    };
    for (let row = 0; row < SIZE; row++)
      for (let column = 0; column < SIZE; column++) {
        const at = row * SIZE + column;
        if (this.tones[at] < 0) continue;
        SHADE.forEach((strength, step) => {
          if (row === 0 || this.tones[at - SIZE] < 0) cast(column, row - 1 - step, strength, this.ground[at]);
          if (column + 1 < SIZE && this.tones[at + 1] < 0) cast(column + 1 + step, row, strength, this.ground[at]);
        });
      }
  }

  /** The square itself: its image, and a quad over each run of pixels in a column that lie in one plane. */
  cut(): CliffPaint {
    const pixels = new Uint8Array(PIXELS * PIXELS * 4);
    const positions: number[] = [];
    const uvs: number[] = [];
    const quad = (column: number, from: number, to: number, kind: number, value: number) => {
      const [x0, x1] = [(this.left + MARGIN + column) / CLIFF_PIXELS, (this.left + MARGIN + column + 1) / CLIFF_PIXELS];
      for (const [x, u, row] of [[x0, column, from], [x1, column + 1, from], [x1, column + 1, to], [x0, column, to]]) {
        const up = this.bottom + MARGIN + row;
        const [height, north] = kind === UPRIGHT ? [up - value, value] : [value, up - value];
        positions.push(x, height / CLIFF_PIXELS, -north / CLIFF_PIXELS);
        uvs.push(u / PIXELS, row / PIXELS);
      }
    };
    for (let column = 0; column < PIXELS; column++) {
      let [from, kind, value] = [0, 0, 0];
      for (let row = 0; row <= PIXELS; row++) {
        const at = (row + MARGIN) * SIZE + column + MARGIN;
        const tone = row < PIXELS ? this.tones[at] : -1;
        const shade = row < PIXELS ? this.shades[at] : 0;
        const painted = tone >= 0 || shade > 0;
        if (painted) {
          const color = tone >= 0 ? this.colors[at][tone] : CONTACT;
          const to = (row * PIXELS + column) * 4;
          pixels[to] = color[0];
          pixels[to + 1] = color[1];
          pixels[to + 2] = color[2];
          pixels[to + 3] = tone >= 0 ? 255 : shade;
        }
        if (kind && painted && this.kinds[at] === kind && this.values[at] === value) continue;
        if (kind) quad(column, from, row, kind, value);
        [from, kind, value] = painted ? [row, this.kinds[at], this.values[at]] : [0, 0, 0];
      }
    }
    const indices = new Uint32Array((positions.length / 12) * 6);
    for (let q = 0; q < positions.length / 12; q++)
      indices.set([0, 1, 2, 0, 2, 3].map((corner) => q * 4 + corner), q * 6);
    return { pixels, positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices };
  }
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/**
 * The cliffs' meshes for a map, kept a square at a time: a square is painted again only when the tiles that can show in
 * it, or its rock's colours, change.
 */
export class CliffSquares {
  private readonly squares = new Map<string, { from: string; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> }>();
  /** The squares that still show what they were painted from before, the longest waiting first. */
  private readonly waiting = new Set<string>();

  /** Whether the last update left squares to paint, so another should follow. */
  get unfinished() {
    return this.waiting.size > 0;
  }

  /** Paints the squares that changed, at most `limit` of them, and returns every square's mesh. */
  update(width: number, height: number, relief: MapRelief, rock: CliffRock, limit = Infinity): THREE.Mesh[] {
    const top = highest(relief);
    const changed = new Map<string, () => void>();
    const kept = new Set<string>();
    for (let sy = 0; sy * CLIFF_SQUARE < height + top; sy++)
      for (let sx = 0; sx * CLIFF_SQUARE < width; sx++) {
        const from = squareSources(width, height, relief, squareTiles(width, height, sx, sy, top), rock.type);
        if (from === null) continue;
        const key = `${sx},${sy}`;
        kept.add(key);
        if (this.squares.get(key)?.from === from) continue;
        changed.set(key, () => {
          this.remove(key);
          const paint = paintCliffSquare(width, height, relief, sx, sy, () => rock);
          this.squares.set(key, { from, mesh: squareMesh(paint) });
        });
      }
    for (const key of [...this.squares.keys()]) if (!kept.has(key)) this.remove(key);
    for (const key of [...this.waiting]) if (!changed.has(key)) this.waiting.delete(key);
    for (const key of changed.keys()) this.waiting.add(key);
    for (const key of [...this.waiting].slice(0, limit)) {
      changed.get(key)!();
      this.waiting.delete(key);
    }
    return [...this.squares.values()].map(({ mesh }) => mesh);
  }

  dispose() {
    for (const key of [...this.squares.keys()]) this.remove(key);
  }

  private remove(key: string) {
    const square = this.squares.get(key);
    if (!square) return;
    square.mesh.geometry.dispose();
    square.mesh.material.map?.dispose();
    square.mesh.material.dispose();
    this.squares.delete(key);
  }
}

/** Everything a square is painted from, or null where its tiles are all of one height and it stays empty. */
function squareSources(width: number, height: number, relief: MapRelief, [x0, y0, x1, y1]: TileArea, type: RockType) {
  // The line beside a tile also follows the tiles two further out.
  const [left, bottom] = [Math.max(x0 - 2, 0), Math.max(y0 - 2, 0)];
  const [right, above] = [Math.min(x1 + 2, width), Math.min(y1 + 2, height)];
  const tiles: number[] = [];
  let even = true;
  for (let row = bottom; row < above; row++)
    for (let column = left; column < right; column++) {
      const tile = row * width + column;
      const level = relief.levels[tile];
      even &&= relief.slopes[tile] === 0 && Math.max(level, 0) === Math.max(relief.levels[bottom * width + left], 0);
      tiles.push(level, relief.slopes[tile]);
    }
  if (even) return null;
  const ladders = relief.ladders.filter(({ x, y }) => x >= left && x < right && y >= bottom - 1 && y < above);
  return JSON.stringify([width, height, x0, y0, x1, y1, tiles, ladders, type.outline, type.ramp, type.detail]);
}

function squareMesh({ pixels, positions, uvs, indices }: CliffPaint) {
  const texture = new THREE.DataTexture(pixels, PIXELS, PIXELS, THREE.RGBAFormat);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  // Drawn a little towards the camera, over the ground and the wall it lies on.
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.01, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  return new THREE.Mesh(geometry, material);
}
