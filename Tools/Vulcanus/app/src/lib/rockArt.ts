import * as THREE from 'three';
import type { GameLight } from './gameLight';
import { fileSystem } from './fileSystem';
import { ROCK_GRID, type RockSurface } from './rockMesh';
import type { RockType } from './rockTypes';
/** How far the rock is lifted over the ground it meets, in tiles, so the two do not flicker against each other. */
const LIFT = 2e-3;
/** Texels per tile, in the art and in the bake. */
export const ROCK_TEXELS = 16;

/**
 * The rock as triangles (x east, y up, z south), two per grid square wherever a corner is rock. Each vertex carries
 * what the art needs: `layered`, how fully it breaks into layers; `top`, 1 on a broad gentle top over land, which shows
 * the ground painted under it instead of rock; and for each of the rock's types (`type0`, `type1`, ...) its share,
 * the shares of the types before it, and how far its layers are shifted.
 */
export function buildRockGeometry(rock: RockSurface) {
  const { columns, rows, heights, broadTop, weights, wander, layered } = rock;
  const count = rock.types.length;
  const step = 1 / ROCK_GRID;
  const positions: number[] = [];
  const tops: number[] = [];
  const layers: number[] = [];
  const typed: number[][] = rock.types.map(() => []);
  for (let row = 0; row + 1 < rows; row++)
    for (let column = 0; column + 1 < columns; column++) {
      const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([dx, dy]) => [column + dx, row + dy, (row + dy) * columns + column + dx]);
      if (!corners.some(([, , index]) => rock.rock[index])) continue;
      const top = Number(corners.filter(([, , index]) => broadTop[index]).length >= 3);
      // South-west, south-east, north-east, then south-west, north-east, north-west: wound to face up.
      for (const corner of [0, 1, 2, 0, 2, 3]) {
        const [x, north, index] = corners[corner];
        positions.push(x * step, heights[index] + LIFT, -north * step);
        tops.push(top);
        layers.push(layered[index]);
        let before = 0;
        for (let t = 0; t < count; t++) {
          const weight = weights[index * count + t];
          typed[t].push(weight, before, wander[index * count + t]);
          before += weight;
        }
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('top', new THREE.Float32BufferAttribute(tops, 1));
  geometry.setAttribute('layered', new THREE.Float32BufferAttribute(layers, 1));
  typed.forEach((values, t) => geometry.setAttribute(`type${t}`, new THREE.Float32BufferAttribute(values, 3)));
  return geometry;
}

/** Each detail sprite, loaded once, as a repeating texture whose rows count up from its bottom. */
const details = new Map<string, Promise<THREE.Texture>>();

/** Each of the rock types' detail sprites, in order. */
export function loadRockDetails(types: readonly RockType[]): Promise<THREE.Texture[]> {
  return Promise.all(types.map(loadRockDetail));
}

/** The rock type's detail sprite (see `RockType.detail`). */
function loadRockDetail(type: RockType): Promise<THREE.Texture> {
  let loaded = details.get(type.detail);
  if (!loaded) {
    loaded = fileSystem.loadAsset(type.detail)
      .then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
      .then((bitmap) => {
        if (bitmap.width !== bitmap.height) throw new Error(`Rock detail '${type.detail}' needs to be square.`);
        const texture = new THREE.Texture(bitmap);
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

/**
 * The rock's art as one material per rock type, in the surface's order, each drawn on the whole rock geometry; each
 * texel shows one type's art, chosen by a clumped dither from the types' shares, so where types meet their texels mix
 * in small clusters. Each type's colours are worked in linear light as three.js keeps them: each texel's shade from
 * its place in the type's layers (ledge tops light with a lit lip, risers darker toward their foot), nudged by the
 * type's detail tile (`details`, in the same order), which lies on the screen as the game camera sees it. Broad tops
 * show `ground`, the ground painted under them; without it, until the ground is painted, they are rock too. With
 * `light`, faces turned away from the game's shading light take its away tint; without, the colours are the art at
 * full sun, as the bake draws them. Set a material's `idPass` uniform to 1 to draw its type's place in the order plus
 * one, over 255, in red instead.
 */
export function rockMaterials(rock: RockSurface, details: readonly THREE.Texture[], light: GameLight | null,
  ground: RockGround | null) {
  return rock.types.map((type, t) => rockMaterial(type, t, t === rock.types.length - 1, details[t], light, ground));
}

function rockMaterial(type: RockType, index: number, last: boolean, detail: THREE.Texture, light: GameLight | null,
  ground: RockGround | null) {
  const ramp = type.ramp.map((hex) => new THREE.Color(hex));
  const away = new THREE.Color(light?.awayTint ?? '#ffffff');
  return new THREE.ShaderMaterial({
    uniforms: {
      idPass: { value: 0 },
      ramp: { value: ramp },
      detail: { value: detail },
      detailSize: { value: (detail.image as ImageBitmap).width },
      layerHeight: { value: type.layerHeight },
      riser: { value: (1 + type.ledge) / 2 },
      away: { value: away },
      shadeLight: { value: new THREE.Vector3(-(light?.shadeEast ?? 0), 1, light?.shadeNorth ?? 0).normalize() },
      lit: { value: light ? 1 : 0 },
      groundTops: { value: ground ? 1 : 0 },
      groundMap: { value: ground?.texture ?? null },
      mapSize: { value: new THREE.Vector2(ground?.width ?? 1, ground?.height ?? 1) },
    },
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float top;
      attribute float layered;
      attribute vec3 type${index};
      varying vec3 vPosition;
      varying float vTop;
      varying float vWander;
      varying float vLayered;
      varying float vShare;
      varying float vBefore;
      void main() {
        vPosition = position;
        vTop = top;
        vLayered = layered;
        vShare = type${index}.x;
        vBefore = type${index}.y;
        vWander = type${index}.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float idPass;
      uniform vec3 ramp[5];
      uniform sampler2D detail;
      uniform float detailSize;
      uniform float layerHeight;
      uniform float riser;
      uniform vec3 away;
      uniform vec3 shadeLight;
      uniform float lit;
      uniform float groundTops;
      uniform sampler2D groundMap;
      uniform vec2 mapSize;
      varying vec3 vPosition;
      varying float vTop;
      varying float vWander;
      varying float vLayered;
      varying float vShare;
      varying float vBefore;
      float hash(vec2 point) {
        return fract(sin(dot(point, vec2(12.9898, 78.233))) * 43758.5453);
      }
      void main() {
        // The face's own facing (x east, y up, z south), turned towards the camera; taken before any texel is discarded.
        vec3 normal = normalize(cross(dFdx(vPosition), dFdy(vPosition)));
        if (normal.y + normal.z < 0.0) normal = -normal;
        // The texel on the screen as the game camera sees it: across, and up as north plus height.
        vec2 screenTexel = floor(vec2(vPosition.x, vPosition.y - vPosition.z) * ${ROCK_TEXELS.toFixed(1)});
        // The dither, from 0 to 1: smooth clumps four texels across with a little grain, so mixed types form clusters.
        vec2 clump = screenTexel / 4.0;
        vec2 corner = floor(clump);
        vec2 blend = smoothstep(0.0, 1.0, fract(clump));
        float clumps = mix(mix(hash(corner), hash(corner + vec2(1.0, 0.0)), blend.x),
          mix(hash(corner + vec2(0.0, 1.0)), hash(corner + vec2(1.0, 1.0)), blend.x), blend.y);
        float dither = clamp(0.7 * clumps + 0.3 * hash(screenTexel), 0.0, 0.9999);
        // This type's texels: the dither within its share, after the types before it. The first and last types take
        // the ends, so no texel falls between them.
        if (${index === 0 ? 'false' : 'dither < vBefore'} || ${last ? 'false' : 'dither >= vBefore + vShare'}) discard;
        if (idPass > 0.5) {
          gl_FragColor = vec4(${(index + 1).toFixed(1)} / 255.0, 0.0, 0.0, 1.0);
          return;
        }
        vec3 color;
        // The ground's image runs across and north from the map's south-west corner.
        if (vTop > 0.5 && groundTops > 0.5) color = texture2D(groundMap, vec2(vPosition.x, -vPosition.z) / mapSize).rgb;
        else {
          float within = fract((vPosition.y + vWander) / layerHeight);
          float shade;
          if (vLayered < 0.5) shade = normal.y > 0.7 ? 3.0 : 2.0;
          else if (normal.y > 0.75) shade = within > 0.9 || within < 0.08 ? 4.0 : 3.0;
          else shade = within > 0.85 ? 3.0 : within > riser ? 2.0 : 1.0;
          // The detail tile lies on the screen texels; the texture's rows count up from its bottom.
          // Each layer takes the tile at its own offset, so the detail does not repeat in a grid.
          float layer = floor((vPosition.y + vWander) / layerHeight);
          vec2 texel = screenTexel + layer * vec2(13.0, 7.0);
          vec4 nudge = texture2D(detail, (texel + 0.5) / detailSize);
          if (nudge.a > 0.5) shade += nudge.r < 0.2 ? -2.0 : nudge.r < 0.5 ? -1.0 : 1.0;
          int index = int(clamp(shade, 0.0, 4.0));
          color = index == 0 ? ramp[0] : index == 1 ? ramp[1] : index == 2 ? ramp[2] : index == 3 ? ramp[3] : ramp[4];
        }
        if (lit > 0.5 && dot(normal, shadeLight) < 0.0) color *= away;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
