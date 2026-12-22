import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Box } from '@chakra-ui/react';
import * as THREE from 'three';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { EDITOR_CANVAS_HEX } from '../../../lib/editorColors';
import { buildMapGameMesh, surfaceHeight } from '../../../lib/mapGameMesh';
import { pickGameView } from '../../../lib/mapGamePick';
import {
  buildPlacedThings,
  disposePlaced,
  loadBakedExterior,
  placeBakedExterior,
  type BakedExterior,
} from '../../../lib/mapGamePlaced';
import { buildToolPreview } from '../../../lib/mapGamePreview';
import { buildTerrainMarks, buildTerrainToolPreview, type HeightAt } from '../../../lib/mapGameMarks';
import { waterBodyColor, waterBodyValue } from '../../../lib/waterBodies';
import { placementRefusal } from '../../../lib/buildings/mapPlacement';
import { CELLS_PER_TILE, usesGroundWeights } from '../../../lib/groundWeights';
import { projectGameLight, type GameLight } from '../../../lib/gameLight';
import { buildRockGeometry, loadRockDetails, rockMaterials, type RockGround } from '../../../lib/rockArt';
import { ROCK_GRID, rockSurface, type RockSurface } from '../../../lib/rockMesh';
import { isRockBrush } from '../../../lib/rockHeights';
import { mountainKeys } from '../../../lib/rockMountains';
import { sketchRock, type RockSketch } from '../../../lib/rockSketch';
import { RockBaker, type BakedRock } from './bakeRock';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { loadGroundPalette } from '../../../lib/groundArt';
import type { GroundPalette } from '../../../lib/groundPaint';
import { MapGroundTexture, type GroundBlock } from '../../../lib/mapGroundTexture';
import { CaptionText } from '../../common/Typography';
import type { Map as GameMap } from '../../../types/schema';
import type { MapToolInput } from './useMapTools';
import type { EditorState } from '../../../types/editor';
import type { Building } from '../../../types/building';

type WorldPoint = { x: number; y: number };

// Tools that paint the ground: a stroke stays on the height it started at.
const BRUSH_TOOLS = new Set([
  'terrain',
  'elevationBrush',
  'elevationMountain',
  'elevationFlatten',
  'elevationSetLevel',
  'elevationSmooth',
  'elevationRamp',
  'elevationLadder',
  'elevationErase',
  'waterBrush',
  'waterErase',
  'waterFlow',
  'waterFlowErase',
]);

// Tools that pick placed things: a click on a standing sprite or a building picks it, not the ground behind.
const PICKING_TOOLS = new Set([
  'select',
  'objectSelect',
  'objectDelete',
  'buildingSelect',
  'stampSelect',
  'entitySelect',
  'entityDelete',
  'linkPlace',
]);

// Tools that work in the game view; choosing any other switches to the flat view.
const GAME_VIEW_TOOLS = new Set([
  ...BRUSH_TOOLS,
  ...PICKING_TOOLS,
  'objectPlace',
  'buildingPlace',
  'stampPlace',
  'entityPlace',
  'anchorPlace',
  'triggerPlace',
  'triggerPolygon',
]);

function worksInGameView(state: Pick<EditorState, 'activeTool' | 'selectedLayerId'> & { currentMap: GameMap | null }) {
  if (state.activeTool !== 'terrain') return GAME_VIEW_TOOLS.has(state.activeTool);
  // The terrain tool paints ground weights here; on a tile layer it autotiles, which is flat-view work.
  const layer = state.currentMap?.layers.find(({ id }) => id === state.selectedLayerId);
  return !!state.currentMap && !!layer && usesGroundWeights(state.currentMap, layer);
}

/**
 * An outdoor map through the game's camera: top-down with its shear, so a point at height h shows h tiles further up
 * the screen and south faces show as walls. The surface under the cursor is picked by a ray: its tile is outlined and
 * read out, and the soft ground brush shows its reach on the ground. The left and right buttons drive the map tools
 * through `input`: they get the map position under the cursor, and a stroke stays on the height it started at so it
 * doesn't climb onto a terrace in front of it. Placed things are drawn on the ground: stamps lie on it, objects and
 * entities stand up from it, anchors and triggers are outlines on it and buildings show their baked exterior. The
 * place tools show their ghost on the hovered tile, and the select tools pick a placed thing where it is drawn. Middle
 * drag or Space + drag pans, the wheel zooms about the cursor and F fits the map.
 */
export const MapGameView: React.FC<{ input: MapToolInput }> = ({ input }) => {
  const savedMap = useEditorStore((state) => state.shownMap);
  // While a level brush stroke is held, the terrain shows the relief it leaves.
  const elevationDraft = useEditorStore((state) => state.elevationDraft);
  // A map with rock shows once the terrain palette, which holds the rock types, has loaded.
  const terrainPalette = useTerrainStore((state) => state.palette);
  const rockTypes = terrainPalette?.rockTypes;
  const latestMap = useMemo(() => {
    if (savedMap?.relief?.rockHeights && !rockTypes) return null;
    return savedMap && elevationDraft ? { ...savedMap, relief: elevationDraft } : savedMap;
  }, [savedMap, elevationDraft, rockTypes]);
  const activeTool = useEditorStore((state) => state.activeTool);
  // Finishing the rock and the ground takes too long to keep up with a brush stroke. Until no stroke has changed the
  // elevation for a moment, the view keeps both as they were last finished and draws a sketch of the changed mountains.
  const [settledMap, setSettledMap] = useState<GameMap | null>(null);
  const sketching = (activeTool === 'elevationBrush' || isRockBrush(activeTool)) && !!latestMap?.relief && settledMap?.id === latestMap.id
    && settledMap.relief !== latestMap.relief;
  const map = sketching ? settledMap : latestMap;
  // The rock brushes leave the terrain under the rock alone.
  const terrainMap = isRockBrush(activeTool) ? map : latestMap;
  useEffect(() => {
    if (sketching && elevationDraft) return;
    const timer = setTimeout(() => setSettledMap(latestMap), sketching ? ROCK_SETTLE_DELAY : 0);
    return () => clearTimeout(timer);
  }, [latestMap, sketching, elevationDraft]);
  const sketch = useMemo(
    () => (sketching && latestMap?.relief?.rockHeights && settledMap && rockTypes ? sketchRock(latestMap, settledMap, rockTypes) : null),
    [sketching, latestMap, settledMap, rockTypes],
  );
  useEffect(() => () => sketch?.geometry.dispose(), [sketch]);
  const heightAt = useCallback(
    (x: number, north: number) => (sketch ? sketch.heightAt(x, north) : terrainMap ? surfaceHeight(terrainMap, x, north) : 0),
    [sketch, terrainMap],
  );
  // Bumped while water is painted: the painted pixels are in the water layer's bitmap, not yet in the map.
  const waterPaintRevision = useEditorStore((state) => state.waterPaintRevision);
  const terrainTypes = useEditorStore((state) => state.terrainTypes);
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? DEFAULT_TILE_SIZE);
  const brushRadius = useEditorStore((state) => {
    const layer = state.currentMap?.layers.find(({ id }) => id === state.selectedLayerId);
    const groundBrush =
      state.activeTool === 'terrain' &&
      state.drawMode === 'point' &&
      !!state.selectedTerrainId &&
      !!layer &&
      !!state.currentMap &&
      usesGroundWeights(state.currentMap, layer);
    // The ground brush reaches (size + 1) / 2 tiles, as useMapTools' dabs do.
    return groundBrush ? (state.brushSize + 1) / 2 : 0;
  });
  const setHoveredTile = useEditorStore((state) => state.setHoveredTile);
  const setShowGameView = useEditorStore((state) => state.setShowGameView);
  const selectedLayerId = useEditorStore((state) => state.selectedLayerId);
  const opened = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<GameViewRenderer | null>(null);
  const [hover, setHover] = useState<WorldPoint | null>(null);
  const tilesets = useEditorStore((state) => state.tilesets);
  const objects = useEditorStore((state) => state.objects);
  const entityTypes = useEditorStore((state) => state.entityTypes);
  const sprites = useEditorStore((state) => state.loadedSprites);
  const season = useEditorStore((state) => state.previewSeason);
  const variationId = useEditorStore((state) => state.activeVariationId);
  const buildings = useEditorStore((state) => state.buildings);
  const idPrefix = useEditorStore((state) => state.project?.idPrefix);
  // Each building's bake, loaded once while the view is open: null when it has none.
  const requestedBakes = useRef(new Set<string>());
  const [bakes, setBakes] = useState<ReadonlyMap<string, BakedExterior | null>>(new Map());
  const tools = useEditorStore(
    useShallow((state) => ({
      activeTool: state.activeTool,
      selectedLayerId: state.selectedLayerId,
      selectedObjectId: state.selectedObjectId,
      paletteBuildingId: state.paletteBuildingId,
      activeTilesetId: state.activeTilesetId,
      selectedTileIndices: state.selectedTileIndices,
      selectedObjectInstanceId: state.selectedObjectInstanceId,
      selectedBuildingInstanceId: state.selectedBuildingInstanceId,
      selectedStampInstanceId: state.selectedStampInstanceId,
      selectedEntityId: state.selectedEntityId,
      selectedAnchorId: state.selectedAnchorId,
      selectedTriggerId: state.selectedTriggerId,
      drawPreview: state.drawPreview,
      polygonPreviewPoints: state.polygonPreviewPoints,
    })),
  );
  const maps = useEditorStore((state) => state.maps);
  const currentMap = useEditorStore((state) => state.currentMap);

  // Starts loading the buildings' bakes that are not loaded yet.
  const requestBakes = useCallback(
    (wanted: readonly Building[]) => {
      for (const building of wanted) {
        if (requestedBakes.current.has(building.id)) continue;
        requestedBakes.current.add(building.id);
        void loadBakedExterior(building, idPrefix).then((baked) =>
          setBakes((loaded) => new Map(loaded).set(building.id, baked)),
        );
      }
    },
    [idPrefix],
  );
  const sources = useMemo(
    () => ({ tileSize, tilesets, objects, entityTypes, sprites, season, variationId }),
    [tileSize, tilesets, objects, entityTypes, sprites, season, variationId],
  );

  const mesh = useMemo(
    () => (terrainMap ? buildMapGameMesh(terrainMap, terrainTypes, tileSize) : null),
    // The revision is read through the water bitmaps the mesh colours its water from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [terrainMap, terrainTypes, tileSize, waterPaintRevision],
  );

  useEffect(() => {
    if (!host.current) return;
    const renderer = new GameViewRenderer(host.current, setHover, input);
    view.current = renderer;
    input.pointerToWorld.current = renderer.worldAt;
    return () => {
      input.pointerToWorld.current = null;
      view.current = null;
      renderer.dispose();
      setHoveredTile(null);
    };
  }, [setHoveredTile, input]);

  // Choosing a tool that only works in the flat view switches to it; the tool shown when the view opens stays.
  useEffect(() => {
    if (opened.current && !worksInGameView(useEditorStore.getState())) setShowGameView(false);
    opened.current = true;
  }, [activeTool, selectedLayerId, setShowGameView]);

  useEffect(() => {
    if (terrainMap && mesh) view.current?.show(mesh, terrainMap, tileSize);
  }, [terrainMap, mesh, tileSize]);

  // The ground's art, painted as the game paints it, once the terrain palette and its art have loaded. Until then, or
  // where the palette cannot paint the map, the tops show flat colours.
  useEffect(() => {
    if (!terrainPalette) void useTerrainStore.getState().load();
  }, [terrainPalette]);
  const [groundPalette, setGroundPalette] = useState<GroundPalette | null>(null);
  useEffect(() => {
    if (!terrainPalette) return;
    let current = true;
    loadGroundPalette(terrainPalette).then(
      (loaded) => current && setGroundPalette(loaded),
      (error: unknown) => console.error('The game view cannot load the terrain art:', error),
    );
    return () => {
      current = false;
    };
  }, [terrainPalette]);
  const ground = useRef<MapGroundTexture | null>(null);
  // The painted ground as the rock's broad tops show it: a new value whenever it was painted again.
  const [rockGround, setRockGround] = useState<RockGround | null>(null);
  useEffect(() => {
    if (!map || !groundPalette || sketching) return;
    if (ground.current?.width !== map.width || ground.current.height !== map.height) {
      ground.current?.dispose();
      ground.current = new MapGroundTexture(map.width, map.height);
    }
    try {
      const { texture } = ground.current;
      const painted = ground.current.update(map, groundPalette, tileSize);
      if (painted) {
        // The rock shows the ground on its broad tops and at its foot, so ground painted elsewhere leaves its bake alone.
        const surface = rockSurface(map);
        const shown = !!surface && rockNear(surface, painted);
        setRockGround((known) => known?.texture === texture && !shown ? known : { texture, width: map.width, height: map.height });
      }
      view.current?.showGround(texture);
    } catch (error) {
      console.error('The game view cannot paint the ground:', error);
      view.current?.showGround(null);
      setRockGround(null);
    }
    // The revision is read through the water bitmaps the ground's water comes from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, groundPalette, tileSize, waterPaintRevision, sketching]);
  useEffect(() => {
    if (!sketching || !terrainMap?.relief || !mesh || !ground.current) return;
    if (ground.current.sketchCoast(terrainMap.relief.levels, mesh.groundColors)) view.current?.showGround(ground.current.texture);
  }, [sketching, terrainMap, mesh]);
  useEffect(() => () => ground.current?.dispose(), []);

  // The rock: each mountain drawn live once it changed, then baked when nothing has changed for a moment and no stroke is
  // held. A mountain keeps its bake as long as nothing it is made from changes.
  const project = useEditorStore((state) => state.project);
  const light = useMemo(() => projectGameLight(project), [project]);
  // The same surface while only other things on the map change, so the rock is not built and baked again for them.
  const surface = map && rockSurface(map);
  const rock = useMemo(() => surface && new MountainParts(surface, mountainKeys(surface, light, rockGround)), [surface, light, rockGround]);
  useEffect(() => () => rock?.dispose(), [rock]);
  const [rockDetails, setRockDetails] = useState<{ sprites: string; textures: THREE.Texture[] } | null>(null);
  useEffect(() => {
    if (!rock) return;
    let current = true;
    loadRockDetails(rock.surface.types).then(
      (textures) => current && setRockDetails({ sprites: detailSprites(rock.surface), textures }),
      (error: unknown) => console.error('The game view cannot load the rock art:', error),
    );
    return () => {
      current = false;
    };
  }, [rock]);
  const [baked, setBaked] = useState<ReadonlyMap<string, BakedRock>>(new Map());
  const latestBaked = useRef(baked);
  const baker = useMemo(() => new RockBaker(), []);
  useEffect(() => {
    if (!rock || elevationDraft || sketching) return;
    let current = true;
    const bakeChanged = async () => {
      for (let mountain = 1; mountain < rock.keys.length; mountain++) {
        if (latestBaked.current.has(rock.keys[mountain])) continue;
        const result = await baker.bake(rock.geometry(mountain), rock.surface, light, rockGround, mountain);
        if (!current) return disposeBakedRock(result);
        const kept = [...latestBaked.current].filter(([key]) => rock.keys.includes(key));
        latestBaked.current = new Map([...kept, [rock.keys[mountain], result]]);
        setBaked(latestBaked.current);
        // Lets the editor draw and take input between two mountains.
        await new Promise((resolve) => setTimeout(resolve));
        if (!current) return;
      }
    };
    const timer = setTimeout(() => {
      bakeChanged().catch((error: unknown) => console.error('The game view cannot finish the rock:', error));
    }, ROCK_BAKE_DELAY);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [rock, elevationDraft, sketching, light, rockGround, baker]);
  useEffect(() => {
    const details = rock && rockDetails?.sprites === detailSprites(rock.surface) ? rockDetails.textures : null;
    view.current?.showRock(rock, details, baked, light, rockGround);
  }, [rock, rockDetails, baked, light, rockGround]);
  // The bakes no longer shown.
  useEffect(() => () => {
    for (const [key, bake] of baked) if (latestBaked.current.get(key) !== bake) disposeBakedRock(bake);
  }, [baked]);
  useEffect(() => () => {
    for (const bake of latestBaked.current.values()) disposeBakedRock(bake);
    baker.dispose();
  }, [baker]);
  useEffect(() => view.current?.showSketch(sketch), [sketch]);

  // The bakes go with the view.
  const shownBakes = useRef(bakes);
  shownBakes.current = bakes;
  useEffect(
    () => () => {
      for (const baked of shownBakes.current.values()) {
        baked?.geometry.dispose();
        baked?.texture.dispose();
      }
    },
    [],
  );

  const keptGeometries = useMemo(
    () => new Set([...bakes.values()].flatMap((baked) => (baked ? [baked.geometry] : []))),
    [bakes],
  );

  useEffect(() => {
    if (!map) return;
    const placed = map.layers
      .filter((layer) => layer.kind === 'building' && layer.visible !== false)
      .flatMap((layer) => layer.buildings ?? [])
      .flatMap((instance) => {
        const building = buildings.find(({ id }) => id === instance.buildingId);
        return building ? [{ instance, building }] : [];
      });
    requestBakes(placed.map(({ building }) => building));
    // A building whose bake is still loading shows once it has loaded.
    const unbaked = placed.filter(({ building }) => bakes.get(building.id) === null).map(({ building }) => building);
    const group = buildPlacedThings(map, sources, unbaked);
    group.add(buildTerrainMarks(map, tileSize));
    for (const { instance, building } of placed) {
      const baked = bakes.get(building.id);
      if (baked) group.add(placeBakedExterior(map, baked, building, instance));
    }
    view.current?.setPlaced(group, keptGeometries);
  }, [map, sources, buildings, bakes, keptGeometries, requestBakes, tileSize]);

  const hoveredTile = hover ? { x: Math.floor(hover.x / tileSize), y: Math.floor(hover.y / tileSize) } : null;
  const hoveredX = hoveredTile?.x;
  const hoveredY = hoveredTile?.y;
  useEffect(() => {
    if (!map) return;
    const tile = hoveredX === undefined || hoveredY === undefined ? null : { x: hoveredX, y: hoveredY };
    const building = buildings.find(({ id }) => id === tools.paletteBuildingId);
    if (tools.activeTool === 'buildingPlace' && building) requestBakes([building]);
    const buildingRefused =
      !!building && !!currentMap && (!!variationId || !!placementRefusal(maps, currentMap, building));
    const preview = buildToolPreview(map, sources, buildings, bakes, { ...tools, hoveredTile: tile, buildingRefused });
    view.current?.setPreview(preview, keptGeometries);
  }, [map, sources, buildings, bakes, keptGeometries, tools, hoveredX, hoveredY, maps, currentMap, variationId, requestBakes]);

  const terrainTools = useEditorStore(
    useShallow((state) => {
      const layer = state.currentMap?.layers.find(({ id }) => id === state.selectedLayerId);
      const bodyValue = waterBodyValue(layer?.waterBodies, state.selectedWaterBodyId);
      return {
        activeTool: state.activeTool,
        editingElevation: layer?.kind === 'elevation' && layer.visible !== false && !layer.locked,
        elevationRadius: state.elevationRadius,
        elevationRampDirection: state.elevationRampDirection,
        hoveredPoint: isRockBrush(state.activeTool) ? state.hoveredWorldPosition : null,
        mountainRadius: state.mountainRadius,
        mountainHardness: state.mountainHardness,
        waterCursor: state.waterCursor,
        waterBrushRadius: state.waterBrushRadius,
        waterFlowStrokeWidth: state.waterFlowStrokeWidth,
        waterBrushColor: bodyValue > 0 ? waterBodyColor(bodyValue - 1) : 0xffffff,
        waterStrokePreview: state.waterStrokePreview,
      };
    }),
  );
  useEffect(() => {
    if (!terrainMap) return;
    const tile = hoveredX === undefined || hoveredY === undefined ? null : { x: hoveredX, y: hoveredY };
    view.current?.setTerrainPreview(buildTerrainToolPreview(terrainMap, { ...terrainTools, hoveredTile: tile }, tileSize, heightAt));
  }, [terrainMap, terrainTools, hoveredX, hoveredY, tileSize, heightAt]);

  useEffect(() => {
    setHoveredTile(hover ? { x: Math.floor(hover.x / tileSize), y: Math.floor(hover.y / tileSize) } : null);
    if (!terrainMap) return;
    const lines = hover ? [tileOutline(terrainMap, hover, tileSize, heightAt)] : [];
    if (hover && brushRadius > 0) lines.push(brushRing(terrainMap, hover, tileSize, brushRadius, heightAt));
    view.current?.setOverlay(lines);
  }, [terrainMap, hover, tileSize, brushRadius, setHoveredTile, heightAt]);

  const readout = terrainMap && hover ? describePoint(terrainMap, hover, tileSize, terrainTypes) : '';
  return (
    <Box position="absolute" inset={0}>
      <Box ref={host} position="absolute" inset={0} bg="editorCanvasBg" aria-label="Game view" />
      {readout && (
        <CaptionText
          position="absolute"
          left={2}
          bottom={2}
          px={2}
          py={1}
          borderRadius="md"
          bg="blackAlpha.700"
          fontSize="xs"
          color="gray.100"
          pointerEvents="none"
        >
          {readout}
        </CaptionText>
      )}
    </Box>
  );
};

const OVERLAY_LIFT = 0.02;

/** A point of the overlay on the drawn surface, from a map point in tiles from the south-west. */
function onSurface(heightAt: HeightAt, x: number, north: number) {
  return new THREE.Vector3(x, heightAt(x, north) + OVERLAY_LIFT, -north);
}

/** The hovered tile's edges on its top, a cell at a time so ramps bend them. */
function tileOutline(map: GameMap, hover: WorldPoint, tileSize: number, heightAt: HeightAt) {
  const x = Math.floor(hover.x / tileSize);
  const north = map.height - 1 - Math.floor(hover.y / tileSize);
  // Just inside the tile, so an edge on a wall stays on this tile's top.
  const inset = 1e-3;
  const corners: [number, number][] = [[inset, inset], [1 - inset, inset], [1 - inset, 1 - inset], [inset, 1 - inset]];
  const points: THREE.Vector3[] = [];
  corners.forEach(([x0, y0], index) => {
    const [x1, y1] = corners[(index + 1) % 4];
    for (let step = 0; step < CELLS_PER_TILE; step++) {
      const t = step / CELLS_PER_TILE;
      points.push(onSurface(heightAt, x + x0 + (x1 - x0) * t, north + y0 + (y1 - y0) * t));
    }
  });
  return points;
}

/** The ground brush's reach as a ring lying on the ground, climbing walls where it crosses them. */
function brushRing(map: GameMap, hover: WorldPoint, tileSize: number, radius: number, heightAt: HeightAt) {
  const centreX = hover.x / tileSize;
  const centreNorth = map.height - hover.y / tileSize;
  const steps = Math.max(32, Math.ceil(radius * 2 * Math.PI * CELLS_PER_TILE));
  return Array.from({ length: steps }, (_, step) => {
    const angle = (step / steps) * 2 * Math.PI;
    return onSurface(heightAt, centreX + Math.cos(angle) * radius, centreNorth + Math.sin(angle) * radius);
  });
}

/** Tile, height and ground under the cursor for the readout. */
function describePoint(
  map: GameMap,
  hover: WorldPoint,
  tileSize: number,
  terrainTypes: readonly { id: string; displayName: string }[],
) {
  const x = Math.floor(hover.x / tileSize);
  const y = Math.floor(hover.y / tileSize);
  const level = map.relief?.levels[(map.height - 1 - y) * map.width + x] ?? 0;
  const parts = [`Tile ${x}, ${y}`, level < 0 ? `Depth ${-level}` : `Level ${level}`];
  const ground = map.layers.find((layer) => usesGroundWeights(map, layer));
  if (ground?.groundWeights && level >= 0) {
    const cellSize = tileSize / CELLS_PER_TILE;
    const cell = Math.floor(hover.y / cellSize) * map.width * CELLS_PER_TILE + Math.floor(hover.x / cellSize);
    let heaviest: { terrainId: string; weight: number } | null = null;
    for (const { terrainId, weights } of ground.groundWeights.materials)
      if (weights[cell] > (heaviest?.weight ?? 0)) heaviest = { terrainId, weight: weights[cell] };
    if (heaviest) {
      const { terrainId } = heaviest;
      parts.push(terrainTypes.find(({ id }) => id === terrainId)?.displayName ?? terrainId);
    }
  }
  return parts.join(' · ');
}

/** Whether rock stands on the block of tiles or within two tiles of it. */
function rockNear({ rock, columns, rows }: RockSurface, [x, y, width, height]: GroundBlock) {
  for (let row = Math.max(0, (y - 2) * ROCK_GRID); row <= Math.min(rows - 1, (y + height + 2) * ROCK_GRID); row++)
    for (let column = Math.max(0, (x - 2) * ROCK_GRID); column <= Math.min(columns - 1, (x + width + 2) * ROCK_GRID); column++)
      if (rock[row * columns + column]) return true;
  return false;
}

/** The rock types' detail sprites, which the loaded textures are in the order of. */
function detailSprites({ types }: RockSurface) {
  return types.map(({ detail }) => detail).join('\n');
}

/** A finished rock surface's mountains, each with its key (`mountainKeys`) and, once asked for, its geometry. */
class MountainParts {
  private readonly geometries = new Map<number, THREE.BufferGeometry>();

  constructor(readonly surface: RockSurface, readonly keys: readonly string[]) {}

  geometry(mountain: number) {
    const geometry = this.geometries.get(mountain) ?? buildRockGeometry(this.surface, mountain);
    this.geometries.set(mountain, geometry);
    return geometry;
  }

  dispose() {
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
  }
}

/** How long the sketch stays after the last stroke before the rock and the ground are finished, in milliseconds. */
const ROCK_SETTLE_DELAY = 800;
/** How long the rock waits after its last change before it bakes, in milliseconds. */
const ROCK_BAKE_DELAY = 300;

function disposeBakedRock({ geometry, texture }: BakedRock) {
  geometry.dispose();
  texture.dispose();
}

/** The three.js side of the game view: one terrain mesh, its rock, the overlay lines, the game camera, panning and zooming. */
class GameViewRenderer {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: false });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  /** Tops and walls in flat colours; the tops show the painted ground once it is given (`showGround`). */
  private readonly flatMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private groundMaterial: THREE.MeshBasicMaterial | null = null;
  private readonly terrain = new THREE.Mesh(new THREE.BufferGeometry(), [this.flatMaterial, this.flatMaterial]);
  private readonly overlay = new THREE.Group();
  /** The mountains shown, a child of the terrain so they pick as ground. */
  private readonly rock = new THREE.Group();
  /** Each mountain's meshes, by its number: its baked one, or one per rock type while it is drawn live. */
  private mountains: THREE.Mesh[][] = [];
  private bakedMaterials = new Map<BakedRock, THREE.Material>();
  /** The materials mountains were last drawn live with, and what they were made from. */
  private live: { from: unknown[]; materials: THREE.Material[] } | null = null;
  /** The mountains an elevation brush changed, drawn in place of the finished ones. */
  private sketch: RockSketch | null = null;
  private readonly sketchMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.flatMaterial);
  private placed = new THREE.Group();
  private preview = new THREE.Group();
  private terrainPreview = new THREE.Group();
  private keptGeometries: ReadonlySet<THREE.BufferGeometry> = new Set();
  private previewKept: ReadonlySet<THREE.BufferGeometry> = new Set();
  /** Whether a tool's press is held. */
  private toolHeld = false;
  /**
   * Whether a press is being handed to the tool: only then do the select tools pick placed things. Hover and drags pick
   * the ground, so a dragged thing follows the ground under the cursor.
   */
  private pressing = false;
  private readonly overlayMaterial = new THREE.LineBasicMaterial({ color: 0xffffff });
  private readonly resize: ResizeObserver;
  /** The screen point at the view's centre, in tiles: across, and up the screen (north plus height). */
  private focus = new THREE.Vector2();
  private pixelsPerTile = DEFAULT_TILE_SIZE;
  private map: GameMap | null = null;
  private tileSize = DEFAULT_TILE_SIZE;
  /** Whether the view still shows the map fitted: until a pan or zoom, resizing fits it again. */
  private fitted = true;
  private depthOffset = 100;
  private drag: { x: number; y: number } | null = null;
  /** The height a tool stroke started at, in tiles; the stroke stays on it. */
  private strokeHeight: number | null = null;
  private spaceHeld = false;
  private lastPointer: { x: number; y: number } | null = null;

  constructor(
    private readonly host: HTMLDivElement,
    private readonly onHover: (point: WorldPoint | null) => void,
    private readonly input: MapToolInput,
  ) {
    const canvas = this.renderer.domElement;
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(EDITOR_CANVAS_HEX);
    host.appendChild(canvas);
    this.setCursor();
    this.terrain.add(this.rock);
    this.scene.add(this.terrain, this.placed, this.preview, this.terrainPreview, this.overlay);
    this.camera.matrixWorldAutoUpdate = false;
    this.resize = new ResizeObserver(() => {
      if (this.fitted) this.fit();
      this.render();
    });
    this.resize.observe(host);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.preventMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  show(mesh: ReturnType<typeof buildMapGameMesh>, map: GameMap, tileSize: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.addGroup(0, mesh.topIndices, 0);
    geometry.addGroup(mesh.topIndices, mesh.indices.length - mesh.topIndices, 1);
    this.terrain.geometry.dispose();
    this.terrain.geometry = geometry;
    // Depth runs along north and down; keep the whole map between the camera's near and far planes.
    this.depthOffset = map.height + 40;
    const opened = this.map?.id !== map.id;
    this.map = map;
    this.tileSize = tileSize;
    if (opened) {
      this.fitted = true;
      this.fit();
    }
    this.render();
  }

  /** Shows the painted ground on the tops, or flat colours without it. The texture stays the caller's. */
  showGround(texture: THREE.Texture | null) {
    if (this.groundMaterial?.map !== texture) {
      this.groundMaterial?.dispose();
      this.groundMaterial = texture ? new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }) : null;
    }
    this.terrain.material = [this.groundMaterial ?? this.flatMaterial, this.flatMaterial];
    this.render();
  }

  /**
   * Shows each of the rock's mountains: baked where its bake is ready, else, once the `details` are loaded, drawn live
   * with its rock types' art, its broad tops on `ground`, and the game's face light. The geometries and textures stay
   * the caller's.
   */
  showRock(
    rock: MountainParts | null,
    details: THREE.Texture[] | null,
    baked: ReadonlyMap<string, BakedRock>,
    light: GameLight,
    ground: RockGround | null,
  ) {
    const retired: THREE.Material[] = [];
    const liveMaterials = (surface: RockSurface, textures: THREE.Texture[]) => {
      const from = [surface, textures, light, ground];
      if (this.live?.from.every((part, i) => part === from[i])) return this.live.materials;
      retired.push(...(this.live?.materials ?? []));
      this.live = { from, materials: rockMaterials(surface, textures, light, ground) };
      return this.live.materials;
    };
    const bakedMaterials = new Map<BakedRock, THREE.Material>();
    this.mountains = (rock?.keys ?? []).map((key, mountain) => {
      if (!key) return [];
      const bake = baked.get(key);
      if (!bake) return details ? liveMaterials(rock!.surface, details).map((material) => new THREE.Mesh(rock!.geometry(mountain), material)) : [];
      const material = this.bakedMaterials.get(bake) ?? new THREE.MeshBasicMaterial({ map: bake.texture, alphaTest: 0.5,
        side: THREE.DoubleSide,
        // Drawn a little towards the camera, so the silhouette's faces at the rock's foot are not lost in the ground.
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
      bakedMaterials.set(bake, material);
      return [new THREE.Mesh(bake.geometry, material)];
    });
    for (const [bake, material] of this.bakedMaterials) if (!bakedMaterials.has(bake)) retired.push(material);
    this.bakedMaterials = bakedMaterials;
    this.placeMountains();
    this.render();
    // Only once the new rock is drawn: the graphics card drops a shader nothing uses and takes long to prepare it again.
    // For the same reason the last live materials are kept while every mountain is baked.
    for (const material of retired) material.dispose();
  }

  /** Shows a sketch in place of the mountains it replaces, and picks it as ground; null shows the whole rock. The geometry stays the caller's. */
  showSketch(sketch: RockSketch | null) {
    this.sketch = sketch;
    this.terrain.remove(this.sketchMesh);
    if (sketch) {
      this.sketchMesh.geometry = sketch.geometry;
      this.terrain.add(this.sketchMesh);
    }
    this.placeMountains();
    this.render();
  }

  /** Puts every mountain in the view but those the sketch replaces. */
  private placeMountains() {
    const replaced = this.sketch?.finished?.replaced;
    this.rock.clear();
    this.mountains.forEach((meshes, mountain) => {
      if (meshes.length && !replaced?.has(mountain)) this.rock.add(...meshes);
    });
  }

  /** Replaces the overlay lines, each a closed loop of points in the mesh's space. */
  setOverlay(loops: THREE.Vector3[][]) {
    for (const line of this.overlay.children as THREE.LineLoop[]) line.geometry.dispose();
    this.overlay.clear();
    for (const points of loops)
      this.overlay.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), this.overlayMaterial));
    this.render();
  }

  /** Replaces the placed things; `kept` are geometries the caller reuses, left undisposed. */
  setPlaced(group: THREE.Group, kept: ReadonlySet<THREE.BufferGeometry>) {
    this.scene.remove(this.placed);
    disposePlaced(this.placed, this.keptGeometries);
    this.placed = group;
    this.keptGeometries = kept;
    this.scene.add(group);
    this.render();
  }

  /** Replaces the tools' ghosts, selection outlines and drafts; `kept` as for `setPlaced`. */
  setPreview(group: THREE.Group, kept: ReadonlySet<THREE.BufferGeometry>) {
    this.scene.remove(this.preview);
    disposePlaced(this.preview, this.previewKept);
    this.preview = group;
    this.previewKept = kept;
    this.scene.add(group);
    this.render();
  }

  /** Replaces the elevation and water tools' previews. */
  setTerrainPreview(group: THREE.Group) {
    this.scene.remove(this.terrainPreview);
    disposePlaced(this.terrainPreview, new Set());
    this.terrainPreview = group;
    this.scene.add(group);
    this.render();
  }

  dispose() {
    this.resize.disconnect();
    disposePlaced(this.terrainPreview, new Set());
    disposePlaced(this.placed, this.keptGeometries);
    disposePlaced(this.preview, this.previewKept);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointerleave', this.onPointerLeave);
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('contextmenu', this.preventMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    for (const line of this.overlay.children as THREE.LineLoop[]) line.geometry.dispose();
    this.overlayMaterial.dispose();
    for (const material of [...this.bakedMaterials.values(), ...(this.live?.materials ?? [])]) material.dispose();
    this.terrain.geometry.dispose();
    this.flatMaterial.dispose();
    this.groundMaterial?.dispose();
    this.renderer.dispose();
    canvas.remove();
  }

  /** Shows the whole map, from the sea's edge to its highest top, at the largest whole zoom step that fits. */
  private fit() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!this.map || width === 0 || height === 0) return;
    const top = Math.max(0, ...(this.map.relief?.levels ?? [0]));
    const screenHeight = this.map.height + top;
    const step = this.tileSize / 4;
    const fits = Math.min(width / this.map.width, height / screenHeight);
    this.pixelsPerTile = Math.max(step, Math.floor(fits / step) * step);
    this.focus.set(this.map.width / 2, screenHeight / 2);
  }

  private render() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    const halfWidth = width / (2 * this.pixelsPerTile);
    const halfHeight = height / (2 * this.pixelsPerTile);
    Object.assign(this.camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
    this.camera.near = 0;
    this.camera.far = 2 * this.depthOffset;
    this.camera.updateProjectionMatrix();
    // The game's view: across stays across, up the screen is north plus height, depth runs along north and down.
    const { x, y } = this.focus;
    this.camera.matrixWorldInverse.set(1, 0, 0, -x, 0, 1, -1, -y, 0, 1, 1, -this.depthOffset, 0, 0, 0, 1);
    this.camera.matrixWorld.copy(this.camera.matrixWorldInverse).invert();
    this.renderer.render(this.scene, this.camera);
  }

  /** The screen point under a pointer, in tiles: across, and up the screen. */
  private screenPoint(clientX: number, clientY: number) {
    const bounds = this.renderer.domElement.getBoundingClientRect();
    return {
      x: this.focus.x + (clientX - bounds.left - bounds.width / 2) / this.pixelsPerTile,
      y: this.focus.y + (bounds.height / 2 - (clientY - bounds.top)) / this.pixelsPerTile,
    };
  }

  /**
   * The map position under a pointer as the flat view's world position: the surface the cursor shows, or during a
   * stroke the point at the stroke's height.
   */
  worldAt = (clientX: number, clientY: number): WorldPoint | null => {
    const map = this.map;
    if (!map) return null;
    const screen = this.screenPoint(clientX, clientY);
    if (this.strokeHeight === null) {
      const picksPlaced = this.pressing && PICKING_TOOLS.has(useEditorStore.getState().activeTool);
      return pickGameView(this.terrain, screen, map, this.tileSize, picksPlaced ? this.placed : undefined);
    }
    const north = screen.y - this.strokeHeight;
    if (screen.x < 0 || screen.x >= map.width || north < 0 || north >= map.height) return null;
    return { x: screen.x * this.tileSize, y: (map.height - north) * this.tileSize };
  };

  private pick(clientX: number, clientY: number) {
    return this.worldAt(clientX, clientY);
  }

  private setCursor() {
    this.renderer.domElement.style.cursor = this.drag ? 'grabbing' : this.spaceHeld ? 'grab' : 'crosshair';
  }

  private onPointerDown = (event: PointerEvent) => {
    this.renderer.domElement.setPointerCapture(event.pointerId);
    // The middle button pans, and so does the left with Space held; the left and right buttons are the tools'.
    if (event.button === 1 || (event.button === 0 && this.spaceHeld)) {
      event.preventDefault();
      this.drag = { x: event.clientX, y: event.clientY };
      this.setCursor();
      return;
    }
    this.pressing = true;
    try {
      const start = this.map && this.worldAt(event.clientX, event.clientY);
      if (!start || !this.map) return;
      if (BRUSH_TOOLS.has(useEditorStore.getState().activeTool)) {
        const [x, north] = [start.x / this.tileSize, this.map.height - start.y / this.tileSize];
        this.strokeHeight = this.sketch ? this.sketch.heightAt(x, north) : surfaceHeight(this.map, x, north);
      }
      this.input.down(event);
      this.toolHeld = true;
    } finally {
      this.pressing = false;
    }
  };

  private onPointerMove = (event: PointerEvent) => {
    this.lastPointer = { x: event.clientX, y: event.clientY };
    if (this.drag) {
      this.fitted = false;
      this.focus.x -= (event.clientX - this.drag.x) / this.pixelsPerTile;
      this.focus.y += (event.clientY - this.drag.y) / this.pixelsPerTile;
      this.drag = { x: event.clientX, y: event.clientY };
      this.render();
    } else this.input.move(event);
    this.onHover(this.pick(event.clientX, event.clientY));
  };

  private onPointerUp = (event: PointerEvent) => {
    this.renderer.domElement.releasePointerCapture(event.pointerId);
    if (this.drag) {
      this.drag = null;
      this.setCursor();
      return;
    }
    if (!this.toolHeld) return;
    this.input.up(event);
    this.toolHeld = false;
    this.strokeHeight = null;
    this.onHover(this.pick(event.clientX, event.clientY));
  };

  private onPointerLeave = () => {
    this.lastPointer = null;
    if (!this.drag) this.onHover(null);
  };

  /** Zooms in whole steps of a quarter tile about the point under the pointer. */
  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const bounds = this.renderer.domElement.getBoundingClientRect();
    const offset = new THREE.Vector2(
      event.clientX - bounds.left - bounds.width / 2,
      bounds.height / 2 - (event.clientY - bounds.top),
    );
    const before = this.pixelsPerTile;
    const step = this.tileSize / 4;
    this.fitted = false;
    this.pixelsPerTile = THREE.MathUtils.clamp(before + (event.deltaY < 0 ? step : -step), step, this.tileSize * 8);
    this.focus.addScaledVector(offset, 1 / before - 1 / this.pixelsPerTile);
    this.render();
    this.onHover(this.pick(event.clientX, event.clientY));
  };

  private onKeyDown = (event: KeyboardEvent) => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    if (event.code === 'Space') {
      // Keep Space from scrolling or pressing a focused button while it pans.
      event.preventDefault();
      this.spaceHeld = true;
      this.setCursor();
    } else if (event.code === 'KeyF' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.fitted = true;
      this.fit();
      this.render();
      if (this.lastPointer) this.onHover(this.pick(this.lastPointer.x, this.lastPointer.y));
    }
  };

  private onKeyUp = (event: KeyboardEvent) => {
    if (event.code !== 'Space') return;
    this.spaceHeld = false;
    this.setCursor();
  };

  private preventMenu = (event: Event) => event.preventDefault();
}
