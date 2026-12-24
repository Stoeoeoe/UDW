import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { useTerrainStore } from '../store/useTerrainStore';
import type { Map as GameMap, MapRelief } from '../types/schema';
import { CLIFF_SQUARE, cliffSquareSources, type CliffRocks, type SquareSource } from './cliffArt';
import { CLIFF_PIXELS, cliffLines, groundLevels, type CliffLine, type CliffPoint } from './cliffLine';
import { cliffLedgeAt, defaultCliffType } from './cliffTypes';
import { fileSystem } from './fileSystem';
import { loadCliffRocks } from './groundArt';
import { tileLevels } from './reliefCells';

/**
 * A map's cliffs as the game reads them, so that Unity works out no line of its own: the lines, the ground of each tile
 * they cut, and their art cut into squares of the screen. Written to `baked/<map file>/` as `cliffs.vcliff`, naming each
 * square, with `cliff_<x>_<y>.glb`, `.png` and `_normal.png` per square.
 */
export const CLIFF_EXPORT_TILES = 16;
const PIXELS = CLIFF_EXPORT_TILES * CLIFF_PIXELS;
const PAINT_PIXELS = CLIFF_SQUARE * CLIFF_PIXELS;
const PAINTED = CLIFF_EXPORT_TILES / CLIFF_SQUARE;

/** A tile the lines cut: the level at each of its pixels, rows from the south, as runs of a level and a count. */
export interface CutGround {
  x: number;
  y: number;
  rle: number[];
}

/** A point of an exported line: x, north, the level above, the level below, east and north of the way it faces, and optional pull-up ledge flag (1). */
export type ExportedPoint =
  | [x: number, north: number, top: number, below: number, nx: number, ny: number]
  | [x: number, north: number, top: number, below: number, nx: number, ny: number, ledge: number];

export interface ExportedLine {
  /** The sloping side wall of a ramp. */
  ramp: boolean;
  /** In order, the higher ground on the left; a closed line ends where it starts. */
  points: ExportedPoint[];
}

export interface CliffManifest {
  mapId: string;
  pixelsPerTile: number;
  squareTiles: number;
  ground: CutGround[];
  lines: ExportedLine[];
  /** `hash` changes with a square's art, so an unchanged square is not written again. */
  squares: { name: string; hash: string }[];
}

export interface CliffSquare {
  name: string;
  hash: string;
  /** RGBA, rows from the top. The alpha of the shade on the ground is below 255. */
  color: Uint8ClampedArray;
  /** East, north and up as `n * 127 + 128`, rows from the top. */
  normal: Uint8ClampedArray;
  /** In the game view's space (x, height, -north, in tiles), as the rock's meshes; uv from the image's top left. */
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export function cutGround(width: number, height: number, relief: MapRelief): CutGround[] {
  const own = tileLevels(relief, width);
  const cut: CutGround[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pixels = groundLevels(width, height, relief, x, y);
      if (!pixels) continue;
      const rle: number[] = [];
      for (const pixel of pixels) {
        // 0 in a tile of the sea is the sea's own level there, as `groundLevelAt` reads it.
        const level = pixel === 0 && own[y * width + x] < 0 ? own[y * width + x] : pixel;
        if (rle.length && rle[rle.length - 2] === level) rle[rle.length - 1]++;
        else rle.push(level, 1);
      }
      cut.push({ x, y, rle });
    }
  return cut;
}

/** The pieces of the lines joined end to start into as long ones as they make. */
export function joinLines(
  pieces: readonly CliffLine[],
  ledgeAt?: (x: number, north: number, nx: number, ny: number, top: number) => boolean,
): ExportedLine[] {
  const key = ({ x, north, top, ramp }: CliffPoint) => `${x},${north},${top},${!!ramp}`;
  const starting = new Map<string, CliffLine[]>();
  const entered = new Set<string>();
  for (const piece of pieces) {
    const at = key(piece[0]);
    starting.set(at, [...(starting.get(at) ?? []), piece]);
    entered.add(key(piece[piece.length - 1]));
  }
  const used = new Set<CliffLine>();
  const rounded = (value: number) => Math.round(value * 10000) / 10000;
  const normalOf = ([a, b]: CliffLine, point: CliffPoint) => {
    const length = Math.hypot(b.x - a.x, b.north - a.north) || 1;
    return point.out ?? ([(b.north - a.north) / length, (a.x - b.x) / length] as const);
  };
  const exported = (piece: CliffLine, point: CliffPoint): ExportedPoint => {
    const [nx, ny] = normalOf(piece, point);
    return [rounded(point.x), rounded(point.north), rounded(point.top), rounded(point.below), rounded(nx), rounded(ny)];
  };
  const segmentIsLedge = (piece: CliffLine) => {
    if (!ledgeAt || piece[0].ramp || piece[piece.length - 1].ramp) return false;
    const [a, b] = [piece[0], piece[piece.length - 1]];
    const length = Math.hypot(b.x - a.x, b.north - a.north) || 1;
    const [nx, ny] = [(b.north - a.north) / length, (a.x - b.x) / length];
    return ledgeAt((a.x + b.x) / 2, (a.north + b.north) / 2, nx, ny, (a.top + b.top) / 2);
  };
  const lines: ExportedLine[] = [];
  const follow = (first: CliffLine) => {
    const points: ExportedPoint[] = [exported(first, first[0])];
    for (let piece: CliffLine | undefined = first; piece;) {
      used.add(piece);
      if (segmentIsLedge(piece)) {
        const start = points[points.length - 1];
        points[points.length - 1] = [start[0], start[1], start[2], start[3], start[4], start[5], 1];
      }
      points.push(exported(piece, piece[piece.length - 1]));
      piece = starting.get(key(piece[piece.length - 1]))?.find((next) => !used.has(next));
    }
    lines.push({ ramp: !!first[0].ramp, points });
  };
  // Lines with a loose start first; what is then left goes round in loops.
  for (const piece of pieces) if (!used.has(piece) && !entered.has(key(piece[0]))) follow(piece);
  for (const piece of pieces) if (!used.has(piece)) follow(piece);
  return lines;
}

/** FNV-1a over the bytes of the arrays. */
function hashOf(...arrays: ArrayBufferView[]): string {
  let hash = 0x811c9dc5;
  for (const array of arrays) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The paint squares an export square is put together from, with their places in it. */
function paintedIn(width: number, x: number, y: number, sourceOf: (sx: number, sy: number) => SquareSource | null) {
  const parts: { i: number; j: number; source: SquareSource }[] = [];
  for (let j = 0; j < PAINTED; j++)
    for (let i = 0; i < PAINTED; i++) {
      const [sx, sy] = [x * PAINTED + i, y * PAINTED + j];
      const source = sx * CLIFF_SQUARE < width ? sourceOf(sx, sy) : null;
      if (source) parts.push({ i, j, source });
    }
  return parts;
}

/** The art of the screen square `x, y`, counted in squares from the south-west; null where no cliff shows in it. */
export function exportSquare(width: number, height: number, relief: MapRelief, x: number, y: number,
  rocks: CliffRocks, parts = paintedIn(width, x, y, cliffSquareSources(width, height, relief, rocks))): CliffSquare | null {
  const color = new Uint8ClampedArray(PIXELS * PIXELS * 4);
  const normal = new Uint8ClampedArray(PIXELS * PIXELS * 4);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const { i, j, source } of parts) {
    const paint = source.paint();
    if (!paint.indices.length) continue;
    const first = positions.length / 3;
    for (const value of paint.positions) positions.push(value);
    for (let at = 0; at < paint.uvs.length; at += 2)
      uvs.push((i + paint.uvs[at]) / PAINTED, 1 - (j + paint.uvs[at + 1]) / PAINTED);
    for (const index of paint.indices) indices.push(first + index);
    for (let row = 0; row < PAINT_PIXELS; row++) {
      const top = PIXELS - 1 - (j * PAINT_PIXELS + row);
      for (let column = 0; column < PAINT_PIXELS; column++) {
        const from = row * PAINT_PIXELS + column;
        if (!paint.pixels[4 * from + 3]) continue;
        const to = 4 * (top * PIXELS + i * PAINT_PIXELS + column);
        color.set(paint.pixels.subarray(4 * from, 4 * from + 4), to);
        for (let axis = 0; axis < 3; axis++) normal[to + axis] = paint.normals[3 * from + axis] + 128;
        normal[to + 3] = 255;
      }
    }
  }
  if (!indices.length) return null;
  const art = { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
  return { name: `cliff_${x}_${y}`, hash: hashOf(color, normal, art.positions, art.uvs), color, normal, ...art };
}

/** How many squares of the screen a map's cliffs can show in: across, and up, where high ground reaches past the map. */
export function exportSquares(width: number, height: number, relief: MapRelief): [across: number, up: number] {
  const top = relief.levelCells.reduce((most, level) => Math.max(most, level), 0);
  return [Math.ceil(width / CLIFF_EXPORT_TILES), Math.ceil((height + top + 1) / CLIFF_EXPORT_TILES)];
}

/** What each square's files were last put together from, and their hash, by folder and name. */
const written = new Map<string, { from: string; hash: string }>();

/**
 * Writes the map's cliffs into `<folder>/`, leaving squares that have not changed. A map without cliffs, or whose palette
 * names no cliff rock, has none, and what an earlier save wrote is deleted.
 */
export async function exportCliffs(map: GameMap, folder: string): Promise<void> {
  const { relief, width, height } = map;
  if (!relief) return;
  await useTerrainStore.getState().load();
  const { palette, loadError } = useTerrainStore.getState();
  if (loadError) throw new Error(`The project's terrain palette could not be loaded: ${loadError}`);
  // A project without a palette has no cliff art.
  if (!palette) return;
  const last = await lastSquares(folder);
  const defaultRock = defaultCliffType(relief, palette);
  const ledgeAt = (x: number, north: number, nx: number, ny: number, top: number) => cliffLedgeAt(width, height, relief, x, north, nx, ny, top);
  const lines = defaultRock ? joinLines(cliffLines(width, height, relief), ledgeAt) : [];
  const squares: CliffManifest['squares'] = [];
  if (lines.length) {
    const rocks = await loadCliffRocks(palette.rockTypes ?? [], defaultRock!);
    const [across, up] = exportSquares(width, height, relief);
    const sourceOf = cliffSquareSources(width, height, relief, rocks);
    for (let y = 0; y < up; y++)
      for (let x = 0; x < across; x++) {
        // The editor goes on between the squares.
        await new Promise((resolve) => setTimeout(resolve));
        const parts = paintedIn(width, x, y, sourceOf);
        // A square that would come out as this session last wrote it is not put together again.
        const place = `${folder}/cliff_${x}_${y}`;
        const from = parts.map(({ i, j, source }) => `${i},${j}${source.from}`).join();
        const known = written.get(place);
        if (known?.from === from && last.get(`cliff_${x}_${y}`) === known.hash) {
          squares.push({ name: `cliff_${x}_${y}`, hash: known.hash });
          continue;
        }
        const square = exportSquare(width, height, relief, x, y, rocks, parts);
        if (!square) continue;
        const { name, hash } = square;
        squares.push({ name, hash });
        if (last.get(name) === hash) {
          written.set(place, { from, hash });
          continue;
        }
        await Promise.all([
          png(square.color).then((image) => fileSystem.saveProjectFile(`${folder}/${name}.png`, image)),
          png(square.normal).then((image) => fileSystem.saveProjectFile(`${folder}/${name}_normal.png`, image)),
          glb(square).then((mesh) => fileSystem.saveProjectFile(`${folder}/${name}.glb`, mesh)),
        ]);
        written.set(place, { from, hash });
      }
    const manifest: CliffManifest = { mapId: map.id, pixelsPerTile: CLIFF_PIXELS, squareTiles: CLIFF_EXPORT_TILES,
      ground: cutGround(width, height, relief), lines, squares };
    await fileSystem.saveProjectFile(`${folder}/cliffs.vcliff`,
      new Blob([`${JSON.stringify(manifest)}\n`], { type: 'application/json' }));
  } else if (last.size) await fileSystem.deleteProjectFile(`${folder}/cliffs.vcliff`);
  for (const name of last.keys())
    if (!squares.some((square) => square.name === name))
      for (const file of [`${name}.png`, `${name}_normal.png`, `${name}.glb`]) await fileSystem.deleteProjectFile(`${folder}/${file}`);
}

/** The squares of a folder's last export, by name with their hashes; none before the first. */
async function lastSquares(folder: string): Promise<Map<string, string>> {
  let text: string;
  try {
    text = await (await fileSystem.loadAsset(`${folder}/cliffs.vcliff`)).text();
  } catch {
    return new Map();
  }
  return new Map((JSON.parse(text) as CliffManifest).squares.map(({ name, hash }) => [name, hash]));
}

async function png(data: Uint8ClampedArray) {
  const canvas = new OffscreenCanvas(PIXELS, PIXELS);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), PIXELS, PIXELS), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

async function glb({ positions, uvs, indices }: CliffSquare) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  // Neighbouring quads share their corners, which makes the file smaller.
  const shared = mergeVertices(geometry);
  geometry.dispose();
  const file = await new GLTFExporter().parseAsync(new THREE.Mesh(shared), { binary: true }) as ArrayBuffer;
  shared.dispose();
  return new Blob([file]);
}
