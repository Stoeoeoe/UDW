import type { EditorSliceCreator } from '../editorSliceCreator';
import { ToolType, EditorMode, EditorState } from '../../types/editor';
import { MAX_ELEVATION_LEVEL, type RampDirection } from '../../lib/mapElevation';
import { MAX_ROCK_HEIGHT, TEXELS_PER_TILE } from '../../lib/rockHeights';
import type { MapRelief, RockPieceShape } from '../../types/schema';
import {
  buildTerrainGridFromLayer,
  findBestMatchingTileWithFallback,
  getCornerTerrainsForTile,
} from '../../lib/terrainUtils';

/** A frozen copy of a relief, which the store takes as it is instead of walking through every cell to freeze it. */
function frozenRelief(relief: MapRelief): MapRelief {
  const copy = Object.fromEntries(Object.entries(relief).map(([key, value]) =>
    [key, Object.freeze(Array.isArray(value) && typeof value[0] !== 'object' ? [...value] : structuredClone(value))]));
  return Object.freeze(copy) as unknown as MapRelief;
}

export interface ToolSlice {
  // State
  activeTool: ToolType;
  drawMode: 'point' | 'rect' | 'circle' | 'line' | 'flood';
  brushSize: number;
  /** How much weight one dab of the soft ground brush adds at its centre, 0 to 1. */
  groundBrushStrength: number;
  /** Pixel radius of the water brush (0 is a single pixel). */
  waterBrushRadius: number;
  /** Bumped while painting so the water overlay redraws without a history entry per pointer move. */
  waterPaintRevision: number;
  /** Map pixel under the pointer while a water tool is active; null outside the map. */
  waterCursor: { x: number; y: number } | null;
  elevationLevel: number;
  elevationRadius: number;
  elevationRampDirection: RampDirection;
  /** The rock brushes: radius in tiles; strength from 0.05 to 1, where 1 grows the Mountain brush's rock four levels a second; hardness, the share of the radius at full strength. */
  mountainRadius: number;
  mountainStrength: number;
  mountainHardness: number;
  /** What the vegetation brush's left button paints: 0 bare, 1 the plants the rock grows by itself, 2 lush. */
  rockVegetationValue: 0 | 1 | 2;
  /** The level the Set level brush brings rock to. */
  mountainLevel: number;
  /** The rock type id the rock brushes raise; null for the terrain palette's first. */
  mountainRockType: string | null;
  /** The rock type the Terrace tool gives the cliffs it draws; null is the default. */
  terraceRockType: string | null;
  /** Standalone rock piece placement & selection settings. */
  rockPieceShape: RockPieceShape;
  rockPieceRadius: number;
  rockPieceHeight: number;
  rockPieceRotation: number;
  rockPieceSeed: number;
  selectedRockPieceId: string | null;
  /** The current map's relief as the level brush stroke being drawn leaves it; null outside a stroke. */
  elevationDraft: MapRelief | null;
  hoveredTile: { x: number; y: number } | null;
  hoveredWorldPosition: { x: number; y: number } | null;
  drawPreview: {
    isDrawing: boolean;
    start: { x: number; y: number } | null;
    end: { x: number; y: number } | null;
    mode?: 'draw' | 'select';
  };
  polygonPreviewPoints: [number, number][] | null; // WIP polygon vertices for triggerPolygon tool
  tilesetToolMode: 'select' | 'terrain' | 'objects';
  entitySnapMode: 'grid' | 'pixel';
  showCollisionOverlay: boolean;
  showTilesetCollisionOverlay: boolean;
  showTilesetSortPivotOverlay: boolean;
  showTilesetNavigationCostOverlay: boolean;
  showNavigationCostOverlay: boolean;
  showTerrainOverlay: boolean;
  /** Whether an outdoor map shows through the game's camera instead of the flat top view. */
  showGameView: boolean;
  /** Active mode in the outdoor Landscape Workshop editor. */
  outdoorMode: 'select' | 'terrace' | 'rock' | 'ground' | 'water' | 'roads' | 'place';
  /** Active catalog tab inside the outdoor Place mode. */
  outdoorPlaceTab: 'buildings' | 'objects' | 'entities' | 'stamps' | 'markers';
  /** Active tab inside the outdoor right rail. */
  outdoorRightTab: 'tool' | 'outliner';
  /** Makes rock and baked buildings translucent so ground hidden behind them stays visible. */
  outdoorXRay: boolean;
  /** Draws 1-level terrace contour lines over the ground surface in the game view. */
  outdoorContours: boolean;
  /** Draws per-tile walkability overlay derived from terrain, rock, water, ramps, ladders, and buildings. */
  outdoorWalkability: boolean;
  /** Scenery placement mode: single click vs randomized scatter brush. */
  outdoorScatterEnabled: boolean;
  outdoorScatterRadius: number;
  outdoorScatterSpacing: number;
  outdoorScatterCount: number;
  outdoorScatterSkipRock: boolean;
  outdoorScatterSkipWater: boolean;
  /** Selected road path id while editing outdoor roads. */
  selectedRoadId: string | null;
  /** Live zoom % reported by MapGameView for the status bar. */
  outdoorGameZoom: number;
  /** Live cursor readout reported by MapGameView for the status bar. */
  outdoorStatusReadout: string;
  mapFullscreen: boolean;
  timePreviewEnabled: boolean;
  timeOfDay: number;
  camera: EditorState['camera'];
  mapCameras: Record<string, { x: number; y: number; zoom: number }>;

  // Actions
  setActiveTool: (tool: ToolType) => void;
  setEntitySnapMode: (mode: 'grid' | 'pixel') => void;
  setShowCollisionOverlay: (enabled: boolean) => void;
  setShowTilesetCollisionOverlay: (enabled: boolean) => void;
  setShowTilesetSortPivotOverlay: (enabled: boolean) => void;
  setShowTilesetNavigationCostOverlay: (enabled: boolean) => void;
  setShowNavigationCostOverlay: (enabled: boolean) => void;
  setShowTerrainOverlay: (enabled: boolean) => void;
  setShowGameView: (enabled: boolean) => void;
  setOutdoorMode: (mode: ToolSlice['outdoorMode']) => void;
  setOutdoorPlaceTab: (tab: ToolSlice['outdoorPlaceTab']) => void;
  setOutdoorRightTab: (tab: ToolSlice['outdoorRightTab']) => void;
  setOutdoorXRay: (enabled: boolean) => void;
  setOutdoorContours: (enabled: boolean) => void;
  setOutdoorWalkability: (enabled: boolean) => void;
  setOutdoorScatterEnabled: (enabled: boolean) => void;
  setOutdoorScatterRadius: (radius: number) => void;
  setOutdoorScatterSpacing: (spacing: number) => void;
  setOutdoorScatterCount: (count: number) => void;
  setOutdoorScatterSkipRock: (skip: boolean) => void;
  setOutdoorScatterSkipWater: (skip: boolean) => void;
  selectRoad: (id: string | null) => void;
  setOutdoorGameZoom: (zoomPercent: number) => void;
  setOutdoorStatusReadout: (readout: string) => void;
  setMapFullscreen: (enabled: boolean) => void;
  reloadTerrainLayers: () => void;
  setDrawMode: (mode: 'point' | 'rect' | 'circle' | 'line' | 'flood') => void;
  setBrushSize: (size: number) => void;
  setGroundBrushStrength: (strength: number) => void;
  setWaterBrushRadius: (radius: number) => void;
  bumpWaterPaintRevision: () => void;
  setWaterCursor: (pixel: { x: number; y: number } | null) => void;
  setElevationLevel: (level: number) => void;
  setElevationRadius: (radius: number) => void;
  setElevationRampDirection: (direction: ToolSlice['elevationRampDirection']) => void;
  setMountainRadius: (radius: number) => void;
  setMountainStrength: (strength: number) => void;
  setMountainHardness: (hardness: number) => void;
  setRockVegetationValue: (value: 0 | 1 | 2) => void;
  setMountainRockType: (id: string) => void;
  setTerraceRockType: (id: string | null) => void;
  setMountainLevel: (level: number) => void;
  setRockPieceShape: (shape: RockPieceShape) => void;
  setRockPieceRadius: (radius: number) => void;
  setRockPieceHeight: (height: number) => void;
  setRockPieceRotation: (rotation: number) => void;
  setRockPieceSeed: (seed: number) => void;
  setSelectedRockPieceId: (id: string | null) => void;
  /** `shared`: the draft as it is, from a stroke that only ever replaces its arrays; else the store takes a copy. */
  setElevationDraft: (relief: MapRelief | null, shared?: boolean) => void;
  setMode: (mode: EditorMode) => void;
  setHoveredTile: (pos: { x: number; y: number } | null) => void;
  setHoveredWorldPosition: (pos: { x: number; y: number } | null) => void;
  setDrawPreview: (preview: {
    isDrawing: boolean;
    start: { x: number; y: number } | null;
    end: { x: number; y: number } | null;
    mode?: 'draw' | 'select';
  }) => void;
  setPolygonPreviewPoints: (points: [number, number][] | null) => void;
  setTilesetToolMode: (mode: 'select' | 'terrain' | 'objects') => void;
  setCamera: (camera: Partial<EditorState['camera']>) => void;
  resetCamera: () => void;
  setTimePreviewEnabled: (enabled: boolean) => void;
  setTimeOfDay: (time: number) => void;
  resetSelectedTiles: () => void;
}

/** A copy of a relief that is not a plain object, so the store does not walk and freeze its arrays. */
class LiveRelief {
  constructor(relief: MapRelief) {
    Object.assign(this, relief);
  }
}

export const createToolSlice: EditorSliceCreator<ToolSlice> = (set) => ({
  // Initial state
  activeTool: 'stamp',
  drawMode: 'point',
  brushSize: 1,
  groundBrushStrength: 0.25,
  waterBrushRadius: 4,
  waterPaintRevision: 0,
  waterCursor: null,
  elevationLevel: 1,
  elevationRadius: 0,
  elevationRampDirection: 'north',
  mountainRadius: 3,
  mountainStrength: 0.25,
  mountainHardness: 0.3,
  rockVegetationValue: 2,
  mountainLevel: 4,
  mountainRockType: null,
  terraceRockType: null,
  rockPieceShape: 'stack',
  rockPieceRadius: 1.2,
  rockPieceHeight: 4,
  rockPieceRotation: 0,
  rockPieceSeed: 1,
  selectedRockPieceId: null,
  elevationDraft: null,
  hoveredTile: null,
  hoveredWorldPosition: null,
  drawPreview: { isDrawing: false, start: null, end: null },
  polygonPreviewPoints: null,
  tilesetToolMode: 'select',
  entitySnapMode: 'pixel',
  showCollisionOverlay: false,
  showTilesetCollisionOverlay: false,
  showTilesetSortPivotOverlay: false,
  showTilesetNavigationCostOverlay: false,
  showNavigationCostOverlay: false,
  showTerrainOverlay: false,
  showGameView: true,
  outdoorMode: 'select',
  outdoorPlaceTab: 'objects',
  outdoorRightTab: 'tool',
  outdoorXRay: false,
  outdoorContours: false,
  outdoorWalkability: false,
  outdoorScatterEnabled: false,
  outdoorScatterRadius: 3,
  outdoorScatterSpacing: 1.5,
  outdoorScatterCount: 4,
  outdoorScatterSkipRock: true,
  outdoorScatterSkipWater: true,
  selectedRoadId: null,
  outdoorGameZoom: 100,
  outdoorStatusReadout: '',
  mapFullscreen: false,
  timePreviewEnabled: false,
  timeOfDay: 0.5,
  camera: { x: 0, y: 0, zoom: 1.5 },
  mapCameras: {},

  setActiveTool: (tool) =>
    set((state) => {
      if (
        (state.activeTool === 'triggerPolygon' || state.activeTool === 'collisionPolygon') &&
        tool !== state.activeTool
      ) {
        state.polygonPreviewPoints = null;
      }
      state.activeTool = tool;
      if (tool === 'stamp' && !state.selectedLayerId && state.currentMap) {
        state.selectedLayerId = state.currentMap.layers[0]?.id || null;
      }
      if (tool === 'terrain' && !state.selectedTerrainId && state.terrainTypes.length > 0) {
        state.selectedTerrainId = state.terrainTypes[0].id;
      }
    }),

  setElevationLevel: (level) =>
    set((state) => {
      if (Number.isInteger(level) && level >= 0 && level <= MAX_ELEVATION_LEVEL) {
        state.elevationLevel = level;
      }
    }),
  setElevationRadius: (radius) =>
    set((state) => {
      state.elevationRadius = Math.max(0, Math.min(16, Math.round(radius)));
    }),
  setElevationRampDirection: (direction) =>
    set((state) => {
      state.elevationRampDirection = direction;
    }),
  setMountainRadius: (radius) =>
    set((state) => {
      state.mountainRadius = Math.min(16, Math.max(0.5, radius));
    }),
  setMountainStrength: (strength) =>
    set((state) => {
      state.mountainStrength = Math.min(1, Math.max(0.05, strength));
    }),
  setMountainHardness: (hardness) =>
    set((state) => {
      state.mountainHardness = Math.min(0.9, Math.max(0, hardness));
    }),
  setRockVegetationValue: (value) =>
    set((state) => {
      state.rockVegetationValue = value;
    }),
  setMountainRockType: (id) =>
    set((state) => {
      state.mountainRockType = id;
    }),
  setTerraceRockType: (id) =>
    set((state) => {
      state.terraceRockType = id;
    }),
  setMountainLevel: (level) =>
    set((state) => {
      state.mountainLevel = Math.min(MAX_ROCK_HEIGHT / TEXELS_PER_TILE, Math.max(0, level));
    }),
  setRockPieceShape: (shape) =>
    set((state) => {
      state.rockPieceShape = shape;
    }),
  setRockPieceRadius: (radius) =>
    set((state) => {
      state.rockPieceRadius = Math.min(6, Math.max(0.3, radius));
    }),
  setRockPieceHeight: (height) =>
    set((state) => {
      state.rockPieceHeight = Math.min(12, Math.max(0.5, height));
    }),
  setRockPieceRotation: (rotation) =>
    set((state) => {
      state.rockPieceRotation = rotation;
    }),
  setRockPieceSeed: (seed) =>
    set((state) => {
      state.rockPieceSeed = Math.max(0, Math.floor(seed));
    }),
  setSelectedRockPieceId: (id) =>
    set((state) => {
      state.selectedRockPieceId = id;
    }),

  setEntitySnapMode: (mode) =>
    set((state) => {
      state.entitySnapMode = mode;
    }),
  setShowCollisionOverlay: (enabled) =>
    set((state) => {
      state.showCollisionOverlay = enabled;
    }),
  setShowTilesetCollisionOverlay: (enabled) =>
    set((state) => {
      state.showTilesetCollisionOverlay = enabled;
    }),
  setShowTilesetSortPivotOverlay: (enabled) =>
    set((state) => {
      state.showTilesetSortPivotOverlay = enabled;
    }),
  setShowTilesetNavigationCostOverlay: (enabled) =>
    set((state) => {
      state.showTilesetNavigationCostOverlay = enabled;
    }),
  setShowNavigationCostOverlay: (enabled) =>
    set((state) => {
      state.showNavigationCostOverlay = enabled;
    }),
  setShowTerrainOverlay: (enabled) =>
    set((state) => {
      state.showTerrainOverlay = enabled;
    }),
  setShowGameView: (enabled) =>
    set((state) => {
      state.showGameView = enabled;
    }),
  setOutdoorMode: (mode) =>
    set((state) => {
      state.outdoorMode = mode;
      state.outdoorRightTab = 'tool';
    }),
  setOutdoorPlaceTab: (tab) =>
    set((state) => {
      state.outdoorPlaceTab = tab;
    }),
  setOutdoorRightTab: (tab) =>
    set((state) => {
      state.outdoorRightTab = tab;
    }),
  setOutdoorXRay: (enabled) =>
    set((state) => {
      state.outdoorXRay = enabled;
    }),
  setOutdoorContours: (enabled) =>
    set((state) => {
      state.outdoorContours = enabled;
    }),
  setOutdoorWalkability: (enabled) =>
    set((state) => {
      state.outdoorWalkability = enabled;
    }),
  setOutdoorScatterEnabled: (enabled) =>
    set((state) => {
      state.outdoorScatterEnabled = enabled;
    }),
  setOutdoorScatterRadius: (radius) =>
    set((state) => {
      state.outdoorScatterRadius = Math.max(0.5, Math.min(12, radius));
    }),
  setOutdoorScatterSpacing: (spacing) =>
    set((state) => {
      state.outdoorScatterSpacing = Math.max(0.5, Math.min(8, spacing));
    }),
  setOutdoorScatterCount: (count) =>
    set((state) => {
      state.outdoorScatterCount = Math.max(1, Math.min(20, Math.round(count)));
    }),
  setOutdoorScatterSkipRock: (skip) =>
    set((state) => {
      state.outdoorScatterSkipRock = skip;
    }),
  setOutdoorScatterSkipWater: (skip) =>
    set((state) => {
      state.outdoorScatterSkipWater = skip;
    }),
  selectRoad: (id) =>
    set((state) => {
      state.selectedRoadId = id;
    }),
  setOutdoorGameZoom: (zoomPercent) =>
    set((state) => {
      state.outdoorGameZoom = zoomPercent;
    }),
  setOutdoorStatusReadout: (readout) =>
    set((state) => {
      state.outdoorStatusReadout = readout;
    }),
  setMapFullscreen: (enabled) =>
    set((state) => {
      state.mapFullscreen = enabled;
    }),

  reloadTerrainLayers: () =>
    set((state) => {
      const { currentMap, activeTilesetId, tilesets } = state;
      if (!currentMap || !activeTilesetId) return;
      const tileset = tilesets.get(activeTilesetId);
      if (!tileset) return;

      const tilesetIndex = currentMap.tilesetRefs.indexOf(activeTilesetId);
      if (tilesetIndex === -1) return;
      const tilesetBase = tilesetIndex << 16;

      for (const layer of currentMap.layers) {
        if (layer.kind !== 'terrain' || !(layer.terrainData || layer.groundWeights) || !layer.data) continue;
        const terrainGrid = buildTerrainGridFromLayer(layer.data, tilesets, currentMap.tilesetRefs);
        for (let y = 0; y < currentMap.height; y++) {
          for (let x = 0; x < currentMap.width; x++) {
            const corners = getCornerTerrainsForTile(x, y, terrainGrid);
            if (corners.every((c) => c === null)) {
              layer.data[y][x] = null;
              continue;
            }
            const tileIdx = findBestMatchingTileWithFallback(tileset, corners, true);
            layer.data[y][x] =
              tileIdx !== null ? ((tilesetBase | tileIdx) as unknown as number) : null;
          }
        }
      }
    }),

  setDrawMode: (mode) =>
    set((state) => {
      state.drawMode = mode;
    }),
  setGroundBrushStrength: (strength) =>
    set((state) => {
      state.groundBrushStrength = Math.min(1, Math.max(0.05, strength));
    }),

  setBrushSize: (size) =>
    set((state) => {
      state.brushSize = Math.max(1, Math.round(size));
    }),
  setWaterBrushRadius: (radius) =>
    set((state) => {
      state.waterBrushRadius = Math.max(0, Math.min(64, Math.round(radius)));
    }),
  setElevationDraft: (relief, shared) =>
    // Set as a plain value, the store neither copies nor walks it: a large map's draft changes every frame. A shared one
    // goes on changing with the stroke; any other is copied, as its caller keeps changing it.
    set({ elevationDraft: relief && (shared ? new LiveRelief(relief) as unknown as MapRelief : frozenRelief(relief)) }),
  bumpWaterPaintRevision: () =>
    set((state) => {
      state.waterPaintRevision += 1;
    }),
  setWaterCursor: (pixel) =>
    set((state) => {
      const current = state.waterCursor;
      // Skip no-op updates so hovering within one pixel does not redraw the cursor.
      if (current?.x === pixel?.x && current?.y === pixel?.y) return;
      state.waterCursor = pixel;
    }),
  setDrawPreview: (preview) =>
    set((state) => {
      state.drawPreview = preview;
    }),
  setPolygonPreviewPoints: (points) =>
    set((state) => {
      state.polygonPreviewPoints = points;
    }),
  setHoveredTile: (pos) =>
    set((state) => {
      state.hoveredTile = pos;
    }),
  setHoveredWorldPosition: (pos) =>
    set((state) => {
      state.hoveredWorldPosition = pos;
    }),

  setMode: (mode) =>
    set((state) => {
      state.mode = mode;
      state.selectedTileIndex = null;
      state.selectedTileIndices = [];
      state.mapEditorSelectedTileIndex = null;
      state.mapEditorSelectedTileIndices = [];
      state.tilesetEditorSelectedTileIndex = null;
      state.tilesetEditorSelectedTileIndices = [];
    }),

  setTilesetToolMode: (mode) =>
    set((state) => {
      state.tilesetToolMode = mode;
      if (mode === 'terrain' && !state.selectedTerrainId && state.terrainTypes.length > 0) {
        state.selectedTerrainId = state.terrainTypes[0].id;
      }
    }),

  setCamera: (camera) =>
    set((state) => {
      state.camera = { ...state.camera, ...camera };
      if (state.currentMap) {
        state.mapCameras = state.mapCameras || {};
        state.mapCameras[state.currentMap.id] = { ...state.camera };
      }
    }),

  resetCamera: () =>
    set((state) => {
      state.camera = { x: 0, y: 0, zoom: 1.5 };
    }),
  setTimePreviewEnabled: (enabled) =>
    set((state) => {
      state.timePreviewEnabled = enabled;
    }),
  setTimeOfDay: (time) =>
    set((state) => {
      state.timeOfDay = Math.max(0, Math.min(1, time));
    }),

  resetSelectedTiles: () =>
    set((state) => {
      state.selectedTileIndex = null;
      state.selectedTileIndices = [];
      state.selectedObjectId = null;
      state.selectedTerrainId = null;
      state.sampledPattern = null;
    }),
});
