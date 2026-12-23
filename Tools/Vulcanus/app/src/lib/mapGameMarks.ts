import * as THREE from 'three';
import type { Map as GameMap, MapRelief } from '../types/schema';
import { circularBrush } from './algorithms';
import { ladderFits, placeElevationRamp, type RampDirection } from './mapElevation';
import { surfaceHeight } from './mapGameMesh';
import { isRockBrush } from './rockHeights';
import { tileLevels } from './reliefCells';

const LIFT = 0.03;

/** The height of the drawn surface at a map point in tiles from the south-west, in tiles. */
export type HeightAt = (x: number, north: number) => number;
// Arrowheads along a current, one every this many tiles and one at its end.
const ARROW_SPACING = 2;
const ARROW_SIZE = 0.3;

type Point = [number, number];

/** A point on the drawn surface in tiles (x, north), just above it. */
function at(map: GameMap, x: number, north: number) {
  return new THREE.Vector3(x, surfaceHeight(map, x, north) + LIFT, -north);
}

/** Segments along a polyline in tiles (x, north) on the surface, a point every quarter tile so it follows the ground. */
function pathSegments(map: GameMap, points: Point[], segments: THREE.Vector3[]) {
  for (let index = 1; index < points.length; index++) {
    const [x0, n0] = points[index - 1];
    const [x1, n1] = points[index];
    const steps = Math.max(1, Math.ceil(4 * Math.hypot(x1 - x0, n1 - n0)));
    for (let step = 0; step < steps; step++) {
      const t0 = step / steps;
      const t1 = (step + 1) / steps;
      segments.push(
        at(map, x0 + (x1 - x0) * t0, n0 + (n1 - n0) * t0),
        at(map, x0 + (x1 - x0) * t1, n0 + (n1 - n0) * t1),
      );
    }
  }
}

/** Arrowheads along a polyline in tiles, pointing along it, as segments on the surface. */
function arrowSegments(map: GameMap, points: Point[], segments: THREE.Vector3[], spacing: number) {
  let carried = spacing / 2;
  for (let index = 1; index < points.length; index++) {
    const [x0, n0] = points[index - 1];
    const [x1, n1] = points[index];
    const length = Math.hypot(x1 - x0, n1 - n0);
    if (length === 0) continue;
    const [ux, un] = [(x1 - x0) / length, (n1 - n0) / length];
    const stops: number[] = [];
    let distance = carried;
    for (; distance < length; distance += spacing) stops.push(distance);
    if (index === points.length - 1) stops.push(length);
    carried = distance - length;
    for (const stop of stops) {
      const tip: Point = [x0 + ux * stop, n0 + un * stop];
      for (const side of [1, -1]) {
        const back: Point = [
          tip[0] - ux * ARROW_SIZE + side * un * ARROW_SIZE * 0.6,
          tip[1] - un * ARROW_SIZE - side * ux * ARROW_SIZE * 0.6,
        ];
        segments.push(at(map, ...back), at(map, ...tip));
      }
    }
  }
}

/** Map pixels (x east, y south from the north edge) as tiles (x, north). */
function tilePoints(map: GameMap, points: readonly Point[], tileSize: number): Point[] {
  return points.map(([x, y]) => [x / tileSize, map.height - y / tileSize]);
}

/** The ladder's rails and rungs on the wall north of its foot tile, from the foot's level one level up. */
function ladderSegments(relief: MapRelief, width: number, foot: { x: number; y: number }, segments: THREE.Vector3[]) {
  const base = tileLevels(relief, width)[foot.y * width + foot.x];
  const z = -(foot.y + 1) + LIFT;
  const [left, right] = [foot.x + 0.25, foot.x + 0.75];
  segments.push(new THREE.Vector3(left, base, z), new THREE.Vector3(left, base + 1, z));
  segments.push(new THREE.Vector3(right, base, z), new THREE.Vector3(right, base + 1, z));
  for (const rung of [0.2, 0.4, 0.6, 0.8])
    segments.push(new THREE.Vector3(left, base + rung, z), new THREE.Vector3(right, base + rung, z));
}

/**
 * The marks the game view draws over the terrain: each ladder on its wall, and each current of a visible water layer as
 * a line with arrowheads along the water.
 */
export function buildTerrainMarks(map: GameMap, tileSize: number) {
  const group = new THREE.Group();
  const elevation = map.layers.find(({ kind }) => kind === 'elevation');
  if (map.relief && elevation?.visible !== false) {
    const ladders: THREE.Vector3[] = [];
    for (const foot of map.relief.ladders) ladderSegments(map.relief, map.width, foot, ladders);
    if (ladders.length) group.add(segmentsOf(ladders, LADDER_COLOR));
  }
  const currents: THREE.Vector3[] = [];
  for (const layer of map.layers) {
    if (layer.kind !== 'water' || layer.visible === false) continue;
    for (const body of layer.waterBodies ?? [])
      for (const stroke of body.flow) {
        if (stroke.points.length < 2) continue;
        const points = tilePoints(map, stroke.points, tileSize);
        pathSegments(map, points, currents);
        arrowSegments(map, points, currents, ARROW_SPACING);
      }
  }
  if (currents.length) group.add(segmentsOf(currents, CURRENT_COLOR, 0.7));
  return group;
}

const LADDER_COLOR = 0xffd271;
const CURRENT_COLOR = 0xffffff;
const DRAFT_COLOR = 0xffd54f;
const FITS_COLOR = 0xffffff;
const REFUSED_COLOR = 0xe53e3e;

function segmentsOf(points: THREE.Vector3[], color: number, opacity = 1) {
  const material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), material);
}

/** The current being drawn: its line and arrowheads along the water, in map pixels. */
export function currentDraft(map: GameMap, points: readonly Point[], tileSize: number) {
  const tiles = tilePoints(map, points, tileSize);
  const segments: THREE.Vector3[] = [];
  pathSegments(map, tiles, segments);
  arrowSegments(map, tiles, segments, ARROW_SPACING);
  return segmentsOf(segments, DRAFT_COLOR);
}

/** A circle on the surface round a map pixel, `radius` map pixels across from its centre. */
export function surfaceCircle(map: GameMap, pixel: { x: number; y: number }, radius: number, tileSize: number, color: number,
  heightAt: HeightAt = (x, north) => surfaceHeight(map, x, north)) {
  const centreX = (pixel.x + 0.5) / tileSize;
  const centreNorth = map.height - (pixel.y + 0.5) / tileSize;
  const reach = radius / tileSize;
  const steps = Math.max(24, Math.ceil(reach * 2 * Math.PI * 4));
  const points = Array.from({ length: steps }, (_, step) => {
    const angle = (step / steps) * 2 * Math.PI;
    const [x, north] = [centreX + Math.cos(angle) * reach, centreNorth + Math.sin(angle) * reach];
    return new THREE.Vector3(x, heightAt(x, north) + LIFT, -north);
  });
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color }));
}

/** The tiles the level brush reaches round a tile (row from the north), shaded on their tops; water is left out. */
export function levelBrushReach(map: GameMap, tile: { x: number; y: number }, radius: number,
  heightAt: HeightAt = (x, north) => surfaceHeight(map, x, north)) {
  const { width, height, relief } = map;
  const positions: number[] = [];
  const northOf = height - 1 - tile.y;
  for (const { x, y } of circularBrush(tile.x, northOf, radius + 1)) {
    if (x < 0 || x >= width || y < 0 || y >= height || !relief || tileLevels(relief, width)[y * width + x] < 0) continue;
    const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([cx, cn]) => {
      // Corners just inside the tile, so a ramp's slope or a wall's foot doesn't pull them off its top.
      const [px, north] = [cx + (cx === x ? 1e-3 : -1e-3), cn + (cn === y ? 1e-3 : -1e-3)];
      return new THREE.Vector3(px, heightAt(px, north) + LIFT, -north);
    });
    for (const index of [0, 1, 2, 0, 2, 3]) positions.push(...corners[index].toArray());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false });
  return new THREE.Mesh(geometry, material);
}

/**
 * The ramp the ramp tool would place with its foot on the tile (row from the north): an arrow up its slope, on the
 * relief as it would be, white where it fits and red where it does not.
 */
export function rampPreview(map: GameMap, tile: { x: number; y: number }, direction: RampDirection) {
  const { width, height, relief } = map;
  const foot = { x: tile.x, y: height - 1 - tile.y };
  const next = structuredClone(relief!);
  const fits = placeElevationRamp(next, width, foot, direction);
  const shown = fits ? { ...map, relief: next } : map;
  const middle = foot.x + 0.5;
  const path: Point[] =
    direction === 'north'
      ? [[middle, foot.y + 0.2], [middle, foot.y + 1.8]]
      : direction === 'east'
        ? [[foot.x + 0.2, foot.y + 0.5], [foot.x + 0.8, foot.y + 0.5]]
        : [[foot.x + 0.8, foot.y + 0.5], [foot.x + 0.2, foot.y + 0.5]];
  const segments: THREE.Vector3[] = [];
  pathSegments(shown, path, segments);
  arrowSegments(shown, path, segments, Infinity);
  return segmentsOf(segments, fits ? FITS_COLOR : REFUSED_COLOR);
}

/** The ladder the ladder tool would place with its foot on the tile (row from the north), white or red as it fits. */
export function ladderPreview(map: GameMap, tile: { x: number; y: number }) {
  const { width, height, relief } = map;
  const foot = { x: tile.x, y: height - 1 - tile.y };
  const segments: THREE.Vector3[] = [];
  ladderSegments(relief!, width, foot, segments);
  return segmentsOf(segments, ladderFits(relief!, width, foot) ? FITS_COLOR : REFUSED_COLOR);
}

/** What the elevation and water tools show under the cursor. */
export interface TerrainToolState {
  activeTool: string;
  /** Whether the selected layer is the elevation layer, visible and unlocked: the elevation tools work only then. */
  editingElevation: boolean;
  hoveredTile: { x: number; y: number } | null;
  elevationRadius: number;
  elevationRampDirection: RampDirection;
  /** The map pixel under the cursor, for the Mountain brush. */
  hoveredPoint: { x: number; y: number } | null;
  mountainRadius: number;
  mountainHardness: number;
  /** The map pixel under the cursor while a water tool is active. */
  waterCursor: { x: number; y: number } | null;
  waterBrushRadius: number;
  waterFlowStrokeWidth: number;
  /** The water brush's colour: the selected body's. */
  waterBrushColor: number;
  waterStrokePreview: Point[] | null;
}

const WATER_ERASE_COLOR = 0xff6b6b;

/**
 * The elevation and water tools' previews, as the flat view shows them: the level brush's reach, the Mountain
 * brush's reach and hard core, the ramp or ladder the next click would place, the water brush's reach and the current being drawn.
 */
export function buildTerrainToolPreview(map: GameMap, state: TerrainToolState, tileSize: number,
  heightAt?: HeightAt) {
  const group = new THREE.Group();
  const tile = state.hoveredTile;
  if (state.editingElevation && tile && map.relief) {
    if (state.activeTool === 'elevationBrush') group.add(levelBrushReach(map, tile, state.elevationRadius, heightAt));
    if (state.activeTool === 'elevationRamp') group.add(rampPreview(map, tile, state.elevationRampDirection));
    if (state.activeTool === 'elevationLadder') group.add(ladderPreview(map, tile));
  }
  const point = state.hoveredPoint;
  if (state.editingElevation && point && isRockBrush(state.activeTool)) {
    group.add(surfaceCircle(map, point, state.mountainRadius * tileSize, tileSize, FITS_COLOR, heightAt));
    if (state.mountainHardness > 0)
      group.add(surfaceCircle(map, point, state.mountainRadius * state.mountainHardness * tileSize, tileSize, FITS_COLOR, heightAt));
  }
  const cursor = state.waterCursor;
  if (cursor && (state.activeTool === 'waterBrush' || state.activeTool === 'waterErase')) {
    const color = state.activeTool === 'waterBrush' ? state.waterBrushColor : WATER_ERASE_COLOR;
    group.add(surfaceCircle(map, cursor, state.waterBrushRadius + 0.5, tileSize, color));
  }
  if (cursor && (state.activeTool === 'waterFlow' || state.activeTool === 'waterFlowErase'))
    group.add(surfaceCircle(map, cursor, state.waterFlowStrokeWidth, tileSize, FITS_COLOR));
  if (state.waterStrokePreview && state.waterStrokePreview.length > 1)
    group.add(currentDraft(map, state.waterStrokePreview, tileSize));
  return group;
}
