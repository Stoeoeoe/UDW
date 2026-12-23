import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CAMERA_DISTANCE,
  gameLit,
  heightImage,
  normalImage,
  outlineFaces,
  pixelDistances,
  screenUv,
  type BakeView,
} from '../../../lib/buildings/exteriorBake';
import type { GameLight } from '../../../lib/gameLight';
import { fileSystem } from '../../../lib/fileSystem';
import { loadGroundPalette } from '../../../lib/groundArt';
import { POND_COLOR, SEA_COLOR } from '../../../lib/mapGameMesh';
import { CELLS_PER_TILE } from '../../../lib/groundWeights';
import { MapGroundTexture, srgbBytes } from '../../../lib/mapGroundTexture';
import { ROCK_SHADER, buildRockGeometry, loadRockDetails, ROCK_TEXELS, disposeRockMaterials, rockMaterials, rockTypeGeometry, type RockGround, type RockVegetation } from '../../../lib/rockArt';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { fractalNoise, lattice, ROCK_GRID, rockHeightAt, type RockSurface } from '../../../lib/rockMesh';
import { rockSurface } from '../../../lib/rockSurfaces';
import { growScrub, outlineLeaves, slivers } from '../../../lib/rockScrub';
import { mountainsOf, shadowReach } from '../../../lib/rockMountains';
import { cropImage, cutRock, type RockCut } from '../../../lib/rockCut';
import { ROCK_PIECE_SHADER, buildRockPieces, createRockPieceMaterial, geometryBounds, rasterizePiecesIntoHeights, type BuiltRockPiece } from '../../../lib/rockPieces';
import type { RockType } from '../../../lib/rockTypes';
import { drawWaterline } from '../../../lib/rockWaterline';
import { plantGrowth } from '../../../lib/standingRocks';
import type { Map as GameMap } from '../../../types/schema';
import { drawGeometry } from '../building/ArchitecturePreview';

/**
 * How many levels above the rock its own shadows are looked for: the art draws each standing rock whole over a stepped
 * surface, whose steps would tear a shadow into streaks. Unity's `RockBakeImporter` sets the same.
 */
const SHADOW_LIFT = 1;

/** How far in from the silhouette an edge no rock covers is left out, in texels. */
const EDGE_TRIM = 7;

/** The radius the silhouette's corners are rounded to, in texels, so the mesh's square corners do not show. */
const ROUNDED = 3;

/** How far round a bush its mountain counts for how near its top the bush stands, in tiles. */
const AROUND = 6;

/** How much further than the ground grows up it a rock's foot is dark, in texels. */
const FOOT_SHADE = 4;
/** The light left on the ground where it meets a rock, and on the rock just above the ground. */
const CONTACT = 0.62;
const FOOT_LIGHT = 0.5;

/** The part of the map rock stands on, in the scene: x east, z south. */
interface RockBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The rock baked for the game view: its surfaces mapped onto the lit image. */
export interface BakedRock {
  geometry: THREE.BufferGeometry;
  texture: THREE.Texture;
}

/** A bake's lit image, rows from the top. */
export function bakedTexture(pixels: Uint8ClampedArray, width: number, height: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** What a map's rock is baked from: its painted rock, the ground and plants painted for it, and the rocks placed on their own. */
export interface RockScene {
  rock: RockSurface | null;
  ground: RockGround | null;
  vegetation: RockVegetation | null;
  pieces: readonly BuiltRockPiece[];
}

/** What one bake shows: a mountain by its number, a rock placed on its own, or, with neither, all the painted rock. */
interface RockPart {
  geometry: THREE.BufferGeometry;
  mountain?: number;
  piece?: BuiltRockPiece;
}

/**
 * Prepares `renderer` to draw rock without holding up anything else: the graphics card compiles the shaders in the
 * background, which takes it seconds. `renderer` keeps them until it is disposed.
 */
export async function compileRockShaders(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  for (const shader of [ROCK_SHADER, ROCK_PIECE_SHADER])
    scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial(shader)));
  renderer.compile(scene, new THREE.OrthographicCamera());
  // Not three's `compileAsync`, which fails when the renderer is disposed meanwhile.
  const programs = [...renderer.info.programs!] as (THREE.WebGLProgram & { isReady(): boolean })[]; // Missing in three's types.
  while (!programs.every((program) => program.isReady())) await new Promise((resolve) => setTimeout(resolve, 10));
}

/**
 * Draws rock for its bakes. It keeps its graphics context and the last rock's materials, as preparing those takes
 * longer than drawing a mountain; `dispose` frees them.
 */
export class RockBaker {
  private renderer: THREE.WebGLRenderer | null = null;
  private compiled: Promise<void> | null = null;
  private prepared: { rock: RockSurface; ground: RockGround | null; vegetation: RockVegetation | null; materials: THREE.ShaderMaterial[] } | null = null;
  private pieceMaterial: THREE.ShaderMaterial | null = null;

  /**
   * Part of the rock for the game view: drawn as `drawRock` draws it, then lit as the game lights it (see `gameLit`),
   * shadows of all the rock included. The shadow it casts on the ground is left out: the lighting knows only flat ground
   * at level 0.
   */
  async bake(part: RockPart, scene: RockScene, light: GameLight): Promise<BakedRock> {
    const { view, color, surface, inked, depth, normal, distances, bounds } = await this.draw(part, scene);
    const lit = gameLit(color, normal, distances, view, rockHeights(scene, shadingBounds(scene, bounds, light)), light, SHADOW_LIFT, false);
    for (let index = 0; index < surface.length; index++) if (!inked[index]) lit[4 * index + 3] = 0;
    const texture = bakedTexture(lit, view.width, view.height);
    return { geometry: mappedGeometry(shownPositions(part.geometry, outlineFaces(view, surface, inked, depth)), view), texture };
  }

  /** Gets ready to draw ahead of the first bake, which otherwise waits for the shaders. */
  prepare(): Promise<void> {
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ alpha: true });
      this.compiled = compileRockShaders(this.renderer);
    }
    return this.compiled!;
  }

  async draw(part: RockPart, scene: RockScene) {
    const { rock, ground, vegetation } = scene;
    const types = part.piece ? [part.piece.type] : rock!.types;
    const details = await loadRockDetails(types);
    await this.prepare();
    if (!this.renderer) throw new Error('The rock baker was closed while it prepared to draw.');
    // Old materials go only once the new ones are drawn with, so the graphics card keeps the shader they share.
    if (part.piece) {
      const { piece, type } = part.piece;
      const last = this.pieceMaterial;
      this.pieceMaterial = createRockPieceMaterial(type, 0, details[0], null, piece.seed, piece.baseY, ground, ground?.texture ?? null);
      const drawn = drawRock(this.renderer, [this.pieceMaterial], types, part, scene);
      last?.dispose();
      return drawn;
    }
    const last = this.prepared;
    if (last?.rock !== rock || last?.ground !== ground || last?.vegetation !== vegetation)
      this.prepared = { rock: rock!, ground, vegetation, materials: rockMaterials(rock!, details, null, ground, vegetation) };
    const drawn = drawRock(this.renderer, this.prepared!.materials, types, part, scene);
    if (last && last !== this.prepared) disposeRockMaterials(last.materials);
    return drawn;
  }

  dispose() {
    if (this.prepared) disposeRockMaterials(this.prepared.materials);
    this.prepared = null;
    this.pieceMaterial?.dispose();
    this.pieceMaterial = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}

/**
 * Part of the rock through the game camera at `ROCK_TEXELS` per tile, as the building bake draws a building: its rock
 * types' art at full sun with a silhouette in the outline colour of the type beside it, each pixel's normal and distance
 * from the camera, and the bounds of what the part stands over. `types` are the ones `materials` number their pixels by.
 */
function drawRock(renderer: THREE.WebGLRenderer, materials: THREE.ShaderMaterial[], types: readonly RockType[],
  { geometry: rockGeometry, mountain, piece }: RockPart, { rock, ground, vegetation }: RockScene) {
  const bounds = geometryBounds([rockGeometry]);
  const left = Math.floor(bounds.minX) - 1;
  const top = Math.ceil(bounds.maxUp) + 1;
  const width = (Math.ceil(bounds.maxX) + 1 - left) * ROCK_TEXELS;
  const height = (top - Math.floor(bounds.minUp) + 1) * ROCK_TEXELS;
  const view: BakeView = { left, top, pixel: 1 / ROCK_TEXELS, width, height };
  const camera = new THREE.OrthographicCamera(0, width / ROCK_TEXELS, 0, -height / ROCK_TEXELS, 0, 2 * CAMERA_DISTANCE);
  // The game's view, its top-left corner at the view's: across stays across, up is height less southing, and the
  // camera stands `CAMERA_DISTANCE` off along the view, as the lighting reads the depths.
  camera.matrixWorldInverse.set(1, 0, 0, -left, 0, 1, -1, -top, 0, 1, 1, -CAMERA_DISTANCE, 0, 0, 0, 1);
  camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
  camera.matrixWorldAutoUpdate = false;

  const scene = new THREE.Scene();
  materials.forEach((material, index) => scene.add(new THREE.Mesh(piece ? rockGeometry : rockTypeGeometry(rockGeometry, index), material)));
  for (const material of materials) material.uniforms.pass.value = 0;
  renderer.setSize(width, height);
  renderer.render(scene, camera);
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  context.drawImage(renderer.domElement, 0, 0);
  const color = context.getImageData(0, 0, width, height).data;
  const drawPass = (pass: number) => {
    for (const material of materials) material.uniforms.pass.value = pass;
    renderer.render(scene, camera);
    context.clearRect(0, 0, width, height);
    context.drawImage(renderer.domElement, 0, 0);
    return context.getImageData(0, 0, width, height).data;
  };
  // Each pixel's type, as its place in the order plus one; 0 off the rock.
  const ids = drawPass(1);
  // Each pixel's facing as the art is shaded by it, smoothed across the rock's triangles, so the light does not
  // streak the faces triangle by triangle.
  const facings = drawPass(2);
  const normal = new Float32Array(width * height * 3);
  for (let index = 0; index < width * height; index++)
    if (facings[4 * index + 3]) for (let axis = 0; axis < 3; axis++) normal[3 * index + axis] = facings[4 * index + axis] / 127.5 - 1;
  const outlines = types.map(({ outline }) => [1, 3, 5].map((at) => parseInt(outline.slice(at, at + 2), 16)));
  const { depth } = drawGeometry(renderer, scene, camera, width, height);

  const surface = new Uint8ClampedArray(width * height);
  for (let index = 0; index < surface.length; index++) surface[index] = color[4 * index + 3] === 255 ? 1 : 0;
  // Rock under the sea is no part of the silhouette: what stands out of the water ends at it as at open ground.
  const sunken = (index: number) => surface[index] === 1 && Math.abs(ids[4 * index + 2] - 127) < 10;
  // Texels past a standing rock's edge are left out from the silhouette inwards, where the mountain is not behind them.
  const behind = rock && !piece ? mountainTexels(rock, view, mountain) : new Uint8Array(width * height);
  // So is a thin edge no rock covers, up to `EDGE_TRIM` texels in from outside the rock, so the outline follows whole
  // rocks. Not in from the sea, where it would tear the rock from its part under the water.
  const past = (index: number, away: number) => surface[index] && !sunken(index)
    && ((ids[4 * index + 1] === 255 && !behind[index]) || (ids[4 * index + 1] > 0 && away <= EDGE_TRIM));
  // The image's corner is empty, so everything open round the rock is reached from it; a pinhole between rocks is not,
  // and the silhouette closes it.
  const open = [0];
  const reached = new Uint8Array(width * height);
  const inwards = new Uint8Array(width * height);
  reached[0] = 1;
  for (let index = 0; index < surface.length; index++) {
    if (!sunken(index)) continue;
    reached[index] = 1;
    inwards[index] = EDGE_TRIM;
    open.push(index);
  }
  for (let next = 0; next < open.length; next++) {
    const index = open[next];
    const x = index % width;
    for (const beside of [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index - width, index + width]) {
      if (beside < 0 || beside >= surface.length || reached[beside]) continue;
      const away = surface[beside] ? Math.min(255, inwards[index] + 1) : 0;
      if (surface[beside] && !past(beside, away)) continue;
      reached[beside] = 1;
      inwards[beside] = away;
      surface[beside] = 0;
      color[4 * beside + 3] = 0;
      open.push(beside);
    }
  }
  const solid = surface.map((_, index) => Number(!reached[index] || sunken(index)));
  const rounded = roundCorners(solid, width, height, ROUNDED);
  for (let index = 0; index < surface.length; index++) {
    if (!solid[index] || rounded[index] || sunken(index)) continue;
    surface[index] = 0;
    color[4 * index + 3] = 0;
  }
  // How high a texel lies, as a share of the highest point its mountain has within `AROUND` tiles of it; for a rock placed
  // on its own, of the highest rock there.
  const placeOf = (index: number) => {
    const up = top - (Math.floor(index / width) + 0.5) / ROCK_TEXELS;
    const sum = CAMERA_DISTANCE - depth[index];
    return { level: (sum + up) / 2, north: (up - sum) / 2, east: left + (index % width + 0.5) / ROCK_TEXELS };
  };
  const nearest = rock && !piece ? mountainsOf(rock).nearest : null;
  const mountainAt = (east: number, north: number) => {
    if (!rock || !nearest) return 0;
    const [column, row] = [Math.round(east * ROCK_GRID), Math.round(north * ROCK_GRID)];
    return nearest[Math.min(rock.rows - 1, Math.max(0, row)) * rock.columns + Math.min(rock.columns - 1, Math.max(0, column))];
  };
  const heightShare = (index: number) => {
    if (!rock) return 0;
    const { level, north, east } = placeOf(index);
    const own = piece ? 0 : mountain ?? mountainAt(east, north);
    let highest = level;
    for (let dn = -AROUND; dn <= AROUND; dn++)
      for (let de = -AROUND; de <= AROUND; de++) {
        if (mountainAt(east + de, north + dn) !== own) continue;
        const height = rockHeightAt(rock, east + de, north + dn);
        if (height > highest) highest = height;
      }
    return level / highest;
  };
  // The mountain a texel is part of, looked for a little to each side too, as rocks reach out over its edge.
  const growth = (index: number, type: RockType) => {
    if (!rock) return 0;
    const { north, east } = placeOf(index);
    const painted = vegetationAt(vegetation, east, north);
    if (painted === 0) return 0;
    let highest = 0;
    for (const dn of [-0.5, 0, 0.5])
      for (const de of [-0.5, 0, 0.5]) {
        const [column, row] = [Math.round((east + de) * ROCK_GRID), Math.round((north + dn) * ROCK_GRID)];
        if (column >= 0 && column < rock.columns && row >= 0 && row < rock.rows) highest = Math.max(highest, rock.mountains[row * rock.columns + column]);
      }
    return painted === 2 ? Math.max(1.2, plantGrowth(type, highest) * 3) : plantGrowth(type, highest);
  };
  // The image's corner on the map, so what grows keeps its place when rock painted elsewhere widens the image.
  const corner = { x: left * ROCK_TEXELS, y: -top * ROCK_TEXELS };
  const typeAt = (index: number) => surface[index] && !sunken(index) ? types[ids[4 * index] - 1] : null;
  const plants = drawPass(4);
  const bare = drawPass(5);
  // A plant other rocks hide but for a thin strip would look like a line, so it is left out, its shadow too.
  for (const index of slivers((at) => plants[4 * at] > 0, width, height)) {
    plants[4 * index] = 0;
    for (let down = 0; down <= 4; down++)
      for (let across = 0; across <= 2; across++) {
        const at = index + down * width + across;
        if (surface[at] && !plants[4 * at]) for (let axis = 0; axis < 3; axis++) color[4 * at + axis] = bare[4 * at + axis];
      }
  }
  for (let index = 0; index < surface.length; index++)
    if (plants[4 * index]) {
      const x = normal[3 * index] * 0.5;
      const length = Math.hypot(x, 0.7, 0.7);
      normal.set([x / length, 0.7 / length, 0.7 / length], 3 * index);
    }
  drawWaterline({ color, normal, width, height, corner }, sunken, typeAt);
  // Outlined as they show, so a plant another rock partly hides has its line there too.
  // Specks of a plant hidden but for a few texels get no line of their own.
  const leafy = surface.map((_, index) => {
    let around = 0;
    if (plants[4 * index] && typeAt(index))
      for (const row of [-width, 0, width]) for (const across of [-1, 0, 1]) if (plants[4 * (index + row + across)]) around++;
    return Number(around >= 4);
  });
  outlineLeaves(color, width, height, (index) => leafy[index] === 1, (index) => typeAt(index)?.plantRamp[0] ?? null);
  growScrub({ color, normal, width, height, corner }, typeAt, heightShare, growth);
  const painted = ground && drawPass(3);
  // The ground's image shows the sea and ponds in one flat colour each; only dry ground grows up a rock.
  const waters = [POND_COLOR, SEA_COLOR].map((water) => [...srgbBytes(water)].slice(0, 3));
  const dry = (index: number) =>
    !waters.some((water) => water.every((value, axis) => Math.abs(painted![4 * index + axis] - value) <= 2));
  if (painted) growGround(color, painted, width, height, corner, (index) => types[ids[4 * index] - 1].groundGrowth,
    (index) => surface[index] === 1 && ids[4 * index + 2] > 150 && dry(index),
    (index) => !surface[index]);
  // The silhouette: every empty pixel beside the rock, but for its foot, takes the outline colour of the type beside it.
  const inked = surface.slice();
  const stands = surface.map((shown, index) => Number(shown && !sunken(index)));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (stands[index]) continue;
      const beside = x > 0 && stands[index - 1] ? index - 1 : x < width - 1 && stands[index + 1] ? index + 1
        : y > 0 && stands[index - width] ? index - width : y < height - 1 && stands[index + width] ? index + width : -1;
      // No line where the rock meets the ground, so it stands on it instead of lying over it; in the sea only its front
      // runs on down into the water.
      // On land the ground grows up its front, and beside it lies in a thin shade.
      if (beside < 0) continue;
      if (ids[4 * beside + 2] > 150 && painted && !sunken(index) && dry(beside)) {
        if (y > 0 && stands[index - width]) continue;
        inked[index] = 1;
        for (let axis = 0; axis < 3; axis++) color[4 * index + axis] = CONTACT * painted[4 * beside + axis];
        color[4 * index + 3] = 255;
        continue;
      }
      if (ids[4 * beside + 2] === 255 && (!sunken(index) || stands[index - width])) continue;
      // No harsh line along the bottom seam under water of a rock standing in the sea.
      if (sunken(index) && y > 0 && stands[index - width]) continue;
      inked[index] = 1;
      surface[index] = 0;
      color.set([...outlines[ids[4 * beside] - 1], 255], 4 * index);
    }
  // A rock placed on its own also has a line where a part of it stands before another.
  if (piece)
    for (let y = 1; y < height - 1; y++)
      for (let x = 1; x < width - 1; x++) {
        const index = y * width + x;
        if (!stands[index]) continue;
        const closer = [index - 1, index + 1, index - width, index + width].find((beside) => stands[beside] && depth[index] - depth[beside] > 0.75);
        if (closer !== undefined) color.set([...outlines[ids[4 * closer] - 1], 255], 4 * index);
      }
  return {
    view, color, surface, inked, depth,
    normal: normalImage(normal, inked, width, height),
    distances: pixelDistances(width, height, surface, inked, depth),
    bounds,
  };
}

/** What the vegetation brush set at a map point: 0 cleared, 1 natural, 2 lush. */
function vegetationAt(vegetation: RockVegetation | null, east: number, north: number) {
  if (!vegetation) return 1;
  const [column, row] = [Math.floor(east * CELLS_PER_TILE), Math.floor((vegetation.height - north) * CELLS_PER_TILE)];
  const wide = vegetation.width * CELLS_PER_TILE;
  if (column < 0 || column >= wide || row < 0 || row >= vegetation.height * CELLS_PER_TILE) return 1;
  return vegetation.values[row * wide + column] ?? 1;
}

/** What of a `solid` shape a disc of `radius` texels reaches without leaving it: the shape with its corners rounded. */
function roundCorners(solid: Uint8ClampedArray, width: number, height: number, radius: number): Uint8Array {
  const disc: number[] = [];
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++) if (Math.hypot(dx, dy) <= radius + 0.3) disc.push(dy * width + dx);
  const rounded = new Uint8Array(solid.length);
  for (let y = radius; y < height - radius; y++)
    for (let x = radius; x < width - radius; x++) {
      const index = y * width + x;
      if (solid[index] && disc.every((offset) => solid[index + offset])) for (const offset of disc) rounded[index + offset] = 1;
    }
  return rounded;
}

/**
 * Lets the ground reach up a rock's `foot` where it ends on `open` ground, in uneven tufts up to `growth` texels high in the
 * ground's own colours (`painted`), darker towards the rock, and darkens the rock just above them, so it stands in the ground and not on it.
 */
function growGround(color: Uint8ClampedArray, painted: Uint8ClampedArray, width: number, height: number,
  corner: { x: number; y: number }, growth: (index: number) => number, foot: (index: number) => boolean, open: (index: number) => boolean) {
  for (let x = 0; x < width; x++)
    for (let y = height - 2; y >= 0; y--) {
      const bottom = y * width + x;
      if (!foot(bottom) || !open(bottom + width)) continue;
      // Low swells a few texels wide, with single blades standing out of them.
      const swell = fractalNoise((x + corner.x) / 5, (y + corner.y) / 5, 401, 1) * 0.5 + 0.5;
      const blade = lattice(x + corner.x, (y + corner.y) >> 2, 409) > 0.4 ? 1 : 0;
      const most = growth(bottom);
      const grown = Math.min(most, 1 + Math.floor(swell * (most - 1)) + blade);
      for (let up = 0; up < grown + FOOT_SHADE && y - up >= 0; up++) {
        const index = bottom - up * width;
        if (!foot(index)) break;
        for (let axis = 0; axis < 3; axis++)
          color[4 * index + axis] = up < grown ? painted[4 * index + axis] * (1 - ((1 - CONTACT) * up) / grown)
            : color[4 * index + axis] * (FOOT_LIGHT + ((1 - FOOT_LIGHT) * (up - grown)) / FOOT_SHADE);
      }
    }
}

/** Bakes a whole rock once for the editor; see `RockBaker.bake`. */
export async function bakeRock(rockGeometry: THREE.BufferGeometry, rock: RockSurface, light: GameLight, ground: RockGround | null) {
  const baker = new RockBaker();
  try {
    return await baker.bake({ geometry: rockGeometry }, { rock, ground, vegetation: null, pieces: [] }, light);
  } finally {
    baker.dispose();
  }
}

/**
 * Writes the map's rock for the game into `<folder>/`, as the building bake writes a building. Each mountain is drawn on
 * its own, and a large one cut into pieces (`cutRock`), and each rock placed on its own is a piece too; a piece has `rock_<number>.png`, the rock types' art through the
 * game camera without light, its broad tops showing the ground painted under them as the game paints it;
 * `rock_<number>_normal.png`, each pixel's normal; and `rock_<number>.glb`, the shown surfaces in the map's space from
 * its south-west corner, mapped onto those images. `rock_height.png` is the whole rock's top over each texel in levels
 * from level 0, and `rock.vrock` the bake's description, which lists the pieces. The last bake's files that this one
 * does not write are deleted. Does nothing for a map without rock.
 */
export async function exportRock(map: GameMap, folder: string) {
  if (!map.relief?.rockHeights && !map.relief?.rockPieces?.length) return;
  // Painting the ground loads the terrain palette, which holds the rock types.
  const painted = await paintGround(map);
  const ground = { texture: painted.texture, width: map.width, height: map.height };
  const rock = rockSurface(map);
  const placed = buildRockPieces(map.relief.rockPieces, useTerrainStore.getState().palette!.rockTypes ?? []);
  const vegetation = map.relief.rockVegetation ? { values: map.relief.rockVegetation, width: map.width, height: map.height } : null;
  const scene: RockScene = { rock, ground, vegetation, pieces: placed };
  const baker = new RockBaker();
  try {
    const pieces: string[] = [];
    const bounds: RockBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    const mountains = rock ? mountainsOf(rock).points.length - 1 : 0;
    for (let i = 0; i < mountains + placed.length; i++) {
      const piece = placed[i - mountains];
      const geometry = piece?.geometry ?? buildRockGeometry(rock!, i + 1);
      const { view, color, surface, inked, depth, normal, bounds: own } = await baker.draw(piece ? { geometry, piece } : { geometry, mountain: i + 1 }, scene);
      const positions = shownPositions(geometry, outlineFaces(view, surface, inked, depth));
      if (!piece) geometry.dispose();
      for (const side of ['minX', 'minZ'] as const) bounds[side] = Math.min(bounds[side], own[side]);
      for (const side of ['maxX', 'maxZ'] as const) bounds[side] = Math.max(bounds[side], own[side]);
      for (const cut of cutRock(positions, view)) {
        const art = cropImage(color, view, cut.view);
        // A speck of rock may be left out of the art whole.
        if (!art.some((value, at) => at % 4 === 3 && value > 0)) continue;
        const name = `rock_${pieces.length + 1}`;
        pieces.push(name);
        await Promise.all([
          png(art, cut.view.width, cut.view.height).then((image) => fileSystem.saveProjectFile(`${folder}/${name}.png`, image)),
          png(cropImage(normal, view, cut.view), cut.view.width, cut.view.height)
            .then((image) => fileSystem.saveProjectFile(`${folder}/${name}_normal.png`, image)),
          glb(cut).then((mesh) => fileSystem.saveProjectFile(`${folder}/${name}.glb`, mesh)),
        ]);
      }
    }
    const heights = rockHeights(scene, withinMap(bounds, map));
    await fileSystem.saveProjectFile(`${folder}/rock_height.png`, await png(heights.data, heights.width, heights.height));
    const last = await lastPieces(folder);
    const manifest = { mapId: map.id, pixelsPerTile: ROCK_TEXELS, heights: heights.corner, pieces };
    await fileSystem.saveProjectFile(`${folder}/rock.vrock`,
      new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }));
    for (const name of last)
      if (!pieces.includes(name))
        for (const file of [`${name}.png`, `${name}_normal.png`, `${name}.glb`]) await fileSystem.deleteProjectFile(`${folder}/${file}`);
  } finally {
    baker.dispose();
    for (const { geometry } of placed) geometry.dispose();
    painted.dispose();
  }
}

/** The names of the pieces a folder's bake is made of; none before the first bake. */
async function lastPieces(folder: string): Promise<string[]> {
  let text: string;
  try {
    text = await (await fileSystem.loadAsset(`${folder}/rock.vrock`)).text();
  } catch {
    return [];
  }
  return (JSON.parse(text) as { pieces?: string[] }).pieces ?? [];
}

/** A piece's triangles as a glTF file, mapped onto its image. */
async function glb({ positions, view }: RockCut) {
  const separate = mappedGeometry(positions, view);
  // Neighbouring triangles share their corners, which makes the file several times smaller.
  const shown = mergeVertices(separate);
  separate.dispose();
  const file = await new GLTFExporter().parseAsync(new THREE.Mesh(shown), { binary: true }) as ArrayBuffer;
  shown.dispose();
  return new Blob([file]);
}

/** The map's whole ground painted with the project's terrain palette, as the game view paints it. */
async function paintGround(map: GameMap) {
  const terrain = useTerrainStore.getState();
  await terrain.load();
  const palette = useTerrainStore.getState().palette;
  if (!palette) throw new Error(`The project's terrain palette could not be loaded: ${useTerrainStore.getState().loadError}`);
  const ground = new MapGroundTexture(map.width, map.height);
  ground.update(map, await loadGroundPalette(palette), useEditorStore.getState().project?.tileSize ?? DEFAULT_TILE_SIZE);
  return ground;
}

async function png(data: Uint8ClampedArray, width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

/**
 * 1 for each texel of the view that shows the mountain itself, as it is before rocks are stood on it. With `mountain`,
 * as if that were the only one.
 */
function mountainTexels(surface: RockSurface, { left, top, width, height }: BakeView, mountain?: number) {
  const { faces, rock, standing, columns, rows } = surface;
  const at = mountain === undefined ? null : mountainsOf(surface).at;
  const shown = new Uint8Array(width * height);
  for (let column = 0; column < width; column++) {
    const x = Math.round((left + (column + 0.5) / ROCK_TEXELS) * ROCK_GRID);
    if (x < 0 || x >= columns) continue;
    // Going north, each point shows what rises above the ones before it.
    let hidden = -Infinity;
    for (let y = 0; y < rows; y++) {
      const index = y * columns + x;
      if (at && at[index] && at[index] !== mountain) continue;
      const up = faces[index] + y / ROCK_GRID;
      if (up <= hidden) continue;
      if (rock[index] && standing[index] !== 2)
        for (let row = Math.max(0, Math.ceil((top - up) * ROCK_TEXELS - 0.5)); row < Math.min(height, (top - hidden) * ROCK_TEXELS - 0.5); row++)
          shown[row * width + column] = 1;
      hidden = up;
    }
  }
  return shown;
}

/** The bounds of what can shade rock within `bounds`: rock as high as the map's highest throws its shadow that far. */
function shadingBounds({ rock, ground, pieces }: RockScene, bounds: RockBounds, light: GameLight): RockBounds {
  let highest = 0;
  for (const height of rock?.heights ?? []) highest = Math.max(highest, height);
  for (const { piece } of pieces) highest = Math.max(highest, piece.baseY + piece.height);
  const reach = highest * shadowReach(light) + 1;
  const wide = { minX: bounds.minX - reach, maxX: bounds.maxX + reach, minZ: bounds.minZ - reach, maxZ: bounds.maxZ + reach };
  const map = rock ? { width: (rock.columns - 1) / ROCK_GRID, height: (rock.rows - 1) / ROCK_GRID } : ground;
  return map ? withinMap(wide, map) : wide;
}

/** The part of the bounds that lies on the map. */
function withinMap({ minX, maxX, minZ, maxZ }: RockBounds, { width, height }: { width: number; height: number }): RockBounds {
  return { minX: Math.max(0, minX), maxX: Math.min(width, maxX), minZ: Math.max(-height, minZ), maxZ: Math.min(0, maxZ) };
}

/** The rock's height image (see `heightImage`): its top over each texel, standing from nothing below. */
function rockHeights({ rock, pieces }: RockScene, bounds: RockBounds) {
  const corner = { x: Math.floor(bounds.minX), z: Math.floor(bounds.minZ) };
  const width = (Math.ceil(bounds.maxX) - corner.x) * ROCK_TEXELS;
  const height = (Math.ceil(bounds.maxZ) - corner.z) * ROCK_TEXELS;
  const top = new Float32Array(width * height);
  if (rock) for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const x = corner.x + (column + 0.5) / ROCK_TEXELS;
      const raised = rockHeightAt(rock, x, -(corner.z + (row + 0.5) / ROCK_TEXELS));
      if (raised > 0) top[row * width + column] = raised;
    }
  rasterizePiecesIntoHeights(top, corner, width, height, ROCK_TEXELS, pieces.map(({ geometry }) => geometry));
  return { data: heightImage(top, new Float32Array(width * height), width, height), width, height,
    pixelsPerTile: ROCK_TEXELS, corner };
}

/** The rock's triangles and the silhouette's faces. */
function shownPositions(rockGeometry: THREE.BufferGeometry, outline: Float32Array) {
  const rock = (rockGeometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const positions = new Float32Array(rock.length + outline.length);
  positions.set(rock);
  positions.set(outline, rock.length);
  return positions;
}

/** Triangles with each vertex mapped to its pixel on the bake. */
function mappedGeometry(positions: Float32Array, view: BakeView) {
  const uv = new Float32Array((positions.length / 3) * 2);
  for (let i = 0; i < positions.length / 3; i++)
    uv.set(screenUv(view, positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]), 2 * i);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}
