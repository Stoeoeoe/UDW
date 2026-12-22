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
import { MapGroundTexture, srgbBytes } from '../../../lib/mapGroundTexture';
import { buildRockGeometry, loadRockDetails, ROCK_TEXELS, rockMaterials, type RockGround } from '../../../lib/rockArt';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { fractalNoise, lattice, ROCK_GRID, rockHeightAt, rockSurface, type RockSurface } from '../../../lib/rockMesh';
import { growScrub, outlineLeaves, slivers } from '../../../lib/rockScrub';
import { mountainsOf, shadowReach } from '../../../lib/rockMountains';
import { cropImage, cutRock, type RockPiece } from '../../../lib/rockPieces';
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

/**
 * Draws rock for its bakes. It keeps its graphics context and the last rock's materials, as preparing those takes
 * longer than drawing a mountain; `dispose` frees them.
 */
export class RockBaker {
  private renderer: THREE.WebGLRenderer | null = null;
  private prepared: { rock: RockSurface; ground: RockGround | null; materials: THREE.ShaderMaterial[] } | null = null;

  /**
   * The rock for the game view: drawn as `drawRock` draws it, then lit as the game lights it (see `gameLit`), its own
   * shadows included. The shadow it casts on the ground is left out: the lighting knows only flat ground at level 0.
   * With `mountain`, `rockGeometry` is that one of the rock's mountains, shaded by the others too.
   */
  async bake(rockGeometry: THREE.BufferGeometry, rock: RockSurface, light: GameLight, ground: RockGround | null,
    mountain?: number): Promise<BakedRock> {
    const { view, color, surface, inked, depth, normal, distances, bounds } = await this.draw(rockGeometry, rock, ground, mountain);
    const lit = gameLit(color, normal, distances, view, rockHeights(rock, shadingBounds(rock, bounds, light)), light, SHADOW_LIFT, false);
    for (let index = 0; index < surface.length; index++) if (!inked[index]) lit[4 * index + 3] = 0;
    const texture = new THREE.DataTexture(lit, view.width, view.height, THREE.RGBAFormat);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return { geometry: mappedGeometry(shownPositions(rockGeometry, outlineFaces(view, surface, inked, depth)), view), texture };
  }

  async draw(rockGeometry: THREE.BufferGeometry, rock: RockSurface, ground: RockGround | null, mountain?: number) {
    const details = await loadRockDetails(rock.types);
    this.renderer ??= new THREE.WebGLRenderer({ alpha: true });
    const last = this.prepared;
    if (last?.rock !== rock || last.ground !== ground) this.prepared = { rock, ground, materials: rockMaterials(rock, details, null, ground) };
    const drawn = drawRock(this.renderer, this.prepared!.materials, rockGeometry, rock, ground, mountain);
    // Only once the new materials are drawn with, so the graphics card keeps the shader they share.
    if (last && last !== this.prepared) for (const material of last.materials) material.dispose();
    return drawn;
  }

  dispose() {
    for (const material of this.prepared?.materials ?? []) material.dispose();
    this.prepared = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}

/**
 * The rock through the game camera at `ROCK_TEXELS` per tile, as the building bake draws a building: its rock types'
 * art at full sun with a silhouette in the outline colour of the type beside it, each pixel's normal and distance from
 * the camera, and the bounds of what the rock stands over. `ground` as for `rockMaterials`, `mountain` as for
 * `RockBaker.bake`.
 */
function drawRock(renderer: THREE.WebGLRenderer, materials: THREE.ShaderMaterial[], rockGeometry: THREE.BufferGeometry, rock: RockSurface,
  ground: RockGround | null, mountain?: number) {
  const positions = rockGeometry.getAttribute('position') as THREE.BufferAttribute;
  // The view: across, and up the screen as height less southing, with a tile round the rock.
  const bounds = { minX: Infinity, maxX: -Infinity, minUp: Infinity, maxUp: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < positions.count; i++) {
    const [x, y, z] = [positions.getX(i), positions.getY(i), positions.getZ(i)];
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minUp = Math.min(bounds.minUp, y - z); bounds.maxUp = Math.max(bounds.maxUp, y - z);
    bounds.minZ = Math.min(bounds.minZ, z); bounds.maxZ = Math.max(bounds.maxZ, z);
  }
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
  for (const material of materials) scene.add(new THREE.Mesh(rockGeometry, material));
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
  const outlines = rock.types.map(({ outline }) => [1, 3, 5].map((at) => parseInt(outline.slice(at, at + 2), 16)));
  const { depth } = drawGeometry(renderer, scene, camera, width, height);

  const surface = new Uint8ClampedArray(width * height);
  for (let index = 0; index < surface.length; index++) surface[index] = color[4 * index + 3] === 255 ? 1 : 0;
  // Rock under the sea is no part of the silhouette: what stands out of the water ends at it as at open ground.
  const sunken = (index: number) => surface[index] === 1 && Math.abs(ids[4 * index + 2] - 127) < 10;
  // Texels past a standing rock's edge are left out from the silhouette inwards, where the mountain is not behind them.
  const behind = mountainTexels(rock, view, mountain);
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
  // How high a texel lies, as a share of the highest point its mountain has within `AROUND` tiles of it.
  const placeOf = (index: number) => {
    const up = top - (Math.floor(index / width) + 0.5) / ROCK_TEXELS;
    const sum = CAMERA_DISTANCE - depth[index];
    return { level: (sum + up) / 2, north: (up - sum) / 2, east: left + (index % width + 0.5) / ROCK_TEXELS };
  };
  const { nearest } = mountainsOf(rock);
  const mountainAt = (east: number, north: number) => {
    const [column, row] = [Math.round(east * ROCK_GRID), Math.round(north * ROCK_GRID)];
    return nearest[Math.min(rock.rows - 1, Math.max(0, row)) * rock.columns + Math.min(rock.columns - 1, Math.max(0, column))];
  };
  const heightShare = (index: number) => {
    const { level, north, east } = placeOf(index);
    const own = mountain ?? mountainAt(east, north);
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
    const { north, east } = placeOf(index);
    let highest = 0;
    for (const dn of [-0.5, 0, 0.5])
      for (const de of [-0.5, 0, 0.5]) {
        const [column, row] = [Math.round((east + de) * ROCK_GRID), Math.round((north + dn) * ROCK_GRID)];
        if (column >= 0 && column < rock.columns && row >= 0 && row < rock.rows) highest = Math.max(highest, rock.mountains[row * rock.columns + column]);
      }
    return plantGrowth(type, highest);
  };
  // The image's corner on the map, so what grows keeps its place when rock painted elsewhere widens the image.
  const corner = { x: left * ROCK_TEXELS, y: -top * ROCK_TEXELS };
  const typeAt = (index: number) => surface[index] && !sunken(index) ? rock.types[ids[4 * index] - 1] : null;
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
  if (painted) growGround(color, painted, width, height, corner, (index) => rock.types[ids[4 * index] - 1].groundGrowth,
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
      inked[index] = 1;
      surface[index] = 0;
      color.set([...outlines[ids[4 * beside] - 1], 255], 4 * index);
    }
  return {
    view, color, surface, inked, depth,
    normal: normalImage(normal, inked, width, height),
    distances: pixelDistances(width, height, surface, inked, depth),
    bounds,
  };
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
    return await baker.bake(rockGeometry, rock, light, ground);
  } finally {
    baker.dispose();
  }
}

/**
 * Writes the map's rock for the game into `<folder>/`, as the building bake writes a building. Each mountain is drawn on
 * its own, and a large one cut into pieces (`cutRock`); a piece has `rock_<number>.png`, the rock types' art through the
 * game camera without light, its broad tops showing the ground painted under them as the game paints it;
 * `rock_<number>_normal.png`, each pixel's normal; and `rock_<number>.glb`, the shown surfaces in the map's space from
 * its south-west corner, mapped onto those images. `rock_height.png` is the whole rock's top over each texel in levels
 * from level 0, and `rock.vrock` the bake's description, which lists the pieces. The last bake's files that this one
 * does not write are deleted. Does nothing for a map without rock.
 */
export async function exportRock(map: GameMap, folder: string) {
  if (!map.relief?.rockHeights) return;
  // Painting the ground loads the terrain palette, which holds the rock types.
  const painted = await paintGround(map);
  const ground = { texture: painted.texture, width: map.width, height: map.height };
  const rock = rockSurface(map)!;
  const baker = new RockBaker();
  try {
    const pieces: string[] = [];
    const bounds: RockBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let mountain = 1; mountain < mountainsOf(rock).points.length; mountain++) {
      const geometry = buildRockGeometry(rock, mountain);
      const { view, color, surface, inked, depth, normal, bounds: own } = await baker.draw(geometry, rock, ground, mountain);
      const positions = shownPositions(geometry, outlineFaces(view, surface, inked, depth));
      geometry.dispose();
      for (const side of ['minX', 'minZ'] as const) bounds[side] = Math.min(bounds[side], own[side]);
      for (const side of ['maxX', 'maxZ'] as const) bounds[side] = Math.max(bounds[side], own[side]);
      for (const piece of cutRock(positions, view)) {
        const art = cropImage(color, view, piece.view);
        // A speck of rock may be left out of the art whole.
        if (!art.some((value, at) => at % 4 === 3 && value > 0)) continue;
        const name = `rock_${pieces.length + 1}`;
        pieces.push(name);
        await Promise.all([
          png(art, piece.view.width, piece.view.height).then((image) => fileSystem.saveProjectFile(`${folder}/${name}.png`, image)),
          png(cropImage(normal, view, piece.view), piece.view.width, piece.view.height)
            .then((image) => fileSystem.saveProjectFile(`${folder}/${name}_normal.png`, image)),
          glb(piece).then((mesh) => fileSystem.saveProjectFile(`${folder}/${name}.glb`, mesh)),
        ]);
      }
    }
    const heights = rockHeights(rock, bounds);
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
async function glb({ positions, view }: RockPiece) {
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
function shadingBounds(rock: RockSurface, bounds: RockBounds, light: GameLight): RockBounds {
  let highest = 0;
  for (const height of rock.heights) highest = Math.max(highest, height);
  const reach = highest * shadowReach(light) + 1;
  return {
    minX: Math.max(0, bounds.minX - reach), maxX: Math.min((rock.columns - 1) / ROCK_GRID, bounds.maxX + reach),
    minZ: Math.max(-(rock.rows - 1) / ROCK_GRID, bounds.minZ - reach), maxZ: Math.min(0, bounds.maxZ + reach),
  };
}

/** The rock's height image (see `heightImage`): its top over each texel, standing from nothing below. */
function rockHeights(rock: RockSurface, bounds: RockBounds) {
  const corner = { x: Math.floor(bounds.minX), z: Math.floor(bounds.minZ) };
  const width = (Math.ceil(bounds.maxX) - corner.x) * ROCK_TEXELS;
  const height = (Math.ceil(bounds.maxZ) - corner.z) * ROCK_TEXELS;
  const top = new Float32Array(width * height);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const x = corner.x + (column + 0.5) / ROCK_TEXELS;
      const raised = rockHeightAt(rock, x, -(corner.z + (row + 0.5) / ROCK_TEXELS));
      if (raised > 0) top[row * width + column] = raised;
    }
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
