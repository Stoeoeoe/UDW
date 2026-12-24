import * as THREE from 'three';
import type { GroundArt } from './groundPaint';
import type { MapRelief } from '../types/schema';
import { CLIFF_PIXELS, CORNER_CALM, cliffLines, type CliffCorner, type CliffLine, type TileArea } from './cliffLine';
import { fractalNoise, lattice } from './rockMesh';
import { changedCliffTiles, cliffLedgeAt, cliffTypeAt } from './cliffTypes';
import { CELLS_PER_TILE } from './groundWeights';
import type { RockType } from './rockTypes';

/**
 * Paints the cliffs along their lines (`cliffLine`): one face folded into uneven ridges broken into angular blocks, with
 * narrow recesses, ledges on a high face and hairline cracks, a crumbly lip closed by a dark outline along the top and a contact shade at the foot, in
 * the half shades of a rock type's outline and five shades, with the marks of its detail sprite. A turn of the line is
 * one fold: a ridge round an outer corner, a recess in an inner one. Where the higher ground's rock type changes, the
 * folds and blocks run on and each block takes one type's colours.
 *
 * The art is painted a square of the screen at a time: across, and up the screen (north plus height), in pixels. Each
 * painted pixel also knows where in the world it is, so rock and placed things sort against it. Every choice is made
 * from the pixel's surroundings on the map, so a square is the same however much else is painted.
 * Each pixel also keeps the way its surface faces, for the game's light (`cliffExport`).
 */
export const CLIFF_SQUARE = 8;
const PIXELS = CLIFF_SQUARE * CLIFF_PIXELS;
/** Painted around a square and cut off again, for what reaches in from beside it. */
const MARGIN = 8;
const SIZE = PIXELS + 2 * MARGIN;
/** How far from a point of a line its face, lip and shade can fall, in pixels. */
const REACH = CLIFF_PIXELS;
/** How far the face reaches out sideways at its foot, which shows a face that runs north and south. */
const LEAN = 6;
/** About how wide a fold is. */
const FOLD = 11;
const STEP = 0.55;
/** How far a block can reach along the face for its rock type, either way, in pixels: it keeps a change-over ragged. */
const MIXED = 5;
/** How far from a turn of the line its fold reaches, and how far other folds keep their distance. */
const CORNER = 6;
const CALM = CORNER_CALM * CLIFF_PIXELS;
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

/** The rocks cliffs can be drawn as, by type id; '' is the default. */
export type CliffRocks = ReadonlyMap<string, CliffRock>;

/** A rock as painted: its eleven tones (the outline, its five shades and the halves between them) and its marks. */
interface Look {
  colors: number[][];
  detail: GroundArt;
}

/** The look of the rock behind a point of a cliff facing `nx, ny`; all in pixels. */
type LookAt = (x: number, north: number, nx: number, ny: number, top: number) => Look;

function looks(width: number, height: number, relief: MapRelief, rocks: CliffRocks): LookAt {
  const made = new Map<string, Look>();
  const lookOf = (id: string) => {
    let look = made.get(id);
    if (look) return look;
    const rock = rocks.get(id);
    if (!rock) throw new Error(id ? `Cliffs have rock type '${id}', which the terrain palette does not list.` : 'Cliffs need a default rock.');
    const six = [rock.type.outline, ...rock.type.ramp].map(rgb);
    const colors = Array.from({ length: 11 }, (_, tone) =>
      six[tone >> 1].map((channel, at) => Math.round((channel + six[(tone + 1) >> 1][at]) / 2)));
    made.set(id, (look = { colors, detail: rock.detail }));
    return look;
  };
  if (!relief.cliffTypes) {
    const only = lookOf('');
    return () => only;
  }
  return (x, north, nx, ny, top) => lookOf(cliffTypeAt(width, height, relief,
    x / CLIFF_PIXELS, north / CLIFF_PIXELS, nx, ny, top / CLIFF_PIXELS));
}

export interface CliffPaint {
  /** RGBA, `CLIFF_SQUARE` tiles each way, rows from the bottom of the screen. */
  pixels: Uint8Array;
  /** Each painted pixel's facing as east, north and up in -127 to 127, three to a pixel, rows as `pixels`. */
  normals: Int8Array;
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

const tops = new WeakMap<readonly number[], number>();

/** One more than the highest level of the ground; kept, as every paint of the squares asks. */
function highest({ levelCells }: MapRelief): number {
  let top = tops.get(levelCells);
  if (top === undefined) tops.set(levelCells, (top = levelCells.reduce((most, level) => Math.max(most, level), 0) + 1));
  return top;
}

/** Paints the screen square `sx, sy` (in squares from the south-west). */
export function paintCliffSquare(
  width: number,
  height: number,
  relief: MapRelief,
  sx: number,
  sy: number,
  rocks: CliffRocks,
): CliffPaint {
  return paintLines(cliffLines(width, height, relief, squareTiles(width, height, sx, sy, highest(relief))), sx, sy,
    looks(width, height, relief, rocks), !!relief.cliffTypes, ledgeTester(width, height, relief));
}

type LedgeAt = (x: number, north: number, nx: number, ny: number, top: number) => boolean;

function ledgeTester(width: number, height: number, relief: MapRelief): LedgeAt {
  return (x, north, nx, ny, top) =>
    cliffLedgeAt(width, height, relief, x / CLIFF_PIXELS, north / CLIFF_PIXELS, nx, ny, top / CLIFF_PIXELS);
}

/** A screen square's cliffs as they are to be painted; `from` says all that the art depends on. */
export interface SquareSource {
  from: string;
  paint: () => CliffPaint;
}

/** The square last painted at each place of the screen, so that saving takes what the view has painted. */
const lastPainted = new Map<string, { from: string; paint: CliffPaint }>();

const detailHashes = new WeakMap<GroundArt, number>();

/** FNV-1a of a detail sprite, as each load of the rocks decodes it again. */
function detailHash(detail: GroundArt): number {
  let hash = detailHashes.get(detail);
  if (hash === undefined) {
    hash = 0x811c9dc5;
    for (const byte of detail.rgba) hash = Math.imul(hash ^ byte, 0x01000193);
    detailHashes.set(detail, (hash >>>= 0));
  }
  return hash;
}

/**
 * The screen squares of a map's cliffs, null where no line reaches one. Each square works out its own lines, whoever
 * asks, so that what it is painted from reads the same.
 */
export function cliffSquareSources(width: number, height: number, relief: MapRelief,
  rocks: CliffRocks): (sx: number, sy: number) => SquareSource | null {
  const top = highest(relief);
  const style = JSON.stringify([...rocks].map(([id, { type, detail }]) => [id, type.outline, type.ramp, detailHash(detail)]));
  const lookAt = looks(width, height, relief, rocks);
  const ledgeAt = ledgeTester(width, height, relief);
  const mixed = !!relief.cliffTypes;
  return (sx, sy) => {
    const area = squareTiles(width, height, sx, sy, top);
    const own = cliffLines(width, height, relief, area).filter((line) => line.some((point) => reaches(point, sx, sy)));
    if (!own.length) return null;
    const from = JSON.stringify([width, height, mixed, own, style, typesIn(width, height, relief, area)]);
    return { from, paint: () => {
      const place = `${width}x${height}:${sx},${sy}`;
      let known = lastPainted.get(place);
      if (known?.from !== from) lastPainted.set(place, (known = { from, paint: paintLines(own, sx, sy, lookAt, mixed, ledgeAt) }));
      return known.paint;
    } };
  };
}

/** Paints the screen square from the lines of the tiles that can show in it. */
function paintLines(
  lines: readonly CliffLine[],
  sx: number,
  sy: number,
  lookAt: LookAt,
  mixed: boolean,
  ledgeAt: LedgeAt,
): CliffPaint {
  const canvas = new Canvas(sx * PIXELS - MARGIN, sy * PIXELS - MARGIN);
  const samples = sampleLines(lines, lookAt, canvas, ledgeAt);
  // The front first, so that what stands behind is found covered and costs nothing.
  for (const sample of [...samples].sort((a, b) => a.north - b.north)) if (canvas.beside(sample.x)) paintFace(canvas, sample, mixed ? lookAt : undefined);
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
  /** Out from the cliff, over the drop. */
  nx: number;
  ny: number;
  /** Whether its face is in sight, whether it lies at an end where the line turns out of sight, and whether it borders a ramp. */
  seen: boolean;
  closing: boolean;
  ramp: boolean;
  ledge: boolean;
  /** The nearest sharp bend of the line, its `along` in pixels. */
  corner: CliffCorner | null;
  /** The rock its lip is drawn as. */
  look: Look;
}

/** The way the cliff faces at each end of a piece. */
function facings([a, b]: CliffLine): (readonly [number, number])[] {
  const [dx, dy] = [b.x - a.x, b.north - a.north];
  const length = Math.hypot(dx, dy) || 1;
  const square = [dy / length, -dx / length] as const;
  return [a.out ?? square, b.out ?? square];
}

/** A face turned north is out of sight. */
const inSight = (line: CliffLine) => {
  const [a, b] = facings(line);
  return (a[1] + b[1]) / 2 <= 0.35;
};

/** Points close together along the lines that can reach the canvas, each with the way the cliff faces there. */
function sampleLines(
  lines: readonly CliffLine[],
  lookAt: LookAt,
  canvas: Canvas,
  ledgeAt: LedgeAt,
): Sample[] {
  const key = ({ x, north, top }: CliffLine[number]) => `${x},${north},${top}`;
  const hidden = new Set<string>();
  for (const line of lines) if (!inSight(line)) for (const point of line) hidden.add(key(point));
  const samples: Sample[] = [];
  for (const line of lines) {
    const [a, b] = line;
    if (!canvas.reaches(a) && !canvas.reaches(b)) continue;
    const seen = inSight(line);
    const [na, nb] = facings(line);
    const length = Math.hypot(b.x - a.x, b.north - a.north) * CLIFF_PIXELS;
    const steps = Math.ceil(length / 0.45);
    for (let step = 0; step < steps; step++) {
      const t = (step + 0.5) / steps;
      const mix = (from: number, to: number) => from + (to - from) * t;
      const [nx, ny] = [mix(na[0], nb[0]), mix(na[1], nb[1])];
      const norm = Math.hypot(nx, ny) || 1;
      // The bend nearer to this step; between two ends near the same one, the way along to it runs on.
      const near = t < 0.5 ? a.corner ?? b.corner : b.corner ?? a.corner;
      const along = near && (near === a.corner ? near.along * CLIFF_PIXELS + t * length : near.along * CLIFF_PIXELS - (1 - t) * length);
      const [x, north] = [mix(a.x, b.x) * CLIFF_PIXELS, mix(a.north, b.north) * CLIFF_PIXELS];
      const top = mix(a.top, b.top) * CLIFF_PIXELS;
      // The lip changes over a little to either side of where the types meet, as the ground does.
      const aside = fractalNoise(x / 6, north / 6, 7140, 1) * MIXED;
      samples.push({
        x,
        north,
        top,
        below: mix(a.below, b.below) * CLIFF_PIXELS,
        nx: nx / norm,
        ny: ny / norm,
        seen,
        closing: seen && ((t * length < 1.2 && hidden.has(key(a))) || ((1 - t) * length < 1.2 && hidden.has(key(b)))),
        corner: near && Math.abs(along!) < CORNER_CALM * CLIFF_PIXELS ? { ...near, along: along! } : null,
        ramp: !!(a.ramp && b.ramp),
        ledge: !(a.ramp && b.ramp) && ledgeAt(x, north, nx / norm, ny / norm, top),
        look: lookAt(x - (ny / norm) * aside, north + (nx / norm) * aside, nx / norm, ny / norm, top),
      });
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
function cornerTone({ corner }: Sample) {
  const { along, turn, out } = corner!;
  // The ways the faces before and after the bend point: half its angle either side of the way at the bend.
  const half = Math.asin(clamp(turn, -1, 1)) / 2;
  const sides = [-half, half].map((angle) =>
    [out[0] * Math.cos(angle) - out[1] * Math.sin(angle), out[0] * Math.sin(angle) + out[1] * Math.cos(angle)]);
  const [own, other] = along < 0 ? sides : [sides[1], sides[0]];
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

/** The face below one point of a line, down to the ground there; with `lookAt`, each block finds its own rock. */
function paintFace(canvas: Canvas, sample: Sample, lookAt?: LookAt) {
  const { x, north, top, below, nx, ny, corner } = sample;
  let { look } = sample;
  let block: number | undefined;
  const drop = top - below;
  if (!sample.seen || drop < 0.5) return;
  const [tx, ty] = [-ny, nx];
  canvas.facing = [nx, ny];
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
    // A block is all of one rock: that behind the line where its fold stands, a little to one side or the other.
    if (lookAt && which * 8191 + over !== block) {
      block = which * 8191 + over;
      const by = (random(which, over, 7141) - 0.5) * 2 * MIXED - aside;
      look = lookAt(x + tx * by, north + ty * by, nx, ny, top);
    }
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
    const { colors, detail } = look;
    const patch = Math.floor(random(idX, idY, 7117) * detail.width * detail.height);
    // What reaches past the foot lies on the ground there, and so does what would stand below it by the rounding.
    // Ramp walls stay upright so flat quads never clip jaggedly through the sloped ground.
    if (!sample.ramp && (t > drop || up < Math.round(north) + Math.round(below))) canvas.paint(across, up, value, colors, FLAT, Math.round(below) + 0.25, north, t, below, detail, patch);
    else canvas.paint(across, up, value, colors, UPRIGHT, Math.round(north), north, t, below, detail, patch);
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
    const { nx, ny } = sample;
    const block = [Math.floor(sample.x / 5), Math.floor(sample.north / 5)];
    const broken = random(block[0], block[1], 7201);
    const tone = broken < 0.2 ? 8 : broken < 0.75 ? 9 : 10;
    const at = (out: number) => [Math.floor(sample.x + nx * out), Math.floor(sample.north + sample.top + ny * out - 0.5)] as const;
    if (sample.ledge && !sample.ramp) {
      const along = Math.floor(sample.x * -ny + sample.north * nx);
      const notch = ((along % 4) + 4) % 4 === 0;
      const grip = notch ? 8 : 10;
      lip(sample, ...at(0), grip);
      lip(sample, ...at(sample.seen ? -1 : 1), grip);
      continue;
    }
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
    const { nx, ny } = sample;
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
  /** East and north of each upright pixel's facing, in -127 to 127. */
  private readonly normals = new Int8Array(SIZE * SIZE * 2);
  /** The way the face being painted looks; upright pixels keep it. */
  facing: readonly [number, number] = [0, -1];
  /** The pixels of the lip and its stones, each with the piece it belongs to. */
  private readonly lip: (Sample | undefined)[] = new Array(SIZE * SIZE);

  constructor(private readonly left: number, private readonly bottom: number) {}

  /** Whether the art of a point of a line can fall on the canvas. */
  reaches({ x, north, top, below }: CliffLine[number]) {
    const [px, pn] = [x * CLIFF_PIXELS - this.left, north * CLIFF_PIXELS - this.bottom];
    return px > -REACH && px < SIZE + REACH && pn + top * CLIFF_PIXELS > -REACH && pn + below * CLIFF_PIXELS < SIZE + REACH;
  }

  /** Whether the face of a point this far east, in pixels, can fall on the canvas. */
  beside(x: number) {
    return x - this.left > -REACH && x - this.left < SIZE + REACH;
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
    if (kind === UPRIGHT) this.normals.set([Math.round(this.facing[0] * 127), Math.round(this.facing[1] * 127)], 2 * at);
    if (detail) this.details[at] = detail;
    this.patches[at] = patch;
    return at;
  }

  /** A pixel of the lip or of a stone on it, flat at `height`. */
  rim(x: number, up: number, tone: number, sample: Sample, height: number) {
    const at = this.paint(x, up, tone, sample.look.colors, FLAT, height, sample.north, 0, sample.below);
    if (at >= 0) this.lip[at] = sample;
  }

  /** The dark line on the higher side of the lip, softer where the light falls on the edge. */
  outline() {
    for (let row = 1; row < SIZE - 1; row++)
      for (let column = 1; column < SIZE - 1; column++) {
        const at = row * SIZE + column;
        const sample = this.lip[at];
        if (!sample) continue;
        const { nx, ny } = sample;
        const tone = lightOn(nx, ny) > 0.55 ? 1 : 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (dx * nx + dy * ny > -0.3 || this.lip[at + dy * SIZE + dx]) continue;
          this.paint(this.left + column + dx, this.bottom + row + dy, tone, sample.look.colors, FLAT,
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
    const normals = new Int8Array(PIXELS * PIXELS * 3);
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
          normals.set(this.kinds[at] === UPRIGHT ? [this.normals[2 * at], this.normals[2 * at + 1], 0] : [0, 0, 127],
            (row * PIXELS + column) * 3);
        }
        if (kind && painted && this.kinds[at] === kind && this.values[at] === value) continue;
        if (kind) quad(column, from, row, kind, value);
        [from, kind, value] = painted ? [row, this.kinds[at], this.values[at]] : [0, 0, 0];
      }
    }
    const indices = new Uint32Array((positions.length / 12) * 6);
    for (let q = 0; q < positions.length / 12; q++)
      indices.set([0, 1, 2, 0, 2, 3].map((corner) => q * 4 + corner), q * 6);
    return { pixels, normals, positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices };
  }
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** Whether the art of a point of a line can fall in a screen square or its margin. */
function reaches({ x, north, top, below }: CliffLine[number], sx: number, sy: number) {
  const [px, pn] = [x * CLIFF_PIXELS - (sx * PIXELS - MARGIN), north * CLIFF_PIXELS - (sy * PIXELS - MARGIN)];
  return px > -REACH && px < SIZE + REACH && pn + top * CLIFF_PIXELS > -REACH && pn + below * CLIFF_PIXELS < SIZE + REACH;
}

/**
 * The cliffs' meshes for a map, kept a square at a time: a square is painted again only when the lines that can show in
 * it, or its rock's colours, change.
 */
export class CliffSquares {
  private readonly squares = new Map<string, { drawn: string; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> }>();
  /** The relief and the rest that the squares not listed as waiting are painted from. */
  private from?: { relief: MapRelief; rest: string };
  /** The squares that may have changed and are not yet looked at, the longest waiting first. */
  private readonly waiting = new Map<string, [sx: number, sy: number]>();

  /** Whether the last update left squares to paint, so another should follow. */
  get unfinished() {
    return this.waiting.size > 0;
  }

  /** Brings the squares up to date, or as many as `budget` milliseconds allow: the others keep their art till later. */
  update(width: number, height: number, relief: MapRelief, rocks: CliffRocks, budget = Infinity): THREE.Mesh[] {
    const started = performance.now();
    const top = highest(relief);
    const style = JSON.stringify([...rocks].map(([id, { type, detail }]) => [id, type.outline, type.ramp, detailHash(detail)]));
    const rest = JSON.stringify([width, height, top, style]);
    const known = this.from?.rest === rest && this.from.relief.slopes === relief.slopes && this.from.relief.ladders === relief.ladders
      ? this.from.relief : undefined;
    const dirty = this.waiting;
    if (!known) dirty.clear();
    const add = (x0: number, y0: number, x1: number, y1: number) => {
      for (let sy = Math.max(Math.floor(y0 / CLIFF_SQUARE), 0); sy * CLIFF_SQUARE < Math.min(y1 + 1, height + top); sy++)
        for (let sx = Math.max(Math.floor(x0 / CLIFF_SQUARE), 0); sx * CLIFF_SQUARE < Math.min(x1 + 1, width); sx++)
          dirty.set(`${sx},${sy}`, [sx, sy]);
    };
    if (!known) add(0, 0, width, height + top);
    else
      // A line follows the cells a few tiles around it, and its face stands up the screen from it.
      for (const tile of changedCliffTiles(known, relief, width)) {
        const [x, y] = [tile % width, Math.floor(tile / width)];
        add(x - 2, y - 2, x + 2, y + 2 + top);
      }
    this.from = { relief: { ...relief }, rest };
    // Squares a lower map no longer reaches.
    if (!known) for (const key of [...this.squares.keys()]) if (!dirty.has(key)) this.remove(key);

    const sourceOf = cliffSquareSources(width, height, relief, rocks);
    let painted = 0;
    for (const [key, [sx, sy]] of dirty) {
      // One square at least, however little time is left, so that the painting ends.
      if (painted && performance.now() - started > budget) break;
      dirty.delete(key);
      const source = sourceOf(sx, sy);
      if (!source) {
        this.remove(key);
        continue;
      }
      // Cells near a square change more often than its lines do.
      if (this.squares.get(key)?.drawn === source.from) continue;
      this.remove(key);
      this.squares.set(key, { drawn: source.from, mesh: squareMesh(source.paint()) });
      painted++;
    }
    return [...this.squares.values()].map(({ mesh }) => mesh);
  }

  dispose() {
    this.from = undefined;
    this.waiting.clear();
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

/** The cliff types of the cells of an area, as they come: what of them a square there is painted from. */
function typesIn(width: number, height: number, { cliffTypes, cliffLedges }: MapRelief, [x0, y0, x1, y1]: TileArea): string {
  if (!cliffTypes && !cliffLedges) return '';
  let found = '';
  for (let row = (height - y1) * CELLS_PER_TILE; row < (height - y0) * CELLS_PER_TILE; row++)
    for (let column = x0 * CELLS_PER_TILE; column < x1 * CELLS_PER_TILE; column++) {
      const cell = row * width * CELLS_PER_TILE + column;
      found += `${cliffTypes?.[cell] ?? ''}:${cliffLedges?.[cell] ? 1 : 0},`;
    }
  return found;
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
