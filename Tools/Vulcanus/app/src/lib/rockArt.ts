import * as THREE from 'three';
import type { GameLight } from './gameLight';
import { fileSystem } from './fileSystem';
import { digest } from './paintCache';
import { ROCK_GRID, SEA_TOP, THIN, type RockSurface } from './rockMesh';
import { mountainBox, mountainsOf } from './rockMountains';
import type { RockType } from './rockTypes';
import { ROCK_TEXELS, ROCK_VALUES, type StandingRocks } from './standingRocks';

export { ROCK_TEXELS };
/** How far the rock is lifted over the ground it meets, in tiles, so the two do not flicker against each other. */
const LIFT = 2e-3;

/**
 * The rock as triangles (x east, y up, z south), two per grid square wherever a corner is rock. Each vertex carries
 * what the art needs: `top`, 1 on a broad gentle top over land, which shows
 * the ground painted under it instead of rock. `rockTypeGeometry` adds a type's `share`: its share, the shares of the
 * types before it, and how far its layers are shifted. `above` is
 * how far it stands over the ground, `stands`
 * 1 where a standing rock raises it. With `mountain`, only that one of the surface's mountains (`mountainsOf`).
 */
export function buildRockGeometry(rock: RockSurface, mountain?: number) {
  const { columns, rows, heights, faces, standing, broadTop, weights, wander } = rock;
  const count = rock.types.length;
  const step = 1 / ROCK_GRID;
  // Each point's facing from its neighbours' heights (x east, y up, z south), so faces shade smoothly across the grid's
  // triangles instead of triangle by triangle.
  const at = (column: number, row: number) =>
    faces[Math.min(Math.max(row, 0), rows - 1) * columns + Math.min(Math.max(column, 0), columns - 1)];
  const mountains = mountain === undefined ? null : mountainsOf(rock);
  const isRock = (index: number) => (mountains ? mountains.at[index] === mountain : rock.rock[index] === 1);
  // The squares to look at: the mountain's points and one more to the west and south.
  const box = mountains ? mountainBox(mountains, mountain!) : { west: 0, south: 0, east: columns - 1, north: rows - 1 };
  const [west, south] = [Math.max(0, box.west - 1), Math.max(0, box.south - 1)];
  const [east, north] = [Math.min(columns - 2, box.east), Math.min(rows - 2, box.north)];
  let squares = 0;
  for (let row = south; row <= north; row++)
    for (let column = west; column <= east; column++) {
      const index = row * columns + column;
      if (isRock(index) || isRock(index + 1) || isRock(index + columns) || isRock(index + columns + 1)) squares++;
    }
  // Filled in place: this runs on every step of a brush stroke.
  const vertices = squares * 6;
  const [positions, normals] = [new Float32Array(vertices * 3), new Float32Array(vertices * 3)];
  const [above, stands, tops] = [new Float32Array(vertices), new Float32Array(vertices), new Float32Array(vertices)];
  const typed = rock.types.map(() => new Float32Array(vertices * 3));
  // South-west, south-east, north-east, then south-west, north-east, north-west: wound to face up.
  const [cornersEast, cornersNorth] = [[0, 1, 1, 0, 1, 0], [0, 0, 1, 0, 1, 1]];
  let vertex = 0;
  for (let row = south; row <= north; row++)
    for (let column = west; column <= east; column++) {
      const square = row * columns + column;
      const [a, b, c, d] = [square, square + 1, square + columns + 1, square + columns];
      if (!isRock(a) && !isRock(b) && !isRock(c) && !isRock(d)) continue;
      const raised = (index: number) => standing[index] && !broadTop[index];
      const top = Number(broadTop[a] + broadTop[b] + broadTop[c] + broadTop[d] >= 3 && !raised(a) && !raised(b) && !raised(c) && !raised(d));
      for (let corner = 0; corner < 6; corner++, vertex++) {
        const [x, north] = [column + cornersEast[corner], row + cornersNorth[corner]];
        const index = north * columns + x;
        positions[3 * vertex] = x * step;
        positions[3 * vertex + 1] = heights[index] + LIFT;
        positions[3 * vertex + 2] = -north * step;
        const eastward = (at(x + 4, north) - at(x - 4, north)) / (8 * step);
        const northward = (at(x, north + 4) - at(x, north - 4)) / (8 * step);
        const length = Math.hypot(eastward, 1, northward);
        normals[3 * vertex] = -eastward / length;
        normals[3 * vertex + 1] = 1 / length;
        normals[3 * vertex + 2] = northward / length;
        above[vertex] = rock.above[index];
        stands[vertex] = standing[index];
        tops[vertex] = top;
        let before = 0;
        for (let t = 0; t < count; t++) {
          const weight = weights[index * count + t];
          typed[t][3 * vertex] = weight;
          typed[t][3 * vertex + 1] = before;
          typed[t][3 * vertex + 2] = wander[index * count + t];
          before += weight;
        }
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('above', new THREE.BufferAttribute(above, 1));
  geometry.setAttribute('stands', new THREE.BufferAttribute(stands, 1));
  geometry.setAttribute('top', new THREE.BufferAttribute(tops, 1));
  const byType = typed.map((values) => {
    const own = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) own.setAttribute(name, attribute);
    return own.setAttribute('share', new THREE.BufferAttribute(values, 3));
  });
  typeGeometries.set(geometry, byType);
  geometry.addEventListener('dispose', () => byType.forEach((own) => own.dispose()));
  return geometry;
}

const typeGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry[]>();

/** The geometry to draw a rock type's material on: `geometry` of `buildRockGeometry` with the share of the type at `index`. */
export const rockTypeGeometry = (geometry: THREE.BufferGeometry, index: number) => typeGeometries.get(geometry)![index];

/** Each detail sprite, loaded once, as a repeating texture whose rows count up from its bottom. */
const details = new Map<string, Promise<THREE.Texture>>();

/** Each of the rock types' detail sprites, in order. */
export function loadRockDetails(types: readonly RockType[]): Promise<THREE.Texture[]> {
  return Promise.all(types.map(loadRockDetail));
}

/** A text that differs whenever a loaded detail sprite's file did. */
export const rockDetailContent = (detail: THREE.Texture) => detail.userData.content as string;

/** The rock type's detail sprite (see `RockType.detail`). */
function loadRockDetail(type: RockType): Promise<THREE.Texture> {
  let loaded = details.get(type.detail);
  if (!loaded) {
    loaded = fileSystem.loadAsset(type.detail)
      .then(async (blob) => {
        const bitmap = await createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const content = await digest([new Uint8Array(await blob.arrayBuffer())]);
        if (bitmap.width !== bitmap.height) throw new Error(`Rock detail '${type.detail}' needs to be square.`);
        const texture = new THREE.Texture(bitmap);
        texture.userData.content = content;
        texture.flipY = false;
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        return texture;
      });
    details.set(type.detail, loaded);
    loaded.catch(() => details.delete(type.detail));
  }
  return loaded;
}

/** The map's painted ground (`MapGroundTexture`) and the map's size in tiles, for the rock's broad tops. */
export interface RockGround {
  texture: THREE.Texture;
  width: number;
  height: number;
}

/** What the vegetation brush set for the rock. */
export interface RockVegetation {
  /** Per-cell override at 4×4 cells per tile, row-major from north-west: 0 cleared, 1 natural, 2 lush. */
  values: readonly number[];
  width: number;
  height: number;
}

/**
 * The rock's art as one material per rock type, in the surface's order, each drawn on the whole rock geometry; each
 * texel shows one type's art, chosen by smooth clumps from the types' shares, so where types meet their texels mix
 * in small clusters. Each type's colours are worked in linear light as three.js keeps them. Its faces are drawn as
 * rocks standing before each other, each light on its cap and darkening to its foot, with the dark gathered in the gaps
 * between them, nudged by the type's detail tile (`details`, in the same order). All of it lies on the screen as the
 * game camera sees it; how the rocks turn sideways is in the facing of pass 2, which the light shades. Broad tops
 * show `ground`, the ground painted under them; without it, until the ground is painted, they are rock too. With
 * `light`, faces turned away from the game's shading light take its away tint; without, the colours are the art at
 * full sun, as the bake draws them. Set a material's `pass` uniform to 1 to draw its type's place in the order plus
 * one, over 255, in red instead, with green where the texel is left out when it lies on the rock's silhouette, half of it where no rock of its own covers it, and blue
 * where the rock meets the ground, three quarters of it a little higher up, half of it where it lies under the sea, to 2 to draw each texel's facing, its rock's turn included, as 0.5 + facing / 2, to 3 to
 * draw the painted ground as if it ran on behind the rock, for the rock's foot, to 4 to draw where plants are, in red, or
 * to 5 to draw the colours without them.
 */
export function rockMaterials(rock: RockSurface, details: readonly THREE.Texture[], light: GameLight | null,
  ground: RockGround | null, vegetation: RockVegetation | null = null) {
  const vegTex = vegetation ? makeVegetationTexture(vegetation) : null;
  const vegSize = vegetation ? { width: vegetation.width, height: vegetation.height } : null;
  return rock.types.map((type, t) => rockMaterial(type, rock.rocks[t], t, t === rock.types.length - 1, details[t], light, ground, vegTex, vegSize));
}

/** Frees `rockMaterials`' materials with the plants' texture they share. */
export function disposeRockMaterials(materials: readonly THREE.ShaderMaterial[]) {
  for (const material of materials) {
    (material.uniforms.vegetationMap.value as THREE.Texture | null)?.dispose();
    material.dispose();
  }
}

function makeVegetationTexture(veg: RockVegetation): THREE.DataTexture {
  const cellsWide = veg.width * 4;
  const cellsHigh = veg.height * 4;
  const rgba = new Uint8Array(cellsWide * cellsHigh * 4);
  for (let cy = 0; cy < cellsHigh; cy++) {
    // Texture row 0 is south so UV (x / width, north / height) aligns directly.
    const srcRow = (cellsHigh - 1 - cy) * cellsWide;
    const dstRow = cy * cellsWide;
    for (let cx = 0; cx < cellsWide; cx++) {
      const v = veg.values[srcRow + cx] ?? 1;
      const byte = v === 0 ? 0 : v === 2 ? 255 : 128;
      const at = (dstRow + cx) * 4;
      rgba[at] = byte;
      rgba[at + 1] = byte;
      rgba[at + 2] = byte;
      rgba[at + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(rgba, cellsWide, cellsHigh, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * What `rockMaterial` draws with. All rock types share it, whatever differs between them being uniforms, as it takes the
 * graphics card seconds to compile (see `compileRockShaders`).
 */
export const ROCK_SHADER = {
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float top;
      attribute vec3 share;
      varying vec3 vPosition;
      varying float vTop;
      varying float vShare;
      varying float vBefore;
      varying vec3 vNormal;
      attribute float above;
      varying float vAbove;
      attribute float stands;
      varying float vStands;
      void main() {
        vAbove = above;
        vStands = stands;
        vPosition = position;
        vNormal = normal;
        vTop = top;
        vShare = share.x;
        vBefore = share.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float pass;
      // The type's place in the order plus one, over 255, and whether it is the first and the last.
      uniform float typeId;
      uniform bool first;
      uniform bool last;
      uniform vec3 ramp[5];
      uniform float plants;
      uniform float plantSize;
      uniform float plantTrail;
      uniform float plantGathering;
      uniform float droppings;
      uniform float droppingSize;
      uniform float droppingOpacity;
      uniform float stains;
      uniform vec3 stainColor;
      uniform float lichen;
      uniform vec3 lichenColor;
      uniform vec3 droppingColor;
      uniform vec3 plantRamp[4];
      uniform sampler2D detail;
      uniform float detailSize;
      uniform float layerHeight;
      uniform vec3 away;
      uniform vec3 shadeLight;
      uniform float lit;
      uniform float groundTops;
      uniform sampler2D groundMap;
      uniform float hasVegetation;
      uniform sampler2D vegetationMap;
      uniform vec2 mapSize;
      uniform vec2 blockSize;
      varying vec3 vPosition;
      varying float vTop;
      varying float vShare;
      varying float vBefore;
      varying vec3 vNormal;
      varying float vAbove;
      varying float vStands;
      // The type's main rocks, its rubble and its filling rocks: their places, and for each kind its columns, rows, first
      // row on the screen and first row in the image, and its cells' size.
      uniform highp sampler2D places;
      uniform vec4 cells[3];
      uniform vec2 sizes[3];
      // A number from 0 to 1 for a whole-numbered point, in whole-number arithmetic so every graphics card gives the same.
      float hash(vec2 point) {
        uvec2 v = uvec2(ivec2(floor(point + 0.5))) * 1664525u + 1013904223u;
        v.x += v.y * 1664525u;
        v.y += v.x * 1664525u;
        v ^= v >> 16u;
        v.x += v.y * 1664525u;
        v.x ^= v.x >> 16u;
        return float(v.x >> 8u) / 16777216.0;
      }
      // The middle of the block at a texel p, in texels, and how deep the rock lies there; see blockAt.
      vec3 blockMiddle(vec2 p, vec2 size, float salt) {
        vec2 q = p / size;
        vec2 base = floor(q);
        float nearest = 1e9;
        vec2 middle = vec2(0.0);
        for (int dy = -2; dy <= 2; dy++)
          for (int dx = -2; dx <= 2; dx++) {
            vec2 id = base + vec2(float(dx), float(dy));
            vec2 point = id + 0.1 + 0.8 * vec2(hash(id + salt), hash(id + salt + 17.0));
            float away = dot(point - q, point - q) - 0.45 * hash(id + salt + 31.0);
            if (away < nearest) { nearest = away; middle = point; }
          }
        return vec3(middle * size, nearest + 0.4);
      }
      // Where a rock's front plane ends on the side a texel lies, as a share of its half width; past it the rock turns.
      float planeEnd(vec2 id, float across) { return 0.15 + 0.6 * hash(id + (across < 0.0 ? 37.0 : 47.0)); }
      // How far a rock's top edge stands out, from 1 along its front plane to 0 at its sides, and how deep its cap is.
      float roundness(vec2 id, float across) {
        float turn = max(0.0, abs(across) - planeEnd(id, across)) / (1.0 - planeEnd(id, across));
        return 1.0 - 0.6 * turn - 0.4 * turn * turn;
      }
      float capDepth(float halfWidth) { return min(0.4 * halfWidth, 7.0); }
      // How strongly a rock with a lip overhangs: a few of the bigger ones about twice as far as the rest.
      float overhang(vec2 id, float halfWidth) { return halfWidth > 8.5 && hash(id + 73.0) < 0.2 ? 1.9 : 1.0; }
      // How far below its cap's front edge a rock's overhanging lip ends, a little unevenly, in texels, across texels from
      // its middle; past 1e8 for the rocks without one, among them all the small ones.
      float lipEnd(vec2 id, float halfWidth, float across) {
        if (overhang(id, halfWidth) == 1.0 && (halfWidth < 7.5 || hash(id + 53.0) > 0.2)) return 1e9;
        return 4.0 + floor(3.0 * hash(id + 59.0)) + floor(2.0 * hash(id + floor(across / 3.0)));
      }
      // Under its lip a rock is cut back by up to this many texels, deep on one side and less on the other, coming out
      // again further down.
      float undercut(vec2 id, float halfWidth, float across, float under) {
        if (under < 0.0) return 0.0;
        float strength = overhang(id, halfWidth);
        float deep = (across < 0.0) == (hash(id + 61.0) < 0.5) ? 1.0 : 0.25;
        return strength * deep * min(0.3 * halfWidth, 4.0) * (1.0 - smoothstep(3.0, 16.0 * strength, under));
      }
      // How far inside the plants on a rock a texel lies, in texels, 0 or less outside them. They sit on the front edge
      // of its cap over part of its width and trail down its face in strands, longer over an overhang; across is from
      // the rock's middle, down from its cap's front edge, and lush how much likelier plants are in this part of the mountain.
      float plantsAt(vec2 id, float halfWidth, float lush, float across, float down) {
        float hangs = overhang(id, halfWidth) > 1.0 ? 1.0 : 0.0;
        if (halfWidth < 5.5 || hash(id + 91.0) >= plants * lush * (1.0 + hangs)) return 0.0;
        // Mostly small tufts, a few large drapes.
        float size = hash(id + 109.0);
        size = plantSize * (0.55 + 1.1 * size * size + 0.4 * hangs);
        float middle = (hash(id + 97.0) - 0.5) * 1.3 * halfWidth;
        float reach = halfWidth * size * (0.45 + 0.3 * hash(id + 101.0));
        float off = (across - middle) / reach;
        float swell = 1.0 - off * off;
        if (swell <= 0.0) return 0.0;
        float strand = floor((across + 40.0) / 2.0);
        // No strand hangs far below the ones beside it, nor a narrow plant far down, which would look like a line.
        float hang = min(hash(id + strand), max(hash(id + strand - 1.0), hash(id + strand + 1.0)) + 0.15);
        float trails = plantTrail * min((6.0 + 8.0 * hash(id + 103.0)) * size * size, 2.0 + 1.5 * reach) * sqrt(swell) * (0.3 + 0.9 * hang);
        float back = size * (1.5 + 2.5 * hash(id + floor((across + 40.0) / 3.0) + 107.0)) * sqrt(swell);
        return min(trails - down, down + back);
      }
      // How strongly minerals have stained a texel of a rock's face, from 0 to 1, placed as for plantsAt: one or two runs
      // from under its cap, ragged at the sides and thinning out downwards.
      float stainAt(vec2 id, float halfWidth, float across, float down) {
        if (down < 1.0 || hash(id + 151.0) >= stains) return 0.0;
        float strongest = 0.0;
        for (float i = 0.0; i < 2.0; i++) {
          vec2 key = id + 157.0 + 13.0 * i;
          if (i > 0.0 && hash(key) < 0.5) continue;
          float off = (across - (hash(key + 1.0) - 0.5) * 1.5 * halfWidth) / (1.5 + 0.45 * halfWidth * hash(key + 2.0));
          float column = hash(key + floor(across));
          float runs = (16.0 + 34.0 * hash(key + 3.0)) * (0.45 + 0.55 * column) * (1.0 - 0.6 * off * off);
          if (abs(off) < 1.0 && down < runs) strongest = max(strongest, (1.0 - 0.75 * down / runs) * (0.6 + 0.4 * column));
        }
        return strongest;
      }
      // How thickly lichen covers a texel of a rock, from 0 to 1, placed as for plantsAt: up to four flat crusts on its
      // cap and high on its face, ragged and thinning out towards their edge.
      float lichenAt(vec2 id, float halfWidth, float across, float down) {
        if (hash(id + 171.0) >= lichen) return 0.0;
        float thickest = 0.0;
        for (float i = 0.0; i < 4.0; i++) {
          vec2 key = id + 173.0 + 7.0 * i;
          if (i > 0.0 && hash(key) < 0.35) continue;
          vec2 from = vec2(across - (hash(key + 1.0) - 0.5) * 1.8 * halfWidth, down + 6.0 - 16.0 * hash(key + 2.0));
          float wide = 2.0 + 0.6 * halfWidth * hash(key + 3.0);
          float ragged = 0.5 * hash(key + floor(vec2(across, down) / 2.0)) + 0.35 * hash(key + vec2(across, down));
          thickest = max(thickest, 1.0 - length(from * vec2(1.0, 1.3)) / wide * 0.75 - ragged * 0.75);
        }
        return clamp(1.8 * thickest, 0.0, 1.0);
      }
      // Whether a bird's dropping lies at a texel of a rock, placed as for plantsAt: up to three splashes on the front of
      // its cap, most running down over the edge, 2 in the splash and 1 in the thinner run.
      float droppingAt(vec2 id, float halfWidth, float across, float down) {
        if (halfWidth < 5.0 || hash(id + 131.0) >= droppings) return 0.0;
        for (float i = 0.0; i < 3.0; i++) {
          vec2 key = id + 137.0 + 11.0 * i;
          if (i > 0.0 && hash(key) < 0.45) continue;
          vec2 from = vec2(across - floor((hash(key + 1.0) - 0.5) * 1.3 * halfWidth), down + floor(5.0 * hash(key + 2.0)));
          float wide = droppingSize * (0.8 + 1.3 * hash(key + 3.0));
          if (length(from * vec2(1.0, 1.4)) <= wide) return 2.0;
          if (from.x == 0.0 && from.y > 0.0 && from.y < droppingSize * (3.0 + 9.0 * hash(key + 4.0))) return 1.0;
          if (from.x == 1.0 && wide > 1.5 && from.y > 0.0 && from.y < droppingSize * (2.0 + 4.0 * hash(key + 5.0))) return 1.0;
        }
        return 0.0;
      }
      // The rock standing at a texel p (see StandingRocks), the nearest of those that cover it: xy is its cell, z the
      // texel's place across it from -1 to 1, w how many texels the texel lies below its top. stands is where it stands,
      // the lower the nearer, and past 1e8 where no rock covers p. onTop asks
      // for a texel of a gentle top, which only rocks standing on it cover, down to where they stand.
      // facing is the way the mountain faces where it stands.
      vec2 facing;
      // How far the rock's top rises over the ground, in tiles.
      float rises;
      // The share of its plants that grow on its mountain.
      float growth;
      // How much wider than they are rocks count as.
      float grow = 1.0;
      vec4 rockAt(vec2 p, bool onTop, out float stands, out float halfWidth) {
        vec4 found = vec4(0.0);
        stands = 1e9;
        halfWidth = 1.0;
        for (int kind = 0; kind < 3; kind++) {
          vec2 base = floor(p / sizes[kind]);
          float salt = kind == 0 ? 0.0 : kind == 1 ? 500.0 : 900.0;
          int reach = (kind == 0 ? 2 : 1) + (grow > 1.0 ? 2 : 0);
          int span = 2 * reach + 1;
          for (int step = 0; step < 6 * span; step++) {
            vec2 id = base + vec2(float(step % span - reach), float(step / span - 2));
            ivec2 cell = ivec2(id - vec2(-1.0, cells[kind].z));
            if (cell.x < 0 || cell.y < 0 || cell.x >= int(cells[kind].x) || cell.y >= int(cells[kind].y)) continue;
            cell.y += int(cells[kind].w);
            vec4 rock = texelFetch(places, ivec2(cell.x * ${ROCK_VALUES / 4}, cell.y), 0);
            rock.z *= grow;
            if (rock.z == 0.0 || rock.w >= stands) continue;
            // Its shoulders are rounded: it narrows towards its top.
            float across = (p.x - rock.x) / (rock.z * mix(0.78, 1.0, smoothstep(0.0, 0.8 * rock.z, rock.y - p.y)));
            if (abs(across) >= 1.0) continue;
            vec4 standing = texelFetch(places, ivec2(cell.x * ${ROCK_VALUES / 4} + 1, cell.y), 0);
            float lowest = across < 0.0 ? standing.x : standing.y;
            if (onTop && (p.y < lowest || lowest < -1e5)) continue;
            // The cap leans to one side.
            float below = rock.y - p.y + across * rock.z * 0.5 * (hash(id + salt + 19.0) - 0.5);
            float curve = roundness(id + salt, across);
            if (below < capDepth(rock.z) * (1.0 - curve)) continue;
            float under = below - capDepth(rock.z) * (1.0 + curve) - lipEnd(id + salt, rock.z / grow, across * rock.z);
            if (abs(across) * rock.z > rock.z - undercut(id + salt, rock.z, across, under)) continue;
            stands = rock.w;
            halfWidth = rock.z;
            facing = standing.zw;
            vec4 rising = texelFetch(places, ivec2(cell.x * ${ROCK_VALUES / 4} + 2, cell.y), 0);
            rises = rising.x;
            growth = rising.y;
            found = vec4(id + salt, across, below);
          }
        }
        return found;
      }
      // The block of rock at a texel p: uneven cells about size texels across and up, some swelling over their
      // neighbours. xy is the block's middle in texels, z the distance to its edge in texels, and w how deep the
      // rock lies there, from 0 on a block's middle to about 1 in the pockets where blocks meet. beside is the middle of
      // the block across that edge.
      vec4 blockAt(vec2 p, vec2 size, float salt, out vec2 beside) {
        vec2 q = p / size;
        vec2 base = floor(q);
        vec3 found = blockMiddle(p, size, salt);
        vec2 middle = found.xy / size;
        float nearest = found.z - 0.4;
        float edge = 1e9;
        for (int dy = -2; dy <= 2; dy++)
          for (int dx = -2; dx <= 2; dx++) {
            vec2 id = base + vec2(float(dx), float(dy));
            vec2 point = id + 0.1 + 0.8 * vec2(hash(id + salt), hash(id + salt + 17.0));
            float apart = length(point - middle);
            if (apart < 1e-3) continue;
            float away = dot(point - q, point - q) - 0.45 * hash(id + salt + 31.0);
            float to = (away - nearest) / (2.0 * apart);
            if (to < edge) { edge = to; beside = point * size; }
          }
        return vec4(middle * size, edge * min(size.x, size.y), clamp(nearest + 0.4, 0.0, 1.0));
      }
      void main() {
        // How far the triangle itself faces up, taken before any texel is discarded: a standing rock's sides are walls.
        float level = abs(normalize(cross(dFdx(vPosition), dFdy(vPosition))).y);
        // The surface's smoothed facing (x east, y up, z south).
        vec3 normal = normalize(vNormal);
        // The rock's thin rim on the ground is left out, so its foot follows its shape, not the grid's squares; the foot
        // stands steep.
        if (vAbove < ${THIN}) discard;
        float foot = vTop > 0.5 ? 0.0 : 1.0 - smoothstep(0.2, 0.7, vAbove);
        normal = normalize(vec3(normal.x, normal.y * (1.0 - 0.75 * foot), normal.z + 0.3 * foot));
        // The texel on the screen as the game camera sees it: across, and up as north plus height.
        vec2 screenTexel = floor(vec2(vPosition.x, vPosition.y - vPosition.z) * ${ROCK_TEXELS.toFixed(1)});
        // From 0 to 1 in smooth clumps four texels across, so mixed types form clean patches.
        vec2 clump = screenTexel / 4.0;
        vec2 corner = floor(clump);
        vec2 blend = smoothstep(0.0, 1.0, fract(clump));
        float clumps = mix(mix(hash(corner), hash(corner + vec2(1.0, 0.0)), blend.x),
          mix(hash(corner + vec2(0.0, 1.0)), hash(corner + vec2(1.0, 1.0)), blend.x), blend.y);
        clumps = min(clumps, 0.9999);
        // This type's texels: the clumps within its share, after the types before it. The first and last types take
        // the ends, so no texel falls between them.
        if ((!first && clumps < vBefore) || (!last && clumps >= vBefore + vShare)) discard;
        float tone = 0.875;
        // Broad tops stay plain, or show the ground, up to where the rock itself falls away.
        bool plain = vTop > 0.5 && normal.y > 0.6 && level > 0.5;
        vec2 p = screenTexel + 0.5;
        float stands;
        float halfWidth;
        float other;
        float unusedWidth;
        vec4 rock = rockAt(p, plain, stands, halfWidth);
        bool covered = stands < 1e8;
        vec2 rockFacing = facing;
        float rockRises = rises;
        float rockGrowth = growth;
        // A rock on a gentle top casts its shadow on it.
        float shadowed = 0.0;
        if (!covered && plain)
          for (int i = 1; i <= 5; i++) {
            rockAt(p + float(i) * vec2(-1.0, 0.25), true, other, unusedWidth);
            if (other < 1e8) shadowed = 1.0;
          }
        tone -= 0.3 * shadowed;
        plain = plain && !covered;
        // A raised point's squares show a little past its rock's edge: a gap before other rock, nothing before the sky.
        float trim = !covered && !plain && vStands > 0.0 ? 1.0 : 0.0;
        // Under the sea a hole stays plain rock, which fades calmly into the deep. Elsewhere the nearest rock behind it
        // widens to fill it.
        if (!covered && vPosition.y < ${SEA_TOP}) tone = 0.5;
        else if (!covered && !plain) {
          grow = 2.2;
          rock = rockAt(p, false, stands, halfWidth);
          grow = 1.0;
          covered = stands < 1e8;
          trim = max(trim, 0.5);
          rockFacing = facing;
          rockRises = rises;
          rockGrowth = growth;
          // Bare rock is dark between the rocks, but a low gentle skirt with none on it lies open to the light.
          if (!covered) tone = level > 0.5 ? 0.6 : 0.25;
        }
        // A rock faces one way all over, as the mountain does where it stands, but always upright towards the camera.
        if (covered) normal = normalize(vec3(rockFacing.x, 0.4, max(rockFacing.y, 0.5)));
        // Where the detail tile is read: each patch of rock takes it at its own offset, so it does not repeat in a
        // grid, and keeps it off its edges.
        vec2 unused;
        vec4 area = blockAt(screenTexel + 0.5, vec2(26.0, 20.0), 71.0, unused);
        vec2 detailTexel = screenTexel + floor(detailSize * vec2(hash(area.xy + 41.0), hash(area.xy + 43.0)));
        bool detailed = area.z > 1.5;
        // How high the texel lies over the ground, in tiles: near a rock's top by the rock's own height, not by the
        // stepped surface hidden under it, whose steps would show as streaks.
        float raised = vAbove;
        float plantDown = 0.0;
        if (covered) {
          float curve = roundness(rock.xy, rock.z);
          float front = capDepth(halfWidth) * (1.0 + curve);
          // One calm gradient down each rock, from its light cap to its dark foot.
          float down = rock.w - front;
          plantDown = down;
          raised = max(vAbove, rockRises - max(down, 0.0) / ${ROCK_TEXELS.toFixed(1)});
          tone = 0.68 - 0.4 * clamp(down / (1.5 * blockSize.y), 0.0, 1.0) + 0.1 * (hash(rock.xy + 23.0) - 0.5);
          if (down < 0.0) {
            tone = 0.84;
            normal = normalize(vec3(0.3 * normal.x, 0.9, 0.4));
          }
          else if (down < 1.0) tone = 0.98;
          else {
            // Thin cracks part way across, following the cap's curve, each with a light edge under it.
            float spacing = layerHeight * ${ROCK_TEXELS.toFixed(1)} * (0.5 + 0.3 * hash(rock.xy + 29.0));
            float along = down / spacing + hash(rock.xy + 31.0);
            float line = floor(along);
            float side = hash(rock.xy + line * 7.0) < 0.5 ? 1.0 : -1.0;
            float from = fract(along) * spacing;
            if (line > 0.0 && rock.z * side > 1.2 * hash(rock.xy + line * 11.0) - 0.7) {
              if (from < 1.0) tone -= 0.24;
              else if (from < 2.0) tone += 0.13;
            }
          }
          // An overhanging lip shades the rock under it, in steps.
          float under = down - lipEnd(rock.xy, halfWidth, rock.z * halfWidth);
          if (under >= 0.0) {
            under /= overhang(rock.xy, halfWidth);
            tone = min(tone, 0.6) - (under < 2.0 ? 0.42 : under < 4.0 ? 0.26 : under < 7.0 ? 0.12 : 0.0);
            detailed = detailed && under > 7.0;
          }
          // Dark gathers where a rock stands before this one: a thin line round it, a soft gap above and beside it, and
          // its shadow, which falls to the right.
          float gap = 0.0;
          // Six texels down, six to the left and two to the right.
          for (int i = 0; i < 14; i++) {
            float reach = float(i % 6 + 1);
            float near = 1.0 - (reach - 1.0) / 6.0;
            rockAt(p + (i < 6 ? vec2(0.0, -reach) : i < 12 ? vec2(-reach, 0.25 * reach) : vec2(reach, 0.0)), false, other, unusedWidth);
            if (other < stands) gap = max(gap, reach == 1.0 ? 1.0 : i < 6 ? 0.55 * near : i < 12 ? 0.6 * near + 0.1 : 0.35);
          }
          tone -= 0.6 * gap;
          detailed = detailed && gap < 0.1 && down > 2.0;
          // The rocks at the mountain's foot stand in the dark, but for the tops of taller ones.
          tone -= 0.22 * (1.0 - smoothstep(0.1, 1.2, raised));
          // Even in the dark a face shows as rock, not as a hole; only the lines and gaps between rocks are darker.
          tone = max(tone, gap > 0.5 ? 0.0 : 0.25);
          // Its front plane faces as the mountain does; past a corner it turns to the side.
          float turned = down >= 0.0 && abs(rock.z) > planeEnd(rock.xy, rock.z) ? 0.55 * sign(rock.z) : 0.0;
          vec3 sideways = normalize(vec3(1.0, 0.0, 0.0) - normal * normal.x);
          normal = normalize(normal + turned * sideways);
        }
        // Plants cover the rock in small leaves, each light on top, darker down the strands. The bake outlines them.
        float leaf = -1.0;
        float plantShadow = 0.0;
        float dropping = 0.0;
        float stain = 0.0;
        float crust = 0.0;
        if (covered && raised > 0.7) {
          float across = floor(rock.z * halfWidth + 0.5);
          float below = floor(plantDown + 0.5);
          dropping = droppingAt(rock.xy, halfWidth, across, below);
          // Plants gather in some parts of the mountain and leave others bare.
          vec2 cap = floor(vec2(p.x - rock.z * halfWidth, p.y + rock.w) + 0.5);
          stain = stainAt(rock.xy, halfWidth, across, below);
          crust = lichenAt(rock.xy, halfWidth, across, below);
          float lush = hash(blockMiddle(cap, vec2(56.0, 44.0), 127.0).xy) < 0.45 ? 1.0 + 1.5 * plantGathering : 1.0 - 0.95 * plantGathering;
          lush *= rockGrowth;
          if (hasVegetation > 0.5) {
            float veg = texture2D(vegetationMap, vec2(vPosition.x, vAbove - vPosition.z) / mapSize).r;
            if (veg < 0.25) lush = 0.0;
            else if (veg > 0.75) lush = max(lush, 3.0);
          }
          float inside = plantsAt(rock.xy, halfWidth, lush, across, below);
          if (pass > 4.5) inside = 0.0;
          if (inside > 0.0) {
            vec3 clump = blockMiddle(p, vec2(3.5, 3.0), 113.0);
            leaf = 1.35 + 0.5 * (p.y - clump.y) - 0.25 * (p.x - clump.x) + 0.8 * (hash(clump.xy) - 0.5) - 0.07 * max(below, 0.0);
            leaf = clamp(floor(leaf + 0.5 - (tone < 0.3 ? 1.0 : 0.0)), 0.0, 3.0);
            // The bake turns the plants it keeps itself.
            if (pass < 0.5) normal = normalize(vec3(normal.x * 0.5, 0.7, 0.7));
          }
          // Its shadow falls on the rock below and to the right.
          else if (pass > 4.5) plantShadow = 0.0;
          else if (plantsAt(rock.xy, halfWidth, lush, across - 1.0, below - 2.0) > 0.0
            || plantsAt(rock.xy, halfWidth, lush, across, below - 1.0) > 0.0) plantShadow = 0.74;
          else if (plantsAt(rock.xy, halfWidth, lush, across - 2.0, below - 4.0) > 0.0) plantShadow = 0.5;
        }
        if (pass > 3.5 && pass < 4.5) {
          gl_FragColor = vec4(leaf > -0.5 ? 1.0 : 0.0, 0.0, 0.0, 1.0);
          return;
        }
        if (pass > 2.5 && pass < 3.5) {
          // The ground's image runs across and north from the map's south-west corner.
          gl_FragColor = vec4(texture2D(groundMap, vec2(vPosition.x, vAbove - vPosition.z) / mapSize).rgb, 1.0);
          #include <colorspace_fragment>
          return;
        }
        if (pass > 1.5 && pass < 2.5) {
          gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
          return;
        }
        if (pass > 0.5 && pass < 1.5) {
          gl_FragColor = vec4(typeId, trim, vPosition.y < ${SEA_TOP} ? 0.5 : vAbove < 0.35 ? 1.0 : vAbove < 0.9 ? 0.75 : 0.0, 1.0);
          return;
        }
        vec3 color;
        // The ground's image runs across and north from the map's south-west corner.
        if (plain && groundTops > 0.5) color = texture2D(groundMap, vec2(vPosition.x, -vPosition.z) / mapSize).rgb * (1.0 - 0.3 * shadowed);
        else {
          // The tone in clean bands, half shades of the ramp. How the rocks turn sideways is left to the normals, which
          // the light shades.
          float shade = clamp(floor(tone * 8.0 + 0.5) / 2.0, 0.0, 4.0);
          // The hand-drawn detail stays quiet: a mark only leans its texel part of the way to the next shade.
          vec4 mark = texture2D(detail, (detailTexel + 0.5) / detailSize);
          if (detailed && mark.a > 0.5) shade = clamp(shade + (mark.r < 0.2 ? -0.6 : mark.r < 0.5 ? -0.35 : 0.35), 0.0, 4.0);
          color = shade < 1.0 ? mix(ramp[0], ramp[1], shade) : shade < 2.0 ? mix(ramp[1], ramp[2], shade - 1.0)
            : shade < 3.0 ? mix(ramp[2], ramp[3], shade - 2.0) : mix(ramp[3], ramp[4], shade - 3.0);
          // Stains tint the rock in even steps and take its light and dark.
          stain = floor(stain * 4.0 + 0.5) / 4.0;
          color = mix(color, stainColor * (0.3 + 0.8 * tone), 0.65 * stain);
          // So does lichen.
          crust = ceil(crust * 3.0) / 3.0;
          color = mix(color, lichenColor * (0.3 + 0.8 * tone), 0.6 * crust);
          // Droppings darken with the rock they lie on, and let it show through where they run thin.
          if (dropping > 0.5) color = mix(color, droppingColor * (tone < 0.35 ? 0.6 : 1.0), droppingOpacity * (dropping > 1.5 ? 1.0 : 0.7));
          color *= 1.0 - plantShadow;
          if (leaf > -0.5) color = plantRamp[int(leaf)];
          // Ground grass/moss creeping gently up the foot of rocks surrounded by grassy terrain.
          if (groundTops > 0.5 && vPosition.y >= 0.0 && vAbove < 0.85 && leaf < -0.5) {
            vec2 footBase = vec2(vPosition.x, -vPosition.z);
            vec3 gSum = vec3(0.0);
            float gMax = 0.0;
            for (int i = 0; i < 4; i++) {
              vec2 off = i == 0 ? vec2(0.0, -0.85) : i == 1 ? vec2(-0.85, 0.0) : i == 2 ? vec2(0.85, 0.0) : vec2(0.0, -1.5);
              vec3 gs = texture2D(groundMap, clamp((footBase + off) / mapSize, 0.0, 1.0)).rgb;
              float grassy = smoothstep(0.015, 0.05, gs.g - gs.b)
                * smoothstep(0.68, 0.88, gs.g / max(gs.r, 0.01))
                * (1.0 - smoothstep(0.14, 0.24, gs.b));
              if (grassy > gMax) { gMax = grassy; gSum = gs; }
            }
            if (gMax > 0.2) {
              float pxUp = vAbove * ${ROCK_TEXELS.toFixed(1)};
              float col = floor(vPosition.x * ${ROCK_TEXELS.toFixed(1)});
              float cluster = hash(vec2(floor(col / 3.0), floor(-vPosition.z * 1.5)));
              float tuftA = hash(vec2(floor(col / 2.0), 37.0 + floor(-vPosition.z * 2.0)));
              float tuftB = hash(vec2(col, 91.0 + floor(-vPosition.z * 4.0)));
              // Organic clumps with bare rock gaps between tufts so it reads as subtle creeping growth.
              float climb = cluster < 0.34 ? 0.0 : (1.6 + 4.4 * tuftA + 1.8 * tuftB) * gMax;
              if (climb > 0.0 && pxUp < climb) {
                float blade = clamp(pxUp / max(climb, 1.0), 0.0, 1.0);
                vec3 moss = mix(plantRamp[0], plantRamp[2], 0.25 + 0.65 * blade);
                vec3 turf = max(gSum * 1.12, plantRamp[1] * 0.7);
                color = mix(moss, turf, 0.45);
              } else if (climb > 0.0 && pxUp < climb + 1.0) {
                color *= 0.75;
              }
            }
          }
        }
        if (lit > 0.5 && dot(normal, shadeLight) < 0.0) color *= away;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
};

function rockMaterial(type: RockType, rocks: RockSurface['rocks'][number], index: number, last: boolean, detail: THREE.Texture, light: GameLight | null,
  ground: RockGround | null, vegetationMap: THREE.DataTexture | null, vegetationSize: { width: number; height: number } | null) {
  const ramp = type.ramp.map((hex) => new THREE.Color(hex));
  const plantRamp = type.plantRamp.map((hex) => new THREE.Color(hex));
  const away = new THREE.Color(light?.awayTint ?? '#ffffff');
  // All kinds in one image, one below the other, so the shader looks them up in one loop: it takes the graphics card many
  // seconds to compile a copy of the lookup for each.
  const kinds = [rocks.rocks, rocks.rubble, rocks.fill];
  const wide = Math.max(...kinds.map(({ columns }) => columns)) * ROCK_VALUES;
  const packed = new Float32Array(wide * kinds.reduce((rows, kind) => rows + kind.rows, 0));
  const firstRows: number[] = [];
  let packedRows = 0;
  for (const { data, columns, rows } of kinds) {
    firstRows.push(packedRows);
    for (let row = 0; row < rows; row++)
      packed.set(data.subarray(row * columns * ROCK_VALUES, (row + 1) * columns * ROCK_VALUES), (packedRows + row) * wide);
    packedRows += rows;
  }
  const places = new THREE.DataTexture(packed, wide / 4, packedRows, THREE.RGBAFormat, THREE.FloatType);
  places.needsUpdate = true;
  const sizeOf = ({ width, height }: StandingRocks) => new THREE.Vector2(width, height).multiplyScalar(ROCK_TEXELS);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      pass: { value: 0 },
      typeId: { value: (index + 1) / 255 },
      first: { value: index === 0 },
      last: { value: last },
      ramp: { value: ramp },
      plants: { value: type.plants },
      plantSize: { value: type.plantSize },
      plantTrail: { value: type.plantTrail },
      plantGathering: { value: type.plantGathering },
      plantRamp: { value: plantRamp },
      droppings: { value: type.droppings },
      droppingSize: { value: type.droppingSize },
      droppingOpacity: { value: type.droppingOpacity },
      stains: { value: type.stains },
      lichen: { value: type.lichen },
      lichenColor: { value: new THREE.Color(type.lichenColor) },
      stainColor: { value: new THREE.Color(type.stainColor) },
      droppingColor: { value: new THREE.Color(type.droppingColor) },
      detail: { value: detail },
      detailSize: { value: (detail.image as ImageBitmap).width },
      layerHeight: { value: type.layerHeight },
      blockSize: { value: sizeOf(rocks.rocks) },
      places: { value: places },
      cells: { value: kinds.map(({ columns, rows, firstRow }, kind) => new THREE.Vector4(columns, rows, firstRow, firstRows[kind])) },
      sizes: { value: kinds.map(sizeOf) },
      away: { value: away },
      shadeLight: { value: new THREE.Vector3(-(light?.shadeEast ?? 0), 1, light?.shadeNorth ?? 0).normalize() },
      lit: { value: light ? 1 : 0 },
      groundTops: { value: ground ? 1 : 0 },
      groundMap: { value: ground?.texture ?? null },
      hasVegetation: { value: vegetationMap ? 1 : 0 },
      vegetationMap: { value: vegetationMap },
      mapSize: { value: new THREE.Vector2(ground?.width ?? vegetationSize?.width ?? 1, ground?.height ?? vegetationSize?.height ?? 1) },
    },
    ...ROCK_SHADER,
  });
  material.addEventListener('dispose', () => {
    places.dispose();
  });
  return material;
}
