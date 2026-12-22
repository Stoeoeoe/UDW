import type { EditorSliceCreator } from '../editorSliceCreator';
import { ToolType, EditorMode, EditorState } from '../../types/editor';
import { MAX_ELEVATION_LEVEL, type RampDirection } from '../../lib/mapElevation';
import { MAX_ROCK_HEIGHT, TEXELS_PER_TILE } from '../../lib/rockHeights';
import type { MapRelief } from '../../types/schema';
import {
  buildTerrainGridFromLayer,
  findBestMatchingTileWithFallback,
  getCornerTerrainsForTile,
} from '../../lib/terrainUtils';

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
  /** The level the Set level brush brings rock to. */
  mountainLevel: number;
  /** The rock type id the rock brushes raise; null for the terrain palette's first. */
  mountainRockType: string | null;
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
  setMountainRockType: (id: string) => void;
  setMountainLevel: (level: number) => void;
  setElevationDraft: (relief: MapRelief | null) => void;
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
  mountainLevel: 4,
  mountainRockType: null,
  elevationDraft: null,
  hoveredTile: null,
  hoveredWorldPosition: null,
  drawPreview: { isDrawing: false, start: null, end: null },
  polygonPreviewPoints: null,
  tilesetToolMode: 'select',
  entitySnapMode: 'grid',
  showCollisionOverlay: false,
  showTilesetCollisionOverlay: false,
  showTilesetSortPivotOverlay: false,
  showTilesetNavigationCostOverlay: false,
  showNavigationCostOverlay: false,
  showTerrainOverlay: false,
  showGameView: true,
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
  setMountainRockType: (id) =>
    set((state) => {
      state.mountainRockType = id;
    }),
  setMountainLevel: (level) =>
    set((state) => {
      state.mountainLevel = Math.min(MAX_ROCK_HEIGHT / TEXELS_PER_TILE, Math.max(0, level));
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
  setElevationDraft: (relief) =>
    set((state) => {
      // A copy: the stroke keeps changing its own relief, which the store would freeze.
      state.elevationDraft = relief && structuredClone(relief);
    }),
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
