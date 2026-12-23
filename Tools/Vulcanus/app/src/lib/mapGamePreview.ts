import * as THREE from 'three';
import type { Building } from '../types/building';
import type { Map as GameMap } from '../types/schema';
import {
  anchorDiamond,
  entityBounds,
  footprintMesh,
  groundLine,
  objectMesh,
  placeBakedExterior,
  stampMesh,
  triggerCorners,
  type BakedExterior,
  type PlacedSources,
  UNBAKED_COLOR,
} from './mapGamePlaced';
import { getCenteredObjectPlacementOrigin, getCenteredObjectPlacementPixelOrigin, getObjectInstanceBounds, indexObjects } from './mapObjects';
import { surfaceHeight } from './mapGameMesh';
import { stampSource } from './mapStamps';
import { exteriorFootprint, placementOrigin } from './buildings/mapPlacement';
import { resolveEntities } from './mapUtils';

/** What the tools show over the placed things: the tool, the hovered tile and what is selected or being drawn. */
export interface ToolPreviewState {
  activeTool: string;
  selectedLayerId: string | null;
  hoveredTile: { x: number; y: number } | null;
  hoveredWorldPosition?: { x: number; y: number } | null;
  entitySnapMode?: 'grid' | 'pixel';
  hideObjectGhost?: boolean;
  selectedObjectId: string | null;
  paletteBuildingId: string | null;
  activeTilesetId: string | null;
  selectedTileIndices: readonly number[];
  selectedObjectInstanceId: string | null;
  selectedBuildingInstanceId: string | null;
  selectedStampInstanceId: string | null;
  selectedEntityId: string | null;
  selectedAnchorId: string | null;
  selectedTriggerId: string | null;
  drawPreview: { isDrawing: boolean; start: { x: number; y: number } | null; end: { x: number; y: number } | null };
  polygonPreviewPoints: [number, number][] | null;
  /** Whether the building may be placed here, as the flat view's ghost shows it. */
  buildingRefused: boolean;
}

const SELECTED = 0xffffff;
const GHOST_OPACITY = 0.65;
const REFUSED = 0xe53e3e;
const DRAFT = 0xf6ad55;

/**
 * The tools' previews in the game view, as the flat view shows them: the place tools' ghosts on the hovered tile
 * (objects and buildings standing at its height, stamps lying on it), outlines round the selected thing and the
 * trigger being drawn.
 */
export function buildToolPreview(
  map: GameMap,
  sources: PlacedSources,
  buildings: readonly Building[],
  bakes: ReadonlyMap<string, BakedExterior | null>,
  state: ToolPreviewState,
) {
  const group = new THREE.Group();
  const { tileSize } = sources;
  // Outlines show through what stands in front, such as a selected building in front of its own footprint.
  const selected = new THREE.LineBasicMaterial({ color: SELECTED, depthTest: false });
  const layer = map.layers.find(({ id }) => id === state.selectedLayerId);
  const hover = state.hoveredTile;
  const objectIndex = indexObjects(sources.objects);

  if (!state.hideObjectGhost && hover && state.activeTool === 'objectPlace' && layer?.kind === 'object' && state.selectedObjectId) {
    const pixelOrigin =
      state.entitySnapMode === 'pixel' && state.hoveredWorldPosition
        ? getCenteredObjectPlacementPixelOrigin(
            objectIndex,
            state.selectedObjectId,
            state.hoveredWorldPosition.x,
            state.hoveredWorldPosition.y,
            tileSize,
          )
        : (() => {
            const origin = getCenteredObjectPlacementOrigin(objectIndex, state.selectedObjectId, hover.x, hover.y);
            return { x: origin.x * tileSize, y: origin.y * tileSize };
          })();
    const placed = { objectId: state.selectedObjectId, x: pixelOrigin.x, y: pixelOrigin.y };
    const ghost = objectMesh(map, sources, objectIndex, placed);
    if (ghost) group.add(asGhost(ghost));
  }
  if (hover && state.activeTool === 'stampPlace' && layer?.kind === 'stamp' && state.activeTilesetId) {
    const tileset = sources.tilesets.get(state.activeTilesetId);
    const source = tileset && stampSource(tileset, state.selectedTileIndices);
    const ghost = source && stampMesh(map, sources, source, hover);
    if (ghost) group.add(asGhost(ghost));
  }
  const paletteBuilding = buildings.find(({ id }) => id === state.paletteBuildingId);
  if (hover && state.activeTool === 'buildingPlace' && layer?.kind === 'building' && paletteBuilding) {
    const origin = placementOrigin(paletteBuilding, hover);
    const baked = bakes.get(paletteBuilding.id);
    const ghost = baked
      ? placeBakedExterior(map, baked, paletteBuilding, origin)
      : footprintMesh(map, paletteBuilding, origin, new THREE.MeshBasicMaterial({ color: UNBAKED_COLOR }));
    const material = ghost.material as THREE.MeshBasicMaterial;
    if (state.buildingRefused) material.color.set(REFUSED);
    group.add(asGhost(ghost));
  }

  for (const shown of map.layers) {
    for (const placed of shown.objectInstances ?? []) {
      if (placed.id !== state.selectedObjectInstanceId) continue;
      const bounds = getObjectInstanceBounds(objectIndex, placed, tileSize);
      if (bounds) group.add(new THREE.LineLoop(standingFrame(map, bounds, tileSize), selected));
    }
    for (const stamp of shown.stamps ?? []) {
      if (stamp.id !== state.selectedStampInstanceId) continue;
      group.add(new THREE.LineLoop(groundRect(map, stamp.x, stamp.y, stamp.width, stamp.height, tileSize), selected));
    }
    for (const instance of shown.buildings ?? []) {
      const building = buildings.find(({ id }) => id === instance.buildingId);
      if (instance.id !== state.selectedBuildingInstanceId || !building?.massing) continue;
      const { width, depth } = exteriorFootprint(building.massing);
      group.add(new THREE.LineLoop(groundRect(map, instance.x, instance.y, width, depth, tileSize), selected));
    }
  }
  const entity = resolveEntities(map, null).find(({ id }) => id === state.selectedEntityId);
  if (entity) {
    group.add(new THREE.LineLoop(standingFrame(map, entityBounds(sources, entity), tileSize), selected));
  }
  const anchor = map.spatialPrimitives?.anchors?.find(({ id }) => id === state.selectedAnchorId);
  if (anchor) group.add(new THREE.LineLoop(anchorDiamond(map, anchor.position, tileSize, 0.45), selected));
  const trigger = map.spatialPrimitives?.triggers?.find(({ id }) => id === state.selectedTriggerId);
  if (trigger) group.add(new THREE.LineLoop(groundLine(map, triggerCorners(trigger), tileSize, true), selected));

  const draft = new THREE.LineBasicMaterial({ color: DRAFT });
  const { drawPreview } = state;
  if (state.activeTool === 'triggerPlace' && drawPreview.isDrawing && drawPreview.start && drawPreview.end) {
    const left = Math.min(drawPreview.start.x, drawPreview.end.x);
    const top = Math.min(drawPreview.start.y, drawPreview.end.y);
    const width = Math.abs(drawPreview.end.x - drawPreview.start.x) + 1;
    const height = Math.abs(drawPreview.end.y - drawPreview.start.y) + 1;
    group.add(new THREE.LineLoop(groundRect(map, left, top, width, height, tileSize), draft));
  }
  if (state.activeTool === 'triggerPolygon' && state.polygonPreviewPoints?.length)
    group.add(new THREE.Line(groundLine(map, state.polygonPreviewPoints, tileSize, false), draft));
  return group;
}

/** A rectangle of whole tiles (column, row from the north) outlined on the ground. */
function groundRect(map: GameMap, x: number, y: number, width: number, height: number, tileSize: number) {
  const corners: [number, number][] = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  // Just inside, so an edge along a wall stays on the rectangle's own tops.
  const inset = 1e-3;
  const shrunk = corners.map(([cx, cy]): [number, number] => [
    (cx + (cx === x ? inset : -inset)) * tileSize,
    (cy + (cy === y ? inset : -inset)) * tileSize,
  ]);
  return groundLine(map, shrunk, tileSize, true);
}

/** The frame round a standing sprite for a rectangle in map pixels, just in front of it. */
function standingFrame(map: GameMap, bounds: { x: number; y: number; width: number; height: number }, tileSize: number) {
  const left = bounds.x / tileSize;
  const right = left + bounds.width / tileSize;
  const north = map.height - (bounds.y + bounds.height) / tileSize;
  const base = surfaceHeight(map, (left + right) / 2, north + 1e-3);
  const top = base + bounds.height / tileSize;
  const z = -north + 0.02;
  return new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(left, base, z),
    new THREE.Vector3(right, base, z),
    new THREE.Vector3(right, top, z),
    new THREE.Vector3(left, top, z),
  ]);
}

function asGhost(mesh: THREE.Mesh) {
  const material = mesh.material as THREE.MeshBasicMaterial;
  material.transparent = true;
  material.opacity = GHOST_OPACITY;
  material.depthWrite = false;
  material.depthTest = false;
  mesh.renderOrder = 50;
  // A ghost is not a placed thing: picking passes through it.
  mesh.userData = { ghost: true };
  return mesh;
}
