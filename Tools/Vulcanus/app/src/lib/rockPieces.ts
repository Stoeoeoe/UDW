import * as THREE from 'three';
import type { GameLight } from './gameLight';
import { SEA_TOP } from './rockMesh';
import type { RockType } from './rockTypes';
import type { RockPiece, RockPieceShape } from '../types/schema';

/** Deterministic PRNG (Mulberry32) so every piece rebuilds identically from its seed. */
function rng(seed: number): () => number {
  let state = (seed | 0) ^ 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Default world-space radius & height when switching shapes in the UI.
 */
export const ROCK_PIECE_DEFAULTS: Record<RockPieceShape, { radius: number; height: number; sink: number }> = {
  stack: { radius: 1.15, height: 4.2, sink: 0.45 },
  spire: { radius: 0.95, height: 5.5, sink: 0.45 },
  boulder: { radius: 1.05, height: 1.45, sink: 0.25 },
};

/**
 * Builds world-space triangle geometry for a single standalone rock piece.
 * Axes match the rest of the rock pipeline: `x` east, `y` up, `z = -north` south.
 * Normals on side walls are smoothed horizontally and kept upright like `rockArt.ts`
 * so `gameLit` shades the monolith cleanly instead of exposing low-poly triangle facets.
 */
export function buildRockPieceGeometry(piece: RockPiece): THREE.BufferGeometry {
  const rand = rng(piece.seed);
  const { shape, radius, height, rotation } = piece;

  const sides = shape === 'spire'
    ? 10 + Math.floor(rand() * 3)
    : shape === 'boulder'
      ? 10 + Math.floor(rand() * 3)
      : 12 + Math.floor(rand() * 3);
  const rings = shape === 'boulder' ? 5 : shape === 'spire' ? 8 : 8;

  // Per-angle ridge multipliers so cross-sections feel angular & natural instead of circular.
  const angleOffsets = new Float32Array(sides);
  const ridgeFreqA = 2 + Math.floor(rand() * 2);
  const ridgeFreqB = 3 + Math.floor(rand() * 2);
  const phaseA = rand() * Math.PI * 2;
  const phaseB = rand() * Math.PI * 2;
  const aspectX = 0.88 + rand() * 0.28;
  const aspectZ = 0.85 + rand() * 0.24;
  for (let i = 0; i < sides; i++) {
    const theta = (i / sides) * Math.PI * 2;
    const harmonic = 0.14 * Math.sin(theta * ridgeFreqA + phaseA) + 0.07 * Math.sin(theta * ridgeFreqB + phaseB);
    angleOffsets[i] = 1 + harmonic + (rand() - 0.5) * 0.14;
  }

  // Slight organic lean so stacks & spires aren't rigidly plumb.
  const leanStrength = shape === 'boulder' ? 0.04 : shape === 'spire' ? 0.2 : 0.1;
  const leanAngle = rand() * Math.PI * 2;
  const leanX = Math.cos(leanAngle) * radius * leanStrength;
  const leanZ = Math.sin(leanAngle) * radius * leanStrength;

  // Subtle strata wobble and discrete angular rock tiers so silhouettes feel fractured, not extruded cones/cylinders.
  const strataSeed = rand() * 100;
  const crownTiltX = (rand() - 0.5) * (shape === 'boulder' ? 0.14 : 0.24);
  const crownTiltZ = (rand() - 0.5) * (shape === 'boulder' ? 0.12 : 0.22);
  const tierFreq = shape === 'spire' ? 2.5 + rand() * 1.5 : shape === 'stack' ? 2 + rand() * 1.5 : 1.5 + rand();
  const tierPhase = rand() * Math.PI * 2;
  const perRingJitter = Array.from({ length: rings + 1 }, (_, r) => {
    const t = r / rings;
    // Stronger stepping in the middle shaft so strata ledges pop crisply.
    const tierStep = r > 0 && r < rings ? Math.round(Math.sin(t * Math.PI * tierFreq + tierPhase) * 2) * 0.045 : 0;
    return Array.from({ length: sides }, () => 1 + tierStep + (rand() - 0.5) * (shape === 'boulder' ? 0.12 : 0.16));
  });

  // Build ring vertices in local coordinates (origin at piece foot center).
  const ringVerts: Array<Array<{ x: number; y: number; z: number; h: number; theta: number }>> = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    let profile: number;
    if (shape === 'stack') {
      // Broad anchored foot -> wave-cut notch -> stepped vertical shaft -> fractured flat crown.
      if (t < 0.14) {
        profile = 1.08 - (t / 0.14) * 0.14;
      } else if (t < 0.34) {
        const u = (t - 0.14) / 0.2;
        profile = 0.94 - Math.sin(u * Math.PI) * 0.14;
      } else if (t < 0.72) {
        const u = (t - 0.34) / 0.38;
        profile = 0.92 - u * 0.08 + Math.sin(t * 16 + strataSeed) * 0.06;
      } else if (t < 0.9) {
        profile = 0.8 + Math.sin(t * 19 + strataSeed) * 0.05;
      } else {
        const u = (t - 0.9) / 0.1;
        profile = 0.78 * (1 - u * 0.18);
      }
    } else if (shape === 'spire') {
      // Craggy stepped spire: wide sturdy base, terraced shoulders, and a blunt broken pinnacle.
      const shoulder = t > 0.22 && t < 0.78
        ? (Math.sin(t * Math.PI * 3.4 + strataSeed) > 0.2 ? 0.09 : -0.05)
        : 0;
      const baseFlare = t < 0.2 ? (1 - t / 0.2) * 0.18 : 0;
      profile = Math.max(0.26, Math.pow(1 - t * 0.74, 0.86) * 0.98 + baseFlare + shoulder);
    } else {
      // Angular oblique boulder with broken shoulders and a broad flat-ish top.
      if (t < 0.74) {
        const u = t / 0.74;
        profile = 0.98 + Math.sin(u * Math.PI * 0.85) * 0.08 + Math.sin(t * 12 + strataSeed) * 0.035;
      } else {
        const u = (t - 0.74) / 0.26;
        profile = 0.98 * (1 - u * 0.26);
      }
    }

    const cx = leanX * Math.pow(t, 1.25);
    const cz = leanZ * Math.pow(t, 1.25);
    const ring: Array<{ x: number; y: number; z: number; h: number; theta: number }> = [];

    for (let i = 0; i < sides; i++) {
      const theta = (i / sides) * Math.PI * 2;
      const rad = radius * profile * angleOffsets[i] * perRingJitter[r][i];
      const vx = cx + Math.cos(theta) * rad * aspectX;
      const vz = cz + Math.sin(theta) * rad * aspectZ;
      const tilt = t > 0.65 ? ((t - 0.65) / 0.35) * (vx * crownTiltX + vz * crownTiltZ) : 0;
      const notchY = r === rings ? (perRingJitter[r][i] - 1) * height * 0.18 : 0;
      const vy = Math.max(0, t * height + tilt + notchY);
      ring.push({ x: vx, y: vy, z: vz, h: t, theta });
    }
    ringVerts.push(ring);
  }

  // Transform helper from local to world coordinates.
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  const worldZCenter = -piece.y;
  const toWorld = (p: { x: number; y: number; z: number }) => ({
    x: piece.x + p.x * cosR - p.z * sinR,
    y: piece.baseY + p.y,
    z: worldZCenter + p.x * sinR + p.z * cosR,
  });
  const dirToWorld = (dx: number, dy: number, dz: number) => {
    const wx = dx * cosR - dz * sinR;
    const wz = dx * sinR + dz * cosR;
    const len = Math.hypot(wx, dy, wz) || 1;
    return [wx / len, dy / len, wz / len] as const;
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const localPos: number[] = [];
  const localH: number[] = [];
  const topFlag: number[] = [];
  const capDist: number[] = [];
  const pieceMeta: number[] = [];

  // Approximate distance from crown edge (in tiles) so the shader can draw the crisp 1px rim lip
  // and place organic lichen/stain/dropping patches exactly like `rockArt.ts`.
  const approxHalfWidthPx = Math.max(6, radius * 16);

  const pushTri = (
    a: { x: number; y: number; z: number; h: number; theta: number },
    b: { x: number; y: number; z: number; h: number; theta: number },
    c: { x: number; y: number; z: number; h: number; theta: number },
    isCap: number,
  ) => {
    for (const p of [a, b, c]) {
      const w = toWorld(p);
      positions.push(w.x, w.y, w.z);
      if (isCap > 0.5) {
        // Soft upward cap normal matching `rockArt.ts`.
        const [nx, ny, nz] = dirToWorld(Math.cos(p.theta) * 0.22, 0.92, Math.sin(p.theta) * 0.22 + 0.2);
        normals.push(nx, ny, nz);
        capDist.push(0);
      } else {
        // Smooth upright front-facing normal matching `rockArt.ts` (`normalize(vec3(x, 0.4, max(z, 0.5)))`).
        const rx = Math.cos(p.theta);
        const rz = Math.sin(p.theta);
        const wrx = rx * cosR - rz * sinR;
        const wrz = rx * sinR + rz * cosR;
        const nx = wrx * 0.62;
        const ny = shape === 'spire' ? 0.5 : 0.38;
        const nz = Math.max(wrz * 0.65 + 0.25, 0.48);
        const len = Math.hypot(nx, ny, nz) || 1;
        normals.push(nx / len, ny / len, nz / len);
        capDist.push(Math.max(0, (1 - p.h) * height * 16));
      }
      localPos.push(p.x, p.y, p.z);
      localH.push(p.h);
      topFlag.push(isCap);
      pieceMeta.push(approxHalfWidthPx);
    }
  };

  // Side faces (counter-clockwise outward winding).
  for (let r = 0; r < rings; r++) {
    const low = ringVerts[r];
    const high = ringVerts[r + 1];
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      pushTri(low[i], high[i], high[next], 0);
      pushTri(low[i], high[next], low[next], 0);
    }
  }

  // Broad flat-ish crown cap (matches the game's top-down oblique cliffs/boulders).
  const topRing = ringVerts[rings];
  const crownLift = shape === 'spire' ? height * 0.025 : shape === 'boulder' ? height * 0.05 : height * 0.015;
  const crownCenter = {
    x: topRing.reduce((s, p) => s + p.x, 0) / sides,
    y: topRing.reduce((s, p) => s + p.y, 0) / sides + crownLift,
    z: topRing.reduce((s, p) => s + p.z, 0) / sides,
    h: 1,
    theta: 0,
  };
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    pushTri(topRing[i], crownCenter, topRing[next], 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('localPos', new THREE.Float32BufferAttribute(localPos, 3));
  geometry.setAttribute('localH', new THREE.Float32BufferAttribute(localH, 1));
  geometry.setAttribute('isCap', new THREE.Float32BufferAttribute(topFlag, 1));
  geometry.setAttribute('capDown', new THREE.Float32BufferAttribute(capDist, 1));
  geometry.setAttribute('halfWidthPx', new THREE.Float32BufferAttribute(pieceMeta, 1));
  return geometry;
}

/** A rock placed on its own, with its built mesh and its rock type. */
export interface BuiltRockPiece {
  piece: RockPiece;
  geometry: THREE.BufferGeometry;
  type: RockType;
}

/** Builds the geometries, in scene space, of the rocks placed on a map. */
export function buildRockPieces(pieces: readonly RockPiece[] | undefined, listed: readonly RockType[]): BuiltRockPiece[] {
  return (pieces ?? []).map((piece) => {
    const type = listed.find((entry) => entry.id === piece.rockTypeId);
    if (!type) throw new Error(`Rock piece '${piece.id}' uses unknown rock type '${piece.rockTypeId}'.`);
    return { piece, geometry: buildRockPieceGeometry(piece), type };
  });
}

/** What every rock placed on its own draws with. */
export const ROCK_PIECE_SHADER = {
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec3 localPos;
      attribute float localH;
      attribute float isCap;
      attribute float capDown;
      attribute float halfWidthPx;
      varying vec3 vPosition;
      varying vec3 vNormal;
      varying vec3 vLocalPos;
      varying float vLocalH;
      varying float vIsCap;
      varying float vCapDown;
      varying float vHalfWidthPx;
      void main() {
        vPosition = position;
        vNormal = normalize(normal);
        vLocalPos = localPos;
        vLocalH = localH;
        vIsCap = isCap;
        vCapDown = capDown;
        vHalfWidthPx = halfWidthPx;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float pass;
      uniform vec3 ramp[5];
      uniform vec3 plantRamp[4];
      uniform float hasGround;
      uniform sampler2D detail;
      uniform float detailSize;
      uniform float layerHeight;
      uniform float stains;
      uniform vec3 stainColor;
      uniform float lichen;
      uniform vec3 lichenColor;
      uniform float droppings;
      uniform float droppingSize;
      uniform vec3 droppingColor;
      uniform float droppingOpacity;
      uniform float seed;
      uniform float baseY;
      uniform vec3 away;
      uniform vec3 shadeLight;
      uniform float lit;
      uniform sampler2D groundMap;
      uniform vec2 mapSize;
      uniform float typeId;
      varying vec3 vPosition;
      varying vec3 vNormal;
      varying vec3 vLocalPos;
      varying float vLocalH;
      varying float vIsCap;
      varying float vCapDown;
      varying float vHalfWidthPx;

      float hash(vec2 point) {
        uvec2 v = uvec2(ivec2(floor(point + 0.5))) * 1664525u + 1013904223u;
        v.x += v.y * 1664525u;
        v.y += v.x * 1664525u;
        v ^= v >> 16u;
        v.x += v.y * 1664525u;
        v.x ^= v.x >> 16u;
        return float(v.x >> 8u) / 16777216.0;
      }

      // Organic weathering functions ported directly from rockArt.ts so pieces blend seamlessly beside cliffs.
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

      void main() {
        vec3 n = normalize(vNormal);
        float above = max(0.0, vPosition.y - baseY);
        vec2 id = vec2(floor(seed), floor(seed * 0.37));
        float across = floor(vLocalPos.x * 16.0 + 0.5);
        float down = vIsCap > 0.5 ? floor(vLocalPos.z * 12.0 - 2.0 + 0.5) : floor(vCapDown + 0.5);

        if (pass > 3.5 && pass < 4.5) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          return;
        }
        if (pass > 2.5 && pass < 3.5) {
          gl_FragColor = vec4(texture2D(groundMap, vec2(vPosition.x, above - vPosition.z) / mapSize).rgb, 1.0);
          #include <colorspace_fragment>
          return;
        }
        if (pass > 1.5 && pass < 2.5) {
          gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
          return;
        }
        if (pass > 0.5 && pass < 1.5) {
          // Green = 0 so thin spires are never eroded by EDGE_TRIM.
          // Blue = 0.5 below sea level, 1.0 just above land foot, 0.0 higher up.
          float depthFlag = vPosition.y < ${SEA_TOP} ? 0.5 : above < 0.35 ? 1.0 : above < 0.9 ? 0.75 : 0.0;
          gl_FragColor = vec4(typeId, 0.0, depthFlag, 1.0);
          return;
        }

        // Exact rockArt.ts tone model + crisp vertical rock-facet breaks & strata ledges so pieces match standing cliffs.
        float tone;
        if (vIsCap > 0.5) {
          float capPatch = hash(id + floor(vec2(vLocalPos.x * 5.0, vLocalPos.z * 5.0)));
          tone = 0.78 + (capPatch - 0.5) * 0.16;
        } else if (vCapDown < 1.2) {
          tone = 0.96;
        } else {
          float fall = clamp(vCapDown / max(24.0, vHalfWidthPx * 2.2), 0.0, 1.0);
          tone = 0.68 - 0.34 * fall + 0.08 * (hash(id + 23.0) - 0.5);

          // Angular vertical rock ribs/facets so cylindrical pieces break into craggy planes.
          float angle = atan(vLocalPos.z, vLocalPos.x);
          float rib = floor((angle + 3.14159) / 0.78);
          float ribShift = (hash(id + vec2(rib * 13.0, 41.0)) - 0.5) * 0.24;
          tone += ribShift;
          // Crisp vertical fissure between facets on roughly half the ribs.
          float ribEdge = fract((angle + 3.14159) / 0.78);
          if (ribEdge < 0.08 && hash(id + vec2(rib * 17.0, 53.0)) > 0.45) tone -= 0.2;

          // Partial crisp 1px horizontal strata cracks matching rockArt.ts.
          float spacing = layerHeight * 14.0 * (0.5 + 0.3 * hash(id + 29.0));
          float along = vCapDown / spacing + hash(id + 31.0);
          float line = floor(along);
          float side = hash(id + line * 7.0) < 0.5 ? 1.0 : -1.0;
          float from = fract(along) * spacing;
          float acrossNorm = clamp(vLocalPos.x / max(0.3, vHalfWidthPx / 16.0), -1.0, 1.0);
          if (line > 0.0 && acrossNorm * side > 0.8 * hash(id + line * 11.0) - 0.75) {
            if (from < 1.2) tone -= 0.26;
            else if (from < 2.2) tone += 0.16;
          }

          // Foot darkening where rock meets ground/water, matching rockArt.ts.
          tone -= 0.22 * (1.0 - smoothstep(0.1, 1.2, above));
          tone = max(tone, 0.22);
        }

        // Match rockArt.ts clean half-shade ramp quantization + quiet detail sprite nudge.
        float shade = clamp(floor(tone * 8.0 + 0.5) / 2.0, 0.0, 4.0);
        vec2 detailTexel = floor(vec2(vLocalPos.x * 16.0 + seed * 17.0, (vLocalPos.y - vLocalPos.z) * 16.0 + seed * 11.0));
        vec4 mark = texture2D(detail, (detailTexel + 0.5) / detailSize);
        if (mark.a > 0.5 && (vIsCap > 0.5 || vCapDown > 2.0)) {
          shade = clamp(shade + (mark.r < 0.2 ? -0.6 : mark.r < 0.5 ? -0.35 : 0.35), 0.0, 4.0);
        }
        vec3 color = shade < 1.0 ? mix(ramp[0], ramp[1], shade)
          : shade < 2.0 ? mix(ramp[1], ramp[2], shade - 1.0)
          : shade < 3.0 ? mix(ramp[2], ramp[3], shade - 2.0)
          : mix(ramp[3], ramp[4], shade - 3.0);

        // Organic stains, lichen crusts, and seabird droppings matching rockArt.ts.
        float stain = vIsCap > 0.5 ? 0.0 : stainAt(id, vHalfWidthPx, across, down);
        stain = floor(stain * 4.0 + 0.5) / 4.0;
        color = mix(color, stainColor * (0.3 + 0.8 * tone), 0.65 * stain);

        float crust = lichenAt(id, vHalfWidthPx, across, down);
        crust = ceil(crust * 3.0) / 3.0;
        color = mix(color, lichenColor * (0.3 + 0.8 * tone), 0.6 * crust);

        float dropping = droppingAt(id, vHalfWidthPx, across, down);
        if (dropping > 0.5) {
          color = mix(color, droppingColor * (tone < 0.35 ? 0.6 : 1.0), droppingOpacity * (dropping > 1.5 ? 1.0 : 0.7));
        }

        // Ground grass/moss creeping gently up the base of land boulders surrounded by grassy terrain.
        if (hasGround > 0.5 && baseY >= 0.0 && vIsCap < 0.5 && above < 0.82) {
          vec2 footBase = vec2(vPosition.x, -vPosition.z);
          vec3 gSum = vec3(0.0);
          float gMax = 0.0;
          for (int i = 0; i < 4; i++) {
            vec2 off = i == 0 ? vec2(0.0, -0.85) : i == 1 ? vec2(-0.85, 0.0) : i == 2 ? vec2(0.85, 0.0) : vec2(0.0, 0.85);
            vec3 gs = texture2D(groundMap, clamp((footBase + off) / mapSize, 0.0, 1.0)).rgb;
            float grassy = smoothstep(0.015, 0.05, gs.g - gs.b)
              * smoothstep(0.68, 0.88, gs.g / max(gs.r, 0.01))
              * (1.0 - smoothstep(0.14, 0.24, gs.b));
            if (grassy > gMax) { gMax = grassy; gSum = gs; }
          }
          if (gMax > 0.2) {
            float pxUp = above * 16.0;
            float col = floor(vLocalPos.x * 16.0);
            float cluster = hash(id + vec2(floor(col / 3.0), 19.0));
            float tuftA = hash(id + vec2(floor(col / 2.0), 61.0));
            float tuftB = hash(id + vec2(col, 97.0));
            float climb = cluster < 0.32 ? 0.0 : (1.6 + 4.2 * tuftA + 1.8 * tuftB) * gMax;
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

        if (lit > 0.5 && dot(n, shadeLight) < 0.0) color *= away;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
};

/**
 * Pixel-art shader material for standalone rock pieces, matching `rockArt.ts`'s exact look:
 * - Calm cap (`tone = 0.84`) + crisp 1px rim lip (`tone = 0.98`) + smooth vertical face gradient
 * - Directional light is NOT double-baked into albedo; pass-2 smooth normals let `gameLit` shade consistently
 * - Ported `stainAt`, `lichenAt`, and `droppingAt` organic noise helpers from `rockArt.ts`
 * - Exact `pass` contract so pieces share `drawWaterline`, silhouette outline, and `SunkenRock.shader`
 */
export function createRockPieceMaterial(
  type: RockType,
  typeIndex: number,
  detail: THREE.Texture,
  light: GameLight | null,
  seed: number,
  baseY: number,
  mapSize: { width: number; height: number } | null,
  groundMap: THREE.Texture | null,
): THREE.ShaderMaterial {
  const ramp = type.ramp.map((hex) => new THREE.Color(hex));
  const plantRamp = type.plantRamp.map((hex) => new THREE.Color(hex));
  const away = new THREE.Color(light?.awayTint ?? '#ffffff');
  return new THREE.ShaderMaterial({
    uniforms: {
      pass: { value: 0 },
      ramp: { value: ramp },
      plantRamp: { value: plantRamp },
      hasGround: { value: groundMap ? 1 : 0 },
      detail: { value: detail },
      detailSize: { value: (detail.image as ImageBitmap).width },
      layerHeight: { value: Math.max(0.45, type.layerHeight) },
      stains: { value: type.stains },
      stainColor: { value: new THREE.Color(type.stainColor) },
      lichen: { value: type.lichen },
      lichenColor: { value: new THREE.Color(type.lichenColor) },
      droppings: { value: type.droppings },
      droppingSize: { value: type.droppingSize },
      droppingColor: { value: new THREE.Color(type.droppingColor) },
      droppingOpacity: { value: type.droppingOpacity },
      seed: { value: seed },
      baseY: { value: baseY },
      away: { value: away },
      shadeLight: { value: new THREE.Vector3(-(light?.shadeEast ?? 0), 1, light?.shadeNorth ?? 0).normalize() },
      lit: { value: light ? 1 : 0 },
      groundMap: { value: groundMap },
      mapSize: { value: new THREE.Vector2(mapSize?.width ?? 1, mapSize?.height ?? 1) },
      typeId: { value: (typeIndex + 1) / 255 },
    },
    ...ROCK_PIECE_SHADER,
  });
}

/**
 * Rasterizes piece triangles into a `rockHeights` texel grid (top elevation over each texel)
 * so Unity gets accurate shadow casting, shore foam rings, and collision around standalone rocks.
 */
export function rasterizePiecesIntoHeights(
  top: Float32Array,
  corner: { x: number; z: number },
  width: number,
  height: number,
  pixelsPerTile: number,
  geometries: readonly THREE.BufferGeometry[],
) {
  for (const geometry of geometries) {
    const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const [ax, ay, az] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const [bx, by, bz] = [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)];
      const [cx, cy, cz] = [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)];

      const minX = Math.max(0, Math.floor((Math.min(ax, bx, cx) - corner.x) * pixelsPerTile));
      const maxX = Math.min(width - 1, Math.ceil((Math.max(ax, bx, cx) - corner.x) * pixelsPerTile));
      const minZ = Math.max(0, Math.floor((Math.min(az, bz, cz) - corner.z) * pixelsPerTile));
      const maxZ = Math.min(height - 1, Math.ceil((Math.max(az, bz, cz) - corner.z) * pixelsPerTile));

      const denom = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denom) < 1e-8) continue;

      for (let row = minZ; row <= maxZ; row++) {
        const pz = corner.z + (row + 0.5) / pixelsPerTile;
        for (let col = minX; col <= maxX; col++) {
          const px = corner.x + (col + 0.5) / pixelsPerTile;
          const w1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / denom;
          const w2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / denom;
          const w3 = 1 - w1 - w2;
          if (w1 >= -0.02 && w2 >= -0.02 && w3 >= -0.02) {
            const h = w1 * ay + w2 * by + w3 * cy;
            if (h > 0 && h > top[row * width + col]) top[row * width + col] = h;
          }
        }
      }
    }
  }
}

/** Computes an axis-aligned bounding box around one or more geometries. */
export function geometryBounds(geometries: readonly THREE.BufferGeometry[]) {
  const bounds = { minX: Infinity, maxX: -Infinity, minUp: Infinity, maxUp: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const geometry of geometries) {
    const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minUp = Math.min(bounds.minUp, y - z); bounds.maxUp = Math.max(bounds.maxUp, y - z);
      bounds.minZ = Math.min(bounds.minZ, z); bounds.maxZ = Math.max(bounds.maxZ, z);
    }
  }
  return bounds;
}
