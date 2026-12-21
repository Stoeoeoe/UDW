import * as THREE from 'three';
import type { GameLight } from './gameLight';
import { LEDGE, ROCK_GRID, STRATUM, type RockSurface } from './rockMesh';
import detailUrl from '../assets/rock/limestone_detail.png';

/** Pale limestone, darkest first: the sprite palette's `stone` ramp. */
export const LIMESTONE = ['#46484c', '#70726c', '#9c9a8a', '#c4bea6', '#e6dec4'];
/** The limestone's outline, from the same ramp. */
export const LIMESTONE_OUTLINE = '#28282c';
/** How far the rock is lifted over the ground it meets, in tiles, so the two do not flicker against each other. */
const LIFT = 2e-3;
/** Texels per tile, in the art and in the bake. */
export const ROCK_TEXELS = 16;

/**
 * The rock as triangles (x east, y up, z south), two per grid square wherever a corner is rock. Each vertex carries
 * what the art needs: `wander`, how far its layers are shifted; `layered`, how fully it breaks into layers; `top`, 1 on
 * a broad gentle top over land, which shows the ground painted under it instead of rock.
 */
export function buildRockGeometry(rock: RockSurface) {
  const { columns, rows, heights, broadTop, wander, layered } = rock;
  const step = 1 / ROCK_GRID;
  const positions: number[] = [];
  const tops: number[] = [];
  const wanders: number[] = [];
  const layers: number[] = [];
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
        wanders.push(wander[index]);
        layers.push(layered[index]);
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('top', new THREE.Float32BufferAttribute(tops, 1));
  geometry.setAttribute('wander', new THREE.Float32BufferAttribute(wanders, 1));
  geometry.setAttribute('layered', new THREE.Float32BufferAttribute(layers, 1));
  return geometry;
}

let detail: THREE.Texture | null = null;
let detailLoaded: Promise<THREE.Texture> | null = null;

/** The hand-drawn detail over the limestone, loaded once: clear keeps the layer's shade, dark and light nudge it. */
export function limestoneDetail() {
  if (!detail) {
    let texture!: THREE.Texture;
    detailLoaded = new Promise((resolve, reject) => {
      texture = new THREE.TextureLoader().load(detailUrl, resolve, undefined, reject);
    });
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.generateMipmaps = false;
    detail = texture;
  }
  return detail;
}

/** The detail, once its image has loaded. */
export function loadLimestoneDetail() {
  limestoneDetail();
  return detailLoaded!;
}

/** The map's painted ground (`MapGroundTexture`) and the map's size in tiles, for the rock's broad tops. */
export interface RockGround {
  texture: THREE.Texture;
  width: number;
  height: number;
}

/**
 * The limestone art as a material, its colours worked in linear light as three.js keeps them: each texel's shade from
 * its place in the rock's layers (ledge tops light with a lit lip, risers darker toward their foot), nudged by the
 * detail tile, which lies on the screen as the game camera sees it. Broad tops show `ground`, the ground painted under
 * them; without it, until the ground is painted, they are limestone too. With `light`, faces turned away from the
 * game's shading light take its away tint; without, the colours are the art at full sun, as the bake draws them.
 */
export function limestoneMaterial(light: GameLight | null, ground: RockGround | null) {
  const ramp = LIMESTONE.map((hex) => new THREE.Color(hex));
  const away = new THREE.Color(light?.awayTint ?? '#ffffff');
  return new THREE.ShaderMaterial({
    uniforms: {
      ramp: { value: ramp },
      detail: { value: limestoneDetail() },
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
      attribute float wander;
      attribute float layered;
      varying vec3 vPosition;
      varying float vTop;
      varying float vWander;
      varying float vLayered;
      void main() {
        vPosition = position;
        vTop = top;
        vWander = wander;
        vLayered = layered;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 ramp[5];
      uniform sampler2D detail;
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
      void main() {
        // The face's own facing (x east, y up, z south), turned towards the camera.
        vec3 normal = normalize(cross(dFdx(vPosition), dFdy(vPosition)));
        if (normal.y + normal.z < 0.0) normal = -normal;
        vec3 color;
        // The ground's image runs across and north from the map's south-west corner.
        if (vTop > 0.5 && groundTops > 0.5) color = texture2D(groundMap, vec2(vPosition.x, -vPosition.z) / mapSize).rgb;
        else {
          float within = fract((vPosition.y + vWander) / ${STRATUM.toFixed(3)});
          float shade;
          if (vLayered < 0.5) shade = normal.y > 0.7 ? 3.0 : 2.0;
          else if (normal.y > 0.75) shade = within > 0.9 || within < 0.08 ? 4.0 : 3.0;
          else shade = within > 0.85 ? 3.0 : within > ${((1 + LEDGE) / 2).toFixed(3)} ? 2.0 : 1.0;
          // The detail tile lies on the screen: across, and up as north plus height, in texels; the texture's rows count
          // up from its bottom.
          // Each layer takes the tile at its own offset, so the detail does not repeat in a grid.
          float layer = floor((vPosition.y + vWander) / ${STRATUM.toFixed(3)});
          vec2 texel = floor(vec2(vPosition.x, vPosition.y - vPosition.z) * ${ROCK_TEXELS.toFixed(1)}) + layer * vec2(13.0, 7.0);
          vec4 nudge = texture2D(detail, (texel + 0.5) / 32.0);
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
