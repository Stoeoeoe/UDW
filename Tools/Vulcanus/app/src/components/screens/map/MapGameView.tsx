import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Box, HStack, Spinner, Text } from '@chakra-ui/react';
import * as THREE from 'three';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { EDITOR_CANVAS_HEX } from '../../../lib/editorColors';
import { surfaceHeight, type MapGameMesh } from '../../../lib/mapGameMesh';
import { MapGameChunks } from '../../../lib/mapGameChunks';
import { CliffSquares, type CliffRocks } from '../../../lib/cliffArt';
import { defaultCliffType } from '../../../lib/cliffTypes';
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
import { buildRockGeometry, loadRockDetails, disposeRockMaterials, rockMaterials, rockTypeGeometry, type RockGround, type RockVegetation } from '../../../lib/rockArt';
import { buildRockPieceGeometry, buildRockPieces, createRockPieceMaterial, ROCK_PIECE_DEFAULTS, type BuiltRockPiece } from '../../../lib/rockPieces';
import { ROCK_GRID, SEA_TOP, type RockSurface } from '../../../lib/rockMesh';
import { prepareRockSurface, rockSurface } from '../../../lib/rockSurfaces';
import type { RockType } from '../../../lib/rockTypes';
import { isRockBrush, TEXELS_PER_TILE } from '../../../lib/rockHeights';
import { mountainKeys, mountainShapes, pieceKeys, pieceShape, type RockShape } from '../../../lib/rockMountains';
import { sketchRock, type RockSketch } from '../../../lib/rockSketch';
import { BackgroundRockBaker } from './backgroundRockBaker';
import { compileRockShaders, type BakedRock } from './bakeRock';
import { readSavedRock, saveGround, saveRock, takeSavedGround } from './savedPaint';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { loadCliffRocks, loadGroundPalette } from '../../../lib/groundArt';
import type { GroundPalette } from '../../../lib/groundPaint';
import { MapGroundTexture, type GroundBlock } from '../../../lib/mapGroundTexture';
import { ZoomControls } from '../../common/ZoomControls';
import { getWaterBitmap } from '../../../lib/waterMaskCache';
import { isOutdoorMap } from '../../../lib/outdoorMap';
import { paintableGround, type GroundMaterial } from '../../../lib/terrainPalette';
import { isRoadPath, newRoadSurface } from './outdoor/outdoorModes';
import { computeOutdoorWalkability } from './outdoor/walkability';
import { tileLevels } from '../../../lib/reliefCells';
import type { Map as GameMap, Path, RockPiece } from '../../../types/schema';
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
  'elevationVegetation',
  'elevationRamp',
  'elevationLadder',
  'elevationLedge',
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
  'elevationPiece',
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
    if ((savedMap?.relief?.rockHeights || savedMap?.relief?.rockPieces?.length) && !rockTypes) return null;
    return savedMap && elevationDraft ? { ...savedMap, relief: elevationDraft } : savedMap;
  }, [savedMap, elevationDraft, rockTypes]);
  const activeTool = useEditorStore((state) => state.activeTool);
  // Finishing the rock and the ground takes too long to keep up with a brush stroke. Until no stroke has changed the
  // elevation for a moment, the view keeps both as they were last finished and draws a sketch of the changed mountains.
  const [settledMap, setSettledMap] = useState<GameMap | null>(null);
  const shapingRock = isRockBrush(activeTool) && activeTool !== 'elevationVegetation';
  const sketches = activeTool === 'elevationBrush' || shapingRock;
  const sketching = sketches && !!latestMap?.relief && settledMap?.id === latestMap.id
    && settledMap.relief !== latestMap.relief;
  const map = sketching ? settledMap : latestMap;
  // The rock brushes leave the terrain under the rock alone.
  const terrainMap = shapingRock ? map : latestMap;
  // Whether the graphics card is ready to draw rock; preparing it takes seconds after the view opens. A changed mountain
  // stays a sketch until then.
  const [rockShadersReady, setRockShadersReady] = useState(false);
  useEffect(() => {
    if (sketching && (elevationDraft || !rockShadersReady)) return;
    let current = true;
    const rested = new Promise((resolve) => setTimeout(resolve, sketching ? ROCK_SETTLE_DELAY : 0));
    // The rock is built in the background meanwhile, as that takes long enough to notice.
    const built = sketching && latestMap && prepareRockSurface(latestMap)
      .catch((error: unknown) => console.error('The game view cannot build the rock:', error));
    void Promise.all([rested, built]).then(() => current && setSettledMap(latestMap));
    return () => {
      current = false;
    };
  }, [latestMap, sketching, elevationDraft, rockShadersReady]);
  const sketch = useMemo(
    () => (sketching && shapingRock && latestMap?.relief?.rockHeights && settledMap && rockTypes ? sketchRock(latestMap, settledMap, rockTypes) : null),
    [sketching, shapingRock, latestMap, settledMap, rockTypes],
  );
  useEffect(() => () => sketch?.geometry.dispose(), [sketch]);
  const heightAt = useCallback(
    // The rock is as last finished while levels are drawn under it.
    (x: number, north: number) => (sketch ? sketch.heightAt(x, north) : terrainMap ? surfaceHeight(terrainMap, x, north, map ?? terrainMap) : 0),
    [sketch, terrainMap, map],
  );
  // Bumped while water is painted: the painted pixels are in the water layer's bitmap, not yet in the map.
  const waterPaintRevision = useEditorStore((state) => state.waterPaintRevision);
  const terrainTypes = useEditorStore((state) => state.terrainTypes);
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? DEFAULT_TILE_SIZE);
  const brushRadius = useEditorStore((state) => {
    if (
      state.outdoorMode === 'place' &&
      state.outdoorPlaceTab === 'objects' &&
      state.outdoorScatterEnabled &&
      state.selectedObjectId
    ) {
      return state.outdoorScatterRadius;
    }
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
  const outdoorXRay = useEditorStore((state) => state.outdoorXRay);
  const outdoorContours = useEditorStore((state) => state.outdoorContours);
  const outdoorWalkability = useEditorStore((state) => state.outdoorWalkability);
  const outdoorMode = useEditorStore((state) => state.outdoorMode);
  const outdoorScatterEnabled = useEditorStore((state) => state.outdoorScatterEnabled);
  const entitySnapMode = useEditorStore((state) => state.entitySnapMode);
  const selectedRoadId = useEditorStore((state) => state.selectedRoadId);
  const outdoorGameZoom = useEditorStore((state) => state.outdoorGameZoom);
  const setOutdoorGameZoom = useEditorStore((state) => state.setOutdoorGameZoom);
  const setOutdoorStatusReadout = useEditorStore((state) => state.setOutdoorStatusReadout);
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

  // The rock the cliffs are drawn as; a map and palette that name none keep plain walls.
  const defaultRock = defaultCliffType(terrainMap?.relief, terrainPalette);
  const cliffType = rockTypes?.find(({ id }) => id === defaultRock);
  const biomes = useEditorStore((state) => state.biomes);
  const seaColor = useMemo<readonly number[] | undefined>(() => {
    const profile = terrainMap?.metadata?.oceanProfile;
    if (typeof profile !== 'string' || !profile) return undefined;
    const hex = biomes.find((biome) => biome.oceanProfile === profile)?.oceanColor;
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
    return [
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255,
    ];
  }, [terrainMap?.metadata?.oceanProfile, biomes]);
  // Once the tops show the painted ground, the mesh's flat colours do not matter and ground painting leaves it alone.
  const groundArt = useRef(false);
  const chunks = useMemo(() => new MapGameChunks(), []);
  const meshes = useMemo(
    () => (terrainMap ? chunks.update(terrainMap, terrainTypes, tileSize, cliffType?.ramp[0], waterPaintRevision, groundArt.current, seaColor) : null),
    // The revision is read through the water bitmaps the mesh colours its water from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chunks, terrainMap, terrainTypes, tileSize, cliffType, waterPaintRevision, seaColor],
  );

  useEffect(() => {
    if (!host.current) return;
    const renderer = new GameViewRenderer(host.current, setHover, input);
    view.current = renderer;
    void renderer.rockShaders.then(() => view.current === renderer && setRockShadersReady(true));
    input.pointerToWorld.current = renderer.worldAt;
    return () => {
      input.pointerToWorld.current = null;
      view.current = null;
      setRockShadersReady(false);
      renderer.dispose();
      setHoveredTile(null);
    };
  }, [setHoveredTile, input]);

  // The cliffs show once their rocks' detail sprites are loaded.
  const [cliffRocks, setCliffRocks] = useState<CliffRocks | null>(null);
  useEffect(() => {
    if (!cliffType) return setCliffRocks(null);
    let current = true;
    loadCliffRocks(rockTypes!, cliffType.id).then(
      (rocks) => {
        if (current) setCliffRocks(rocks);
      },
      (error: unknown) => console.error('The game view cannot load the cliff art:', error),
    );
    return () => {
      current = false;
    };
  }, [cliffType, rockTypes]);
  const cliffs = useMemo(() => new CliffSquares(), []);
  const stroking = !!elevationDraft;
  useEffect(() => () => cliffs.dispose(), [cliffs]);
  useEffect(() => {
    const relief = terrainMap?.relief;
    if (!relief || !cliffRocks) return view.current?.showCliffs([]);
    // While a stroke is held the art may trail the ground by a few frames, so that the stroke stays smooth.
    const budget = stroking ? CLIFF_BUDGET : Infinity;
    let frame = 0;
    const paint = () => {
      view.current?.showCliffs(cliffs.update(terrainMap.width, terrainMap.height, relief, cliffRocks, budget));
      if (cliffs.unfinished) frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [cliffs, terrainMap?.relief, terrainMap?.width, terrainMap?.height, cliffRocks, stroking]);

  // Outdoor maps stay in the game camera view; only indoor maps use the flat view.
  useEffect(() => {
    const state = useEditorStore.getState();
    if (opened.current && !isOutdoorMap(state.currentMap) && !worksInGameView(state)) setShowGameView(false);
    opened.current = true;
  }, [activeTool, selectedLayerId, setShowGameView]);

  useEffect(() => {
    if (terrainMap && meshes) view.current?.show(meshes, terrainMap, tileSize);
  }, [terrainMap, meshes, tileSize]);

  // The ground's art, painted as the game paints it, once the terrain palette and its art have loaded. Until then, or
  // where the palette cannot paint the map, the tops show flat colours.
  useEffect(() => {
    if (!terrainPalette) void useTerrainStore.getState().load();
  }, [terrainPalette]);
  const [groundPalette, setGroundPalette] = useState<GroundPalette | null>(null);
  const [groundFailed, setGroundFailed] = useState(false);
  useEffect(() => {
    if (!terrainPalette) return;
    let current = true;
    setGroundFailed(false);
    loadGroundPalette(terrainPalette).then(
      (loaded) => current && setGroundPalette(loaded),
      (error: unknown) => {
        console.error('The game view cannot load the terrain art:', error);
        if (current) setGroundFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [terrainPalette]);
  const ground = useRef<MapGroundTexture | null>(null);
  // The painted ground as the rock's broad tops show it: a new value whenever it was painted again.
  const [rockGround, setRockGround] = useState<RockGround | null>(null);
  // The rock takes over newly painted ground once painting has rested, as every change bakes the rock beside it again.
  // The ground the rock shows next, a moment before `rockGround` follows.
  const nextRockGround = useRef<RockGround | null>(null);
  const takeRockGround = (next: RockGround | null) => {
    nextRockGround.current = next;
    setRockGround(next);
  };
  const paintedRelief = useRef<GameMap['relief']>();
  const rockGroundTimer = useRef<ReturnType<typeof setTimeout>>();
  const rockGroundStale = useRef(false);
  const groundSaveTimer = useRef<ReturnType<typeof setTimeout>>();
  // The map whose saved ground was looked for on disk, and the map whose ground was then painted.
  const [lookedUpMap, setLookedUpMap] = useState<string | null>(null);
  const [paintedMap, setPaintedMap] = useState<string | null>(null);
  const mapId = map?.id;
  useEffect(() => {
    if (!map || !groundPalette) return;
    if (ground.current?.width !== map.width || ground.current.height !== map.height) {
      ground.current?.dispose();
      ground.current = new MapGroundTexture(map.width, map.height);
    }
    view.current?.showGround(null);
    groundArt.current = false;
    clearTimeout(rockGroundTimer.current);
    clearTimeout(groundSaveTimer.current);
    setPaintedMap(null);
    let current = true;
    takeSavedGround(ground.current, map, groundPalette, tileSize, () => current)
      .catch((error: unknown) => console.error('The game view cannot read the saved ground:', error))
      .finally(() => current && setLookedUpMap(map.id));
    return () => {
      current = false;
      setLookedUpMap(null);
    };
    // Only for a map newly shown: what changes on it later is painted over the ground there is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapId, map?.width, map?.height, groundPalette, tileSize]);
  useEffect(() => {
    if (!map || !groundPalette || !ground.current || sketching || lookedUpMap !== map.id) return;
    const texturing = ground.current;
    texturing.setOceanColor(
      seaColor
        ? [
            Math.round(seaColor[0] * 255),
            Math.round(seaColor[1] * 255),
            Math.round(seaColor[2] * 255),
          ]
        : null,
    );
    let next = 0;
    const failed = (error: unknown) => {
      console.error('The game view cannot paint the ground:', error);
      view.current?.showGround(null);
      groundArt.current = false;
      clearTimeout(rockGroundTimer.current);
      takeRockGround(null);
      setPaintedMap(map.id);
    };
    try {
      const { texture } = texturing;
      // Once the ground shows, later changes are painted in slices, so the page stays responsive.
      const painted = texturing.update(map, groundPalette, tileSize, groundArt.current ? GROUND_BUDGET : Infinity);
      // The rock shows the ground on its broad tops and at its foot, so ground painted elsewhere leaves its bake alone.
      const surface = painted && rockSurface(map);
      if (surface && rockNear(surface, painted)) rockGroundStale.current = true;
      const shaped = paintedRelief.current !== map.relief;
      // A changed relief changes the rock too, which waits for the ground it stands on where painting that takes slices.
      if (shaped && rockGroundStale.current && texturing.pending && nextRockGround.current)
        nextRockGround.current = { ...nextRockGround.current };
      const finish = () => {
        paintedRelief.current = map.relief;
        if (painted) {
          clearTimeout(groundSaveTimer.current);
          groundSaveTimer.current = setTimeout(() => {
            saveGround(texturing, map.id).catch((error: unknown) => console.error('The game view cannot save the ground:', error));
          }, GROUND_SAVE_DELAY);
          clearTimeout(rockGroundTimer.current);
          const show = () => {
            const stale = rockGroundStale.current;
            rockGroundStale.current = false;
            if (nextRockGround.current?.texture !== texture || stale) takeRockGround({ texture, width: map.width, height: map.height });
          };
          // The rock takes over a changed relief's ground at once, both together.
          if (groundArt.current && !shaped) rockGroundTimer.current = setTimeout(show, ROCK_BAKE_DELAY);
          else show();
        }
        view.current?.showGround(texture);
        groundArt.current = true;
        setPaintedMap(map.id);
      };
      const goOn = () => {
        try {
          if (texturing.paint(GROUND_BUDGET)) finish();
          else next = window.setTimeout(goOn);
        } catch (error) {
          failed(error);
        }
      };
      if (texturing.pending) next = window.setTimeout(goOn);
      else finish();
    } catch (error) {
      failed(error);
    }
    return () => clearTimeout(next);
    // The revision is read through the water bitmaps the ground's water comes from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, groundPalette, tileSize, waterPaintRevision, sketching, lookedUpMap, seaColor]);
  useEffect(() => {
    if (!sketching || !terrainMap?.relief || !meshes || !ground.current) return;
    if (ground.current.sketchCoast(tileLevels(terrainMap.relief, terrainMap.width), meshes[0].groundColors)) view.current?.showGround(ground.current.texture);
  }, [sketching, terrainMap, meshes]);
  useEffect(() => () => {
    clearTimeout(rockGroundTimer.current);
    clearTimeout(groundSaveTimer.current);
    ground.current?.dispose();
  }, []);

  // The rock: each mountain drawn live once it changed, then baked when nothing has changed for a moment and no stroke is
  // held. A mountain keeps its bake as long as nothing it is made from changes.
  const project = useEditorStore((state) => state.project);
  const light = useMemo(() => projectGameLight(project), [project]);
  // The same surface while only other things on the map change, so the rock is not built and baked again for them.
  const surface = map && rockSurface(map);
  const pieceMeshes = useMemo<BuiltRockPiece[]>(
    () => (map?.relief?.rockPieces?.length && rockTypes ? buildRockPieces(map.relief.rockPieces, rockTypes) : []),
    [map?.relief?.rockPieces, rockTypes],
  );
  useEffect(() => () => {
    for (const { geometry } of pieceMeshes) geometry.dispose();
  }, [pieceMeshes]);
  const vegetationValues = map?.relief?.rockVegetation;
  const [mapWidth, mapHeight] = [map?.width ?? 0, map?.height ?? 0];
  const rockVegetation = useMemo<RockVegetation | null>(
    () => (vegetationValues ? { values: vegetationValues, width: mapWidth, height: mapHeight } : null),
    [vegetationValues, mapWidth, mapHeight],
  );
  const rock = useMemo(
    () => (surface || pieceMeshes.length ? new RockParts(surface, rockGround, rockVegetation, pieceMeshes, light) : null),
    [surface, pieceMeshes, light, rockGround, rockVegetation],
  );
  useEffect(() => () => rock?.dispose(), [rock]);
  const [rockDetails, setRockDetails] = useState<{ sprites: string; textures: THREE.Texture[] } | null>(null);
  useEffect(() => {
    if (!rock) return;
    let current = true;
    loadRockDetails(rock.types).then(
      (textures) => current && setRockDetails({ sprites: detailSprites(rock.types), textures }),
      (error: unknown) => console.error('The game view cannot load the rock art:', error),
    );
    return () => {
      current = false;
    };
  }, [rock]);
  // Each bake by the shape it shows. A rock whose surroundings changed keeps its old one until the new one is ready.
  const [baked, setBaked] = useState<ReadonlyMap<string, ShapeBake>>(new Map());
  const latestBaked = useRef(baked);
  const baker = useMemo(() => new BackgroundRockBaker(), []);
  // After a map opened from its saved bakes, the first change is the first to bake.
  const hasRock = !!rock;
  const [bakerReady, setBakerReady] = useState(false);
  useEffect(() => {
    if (!hasRock || !rockShadersReady) return;
    let current = true;
    void baker.prepare().then(() => current && setBakerReady(true));
    return () => {
      current = false;
    };
  }, [hasRock, rockShadersReady, baker]);
  // Rock without a picture of its shape yet shimmers, from the moment its surface is there.
  useEffect(() => view.current?.showPending(rock, baked), [rock, baked]);
  // Live cell overlay while the Veg brush is active: green = lush (2), coral red = cleared (0), untouched = transparent.
  useEffect(() => {
    if (!rock?.surface || !latestMap || activeTool !== 'elevationVegetation') {
      view.current?.setVegetationOverlay(null);
      return;
    }
    const values = elevationDraft?.rockVegetation ?? latestMap.relief?.rockVegetation;
    if (!values) {
      view.current?.setVegetationOverlay(null);
      return;
    }
    view.current?.setVegetationOverlay({
      geometry: rock.painted('all'),
      values,
      width: latestMap.width,
      height: latestMap.height,
    });
  }, [rock, latestMap, activeTool, elevationDraft]);
  // The map whose saved bakes were looked for on disk. Until then its rock is not drawn live.
  const [rockLookedUpMap, setRockLookedUpMap] = useState<string | null>(null);
  const rockReady = !!mapId && (paintedMap === mapId || groundFailed);
  useEffect(() => {
    if (!rock || !rockReady || elevationDraft || sketching || nextRockGround.current !== rockGround) return;
    let current = true;
    const { shapes, keys } = rock;
    const show = (bakes: readonly (readonly [number, BakedRock])[]) => {
      const shown = new Set(shapes.map(({ text }) => text));
      const kept = [...latestBaked.current].filter(([shape]) => shown.has(shape));
      latestBaked.current = new Map([...kept, ...bakes.map(([part, bake]) => [shapes[part].text, { key: keys[part], bake }] as const)]);
      setBaked(latestBaked.current);
    };
    const shownKey = (part: number) => latestBaked.current.get(shapes[part].text)?.key;
    // The changed rocks first, then those that still show an older bake.
    const missing = () => keys.flatMap((key, part) => (key && shownKey(part) !== key ? [part] : []))
      .sort((a, b) => Number(!!shownKey(a)) - Number(!!shownKey(b)));
    const showSaved = async () => {
      const saved = await Promise.all(missing().map(async (part) => [part, await readSavedRock(keys[part], shapes[part].types)] as const));
      const found = saved.flatMap(([part, bake]) => (bake ? [[part, bake] as const] : []));
      if (!current) found.forEach(([, bake]) => disposeBakedRock(bake));
      else if (found.length) show(found);
    };
    const bakeChanged = async () => {
      for (const part of missing()) {
        const result = await baker.bake(rock.request(part), rock, light);
        if (!current) return disposeBakedRock(result);
        show([[part, result]]);
        saveRock(keys[part], shapes[part].types, result)
          .catch((error: unknown) => console.error('The game view cannot save the rock:', error));
        // Lets the editor draw and take input between two bakes.
        await new Promise((resolve) => setTimeout(resolve));
        if (!current) return;
      }
    };
    // After a sketch, the change has rested already.
    const rested = new Promise((resolve) => setTimeout(resolve, sketches ? 0 : ROCK_BAKE_DELAY));
    showSaved().catch((error: unknown) => console.error('The game view cannot read the saved rock:', error)).finally(async () => {
      if (!current) return;
      setRockLookedUpMap(mapId);
      await rested;
      if (!current || !rockShadersReady) return;
      bakeChanged().catch((error: unknown) => console.error('The game view cannot finish the rock:', error));
    });
    return () => {
      current = false;
    };
  }, [rock, rockGround, rockReady, rockShadersReady, mapId, elevationDraft, sketching, sketches, light, baker]);
  useEffect(() => {
    if (nextRockGround.current !== rockGround) return;
    const details = rock && rockShadersReady && rockLookedUpMap === mapId && rockDetails?.sprites === detailSprites(rock.types) ? rockDetails.textures : null;
    view.current?.showRock(rock, details, baked, light);
  }, [rock, rockGround, rockShadersReady, rockLookedUpMap, mapId, rockDetails, baked, light]);
  // The bakes no longer shown.
  useEffect(() => () => {
    for (const [shape, { bake }] of baked) if (latestBaked.current.get(shape)?.bake !== bake) disposeBakedRock(bake);
  }, [baked]);
  useEffect(() => () => {
    for (const { bake } of latestBaked.current.values()) disposeBakedRock(bake);
    baker.dispose();
  }, [baker]);
  useEffect(() => view.current?.showSketch(sketch), [sketch]);

  // Ghost preview & selection ring for standalone rock pieces.
  const rockPieceShape = useEditorStore((state) => state.rockPieceShape);
  const rockPieceRadius = useEditorStore((state) => state.rockPieceRadius);
  const rockPieceHeight = useEditorStore((state) => state.rockPieceHeight);
  const rockPieceRotation = useEditorStore((state) => state.rockPieceRotation);
  const rockPieceSeed = useEditorStore((state) => state.rockPieceSeed);
  const selectedRockPieceId = useEditorStore((state) => state.selectedRockPieceId);
  const mountainRockType = useEditorStore((state) => state.mountainRockType);
  useEffect(() => {
    if (!latestMap || activeTool !== 'elevationPiece') {
      view.current?.setRockPieceOverlay(null, null);
      return;
    }
    const selected = latestMap.relief?.rockPieces?.find((p) => p.id === selectedRockPieceId) ?? null;
    let ghost: RockPiece | null = null;
    if (hover && !selected) {
      const x = hover.x / tileSize;
      const north = latestMap.height - hover.y / tileSize;
      const tx = Math.floor(hover.x / tileSize);
      const ty = Math.floor(hover.y / tileSize);
      const level = latestMap.relief ? tileLevels(latestMap.relief, latestMap.width)[(latestMap.height - 1 - ty) * latestMap.width + tx] ?? 0 : 0;
      const baseY = level < 0 ? SEA_TOP - ROCK_PIECE_DEFAULTS[rockPieceShape].sink : level;
      const rockTypeId = mountainRockType ?? rockTypes?.[0]?.id ?? 'base:limestone';
      ghost = {
        id: '__ghost__',
        x,
        y: north,
        baseY,
        shape: rockPieceShape,
        rockTypeId,
        radius: rockPieceRadius,
        height: rockPieceHeight,
        rotation: rockPieceRotation,
        seed: rockPieceSeed,
      };
    }
    view.current?.setRockPieceOverlay(selected, ghost);
  }, [
    latestMap,
    activeTool,
    hover,
    tileSize,
    selectedRockPieceId,
    rockPieceShape,
    rockPieceRadius,
    rockPieceHeight,
    rockPieceRotation,
    rockPieceSeed,
    mountainRockType,
    rockTypes,
  ]);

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

  const placedMap = useMapBesidesTerrain(map);
  useEffect(() => {
    if (!placedMap) return;
    const placed = placedMap.layers
      .filter((layer) => layer.kind === 'building' && layer.visible !== false)
      .flatMap((layer) => layer.buildings ?? [])
      .flatMap((instance) => {
        const building = buildings.find(({ id }) => id === instance.buildingId);
        return building ? [{ instance, building }] : [];
      });
    requestBakes(placed.map(({ building }) => building));
    // A building whose bake is still loading shows once it has loaded.
    const unbaked = placed.filter(({ building }) => bakes.get(building.id) === null).map(({ building }) => building);
    const group = buildPlacedThings(placedMap, sources, unbaked);
    group.add(buildTerrainMarks(placedMap, tileSize));
    for (const { instance, building } of placed) {
      const baked = bakes.get(building.id);
      if (baked) group.add(placeBakedExterior(placedMap, baked, building, instance));
    }
    view.current?.setPlaced(group, keptGeometries);
  }, [placedMap, sources, buildings, bakes, keptGeometries, requestBakes, tileSize]);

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
    const preview = buildToolPreview(map, sources, buildings, bakes, {
      ...tools,
      hoveredTile: tile,
      hoveredWorldPosition: hover,
      entitySnapMode,
      hideObjectGhost: outdoorScatterEnabled && tools.activeTool === 'objectPlace',
      buildingRefused,
    });
    view.current?.setPreview(preview, keptGeometries);
  }, [map, sources, buildings, bakes, keptGeometries, tools, hoveredX, hoveredY, hover, entitySnapMode, outdoorScatterEnabled, maps, currentMap, variationId, requestBakes]);

  const terrainTools = useEditorStore(
    useShallow((state) => {
      const layer = state.currentMap?.layers.find(({ id }) => id === state.selectedLayerId);
      const bodyValue = waterBodyValue(layer?.waterBodies, state.selectedWaterBodyId);
      return {
        activeTool: state.activeTool,
        editingElevation: layer?.kind === 'elevation' && layer.visible !== false && !layer.locked,
        elevationRadius: state.elevationRadius,
        elevationRampDirection: state.elevationRampDirection,
        hoveredPoint: isRockBrush(state.activeTool) || state.activeTool === 'elevationBrush' || state.activeTool === 'elevationLedge' ? state.hoveredWorldPosition : null,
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

  useEffect(() => {
    view.current?.setXRay(outdoorXRay);
  }, [outdoorXRay, baked, rock, map, bakes]);

  useEffect(() => {
    if (!map || !outdoorContours) {
      view.current?.setContours([]);
      return;
    }
    view.current?.setContours(buildContourSegments(map));
  }, [map, outdoorContours]);

  useEffect(() => {
    if (!map || !outdoorWalkability) {
      view.current?.setWalkability(null);
      return;
    }
    view.current?.setWalkability(buildWalkabilityGeometry(map, buildings, tileSize, (x, north) => surfaceHeight(map, x, north)));
  }, [map, outdoorWalkability, buildings, tileSize, waterPaintRevision]);

  useEffect(() => {
    if (!terrainMap) {
      view.current?.setWaterBodyOverlay(null, 0);
      return;
    }
    const overlay = buildWaterBodyOverlay(terrainMap, tileSize);
    view.current?.setWaterBodyOverlay(overlay, outdoorMode === 'water' ? 0.55 : 0.25);
    // It follows the water layers, not the relief; waterPaintRevision tracks in-progress strokes on their bitmaps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrainMap?.layers, terrainMap?.width, terrainMap?.height, tileSize, outdoorMode, waterPaintRevision]);

  const mapPaths = currentMap?.spatialPrimitives?.paths;
  useEffect(() => {
    if (!terrainMap || outdoorMode !== 'roads') {
      view.current?.setRoadOverlay(null);
      return;
    }
    const roads = (mapPaths ?? []).filter(isRoadPath);
    view.current?.setRoadOverlay({ roads, selectedRoadId, mapHeight: terrainMap.height, heightAt });
  }, [terrainMap, outdoorMode, mapPaths, selectedRoadId, heightAt]);

  const readout = terrainMap && hover ? describePoint(terrainMap, hover, tileSize, paintableGround(terrainPalette)) : '';
  useEffect(() => {
    setOutdoorStatusReadout(readout);
    return () => setOutdoorStatusReadout('');
  }, [readout, setOutdoorStatusReadout]);

  useEffect(() => {
    view.current?.setOnZoomChange(setOutdoorGameZoom);
    return () => view.current?.setOnZoomChange(null);
  }, [setOutdoorGameZoom]);

  const zoomIn = useCallback(() => view.current?.zoomBy(1), []);
  const zoomOut = useCallback(() => view.current?.zoomBy(-1), []);
  const zoomToFit = useCallback(() => view.current?.fitView(), []);

  return (
    <Box position="absolute" inset={0}>
      <Box ref={host} position="absolute" inset={0} bg="editorCanvasBg" aria-label="Game view" />
      {hasRock && !(rockShadersReady && bakerReady) && (
        <HStack position="absolute" top={3} left="50%" transform="translateX(-50%)" px={3} py={2} spacing={2}
          bg="editorPanelBg" borderWidth="1px" borderColor="editorShellBorder" borderRadius="md" pointerEvents="none" role="status">
          <Spinner size="sm" />
          <Text fontSize="sm">Preparing rock…</Text>
        </HStack>
      )}
      <ZoomControls
        zoomPercent={outdoorGameZoom}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onReset={zoomToFit}
        resetLabel="Fit"
      />
    </Box>
  );
};

/** Milliseconds of ground painting at a time after a change. */
const GROUND_BUDGET = 12;
/** Milliseconds a frame spends on the cliffs' art while a stroke is held. */
const CLIFF_BUDGET = 4;

/**
 * The same map as last time while only its terrain layers change. Placed things do not depend on those, so painting the
 * ground does not draw them all again.
 */
function useMapBesidesTerrain(map: GameMap | null): GameMap | null {
  const kept = useRef(map);
  if (!sameBesidesTerrain(kept.current, map)) kept.current = map;
  return kept.current;
}

function sameBesidesTerrain(a: GameMap | null, b: GameMap | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.layers.length !== b.layers.length) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof GameMap>;
  for (const key of keys) if (key !== 'layers' && a[key] !== b[key]) return false;
  return a.layers.every((layer, at) => {
    const other = b.layers[at];
    return layer === other || (layer.kind === 'terrain' && other.kind === 'terrain');
  });
}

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

/** Tile, height, rock height, and ground material under the cursor for the status readout. */
function describePoint(
  map: GameMap,
  hover: WorldPoint,
  tileSize: number,
  materials: readonly GroundMaterial[],
) {
  const x = Math.floor(hover.x / tileSize);
  const y = Math.floor(hover.y / tileSize);
  const level = map.relief ? tileLevels(map.relief, map.width)[(map.height - 1 - y) * map.width + x] ?? 0 : 0;
  const parts = [`Tile ${x}, ${y}`, level < 0 ? `Depth ${-level}` : `Level ${level}`];
  const cellSize = tileSize / CELLS_PER_TILE;
  const cell = Math.floor(hover.y / cellSize) * map.width * CELLS_PER_TILE + Math.floor(hover.x / cellSize);
  const rockHeight = map.relief?.rockHeights?.[cell] ?? 0;
  if (rockHeight > 0) {
    const rockType = map.relief?.rockTypes?.[cell];
    parts.push(`Rock ${(rockHeight / TEXELS_PER_TILE).toFixed(1)}${rockType ? ` (${rockType.split(':').pop()})` : ''}`);
  }
  const ground = map.layers.find((layer) => usesGroundWeights(map, layer));
  if (ground?.groundWeights && level >= 0) {
    let heaviest: { terrainId: string; weight: number } | null = null;
    for (const { terrainId, weights } of ground.groundWeights.materials)
      if (weights[cell] > (heaviest?.weight ?? 0)) heaviest = { terrainId, weight: weights[cell] };
    if (heaviest) {
      const { terrainId } = heaviest;
      parts.push(materials.find(({ ids }) => ids.includes(terrainId))?.name ?? terrainId);
    }
  }
  return parts.join(' · ');
}

/** 1-level terrace contour segments along edges where adjacent tiles differ in ground height. */
function buildContourSegments(map: GameMap): THREE.Vector3[] {
  if (!map.relief) return [];
  const { width, height } = map;
  const levels = tileLevels(map.relief, width);
  const segments: THREE.Vector3[] = [];
  const lift = OVERLAY_LIFT + 0.015;
  for (let north = 0; north < height; north++) {
    for (let x = 0; x < width; x++) {
      const h = levels[north * width + x];
      if (x + 1 < width && levels[north * width + (x + 1)] !== h) {
        const top = Math.max(h, levels[north * width + (x + 1)]) + lift;
        segments.push(new THREE.Vector3(x + 1, top, -north), new THREE.Vector3(x + 1, top, -(north + 1)));
      }
      if (north + 1 < height && levels[(north + 1) * width + x] !== h) {
        const top = Math.max(h, levels[(north + 1) * width + x]) + lift;
        segments.push(new THREE.Vector3(x, top, -(north + 1)), new THREE.Vector3(x + 1, top, -(north + 1)));
      }
    }
  }
  return segments;
}

/** Single batched mesh of translucent per-tile walkability quads lifted just above the ground surface. */
function buildWalkabilityGeometry(
  map: GameMap,
  buildings: readonly Building[],
  tileSize: number,
  heightAt: HeightAt,
): THREE.BufferGeometry {
  const { width, height } = map;
  const grid = computeOutdoorWalkability(map, buildings, tileSize);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const lift = OVERLAY_LIFT + 0.02;
  const pad = 0.05;
  const cWalk = new THREE.Color(0x22c55e);
  const cAccess = new THREE.Color(0xfacc15);
  const cBlock = new THREE.Color(0xef4444);

  let vert = 0;
  for (let y = 0; y < height; y++) {
    const north = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const kind = grid[y * width + x];
      const color = kind === 'walkable' ? cWalk : kind === 'ramp' || kind === 'ladder' ? cAccess : cBlock;
      const x0 = x + pad;
      const x1 = x + 1 - pad;
      const n0 = north + pad;
      const n1 = north + 1 - pad;
      const y00 = heightAt(x0, n0) + lift;
      const y10 = heightAt(x1, n0) + lift;
      const y11 = heightAt(x1, n1) + lift;
      const y01 = heightAt(x0, n1) + lift;
      positions.push(x0, y00, -n0, x1, y10, -n0, x1, y11, -n1, x0, y01, -n1);
      for (let i = 0; i < 4; i++) colors.push(color.r, color.g, color.b);
      indices.push(vert, vert + 1, vert + 2, vert, vert + 2, vert + 3);
      vert += 4;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** Pixel-accurate RGBA texture colouring each water body with its swatch colour so bodies read distinctly. */
function buildWaterBodyOverlay(map: GameMap, tileSize: number): { texture: THREE.DataTexture; width: number; height: number } | null {
  const layers = map.layers.filter((layer) => layer.kind === 'water' && layer.visible !== false && layer.waterBodies?.length);
  if (layers.length === 0) return null;
  const pxW = map.width * tileSize;
  const pxH = map.height * tileSize;
  const rgba = new Uint8Array(pxW * pxH * 4);
  let hasPixels = false;

  for (const layer of layers) {
    if (!layer.waterMask) continue;
    const bitmap = getWaterBitmap(layer.id, layer.waterMask);
    for (let y = 0; y < pxH; y++) {
      // Texture row 0 is south (bottom) to match the Three.js plane UVs.
      const srcRow = (pxH - 1 - y) * pxW;
      const dstRow = y * pxW;
      for (let x = 0; x < pxW; x++) {
        const value = bitmap[srcRow + x];
        if (!value) continue;
        const hex = waterBodyColor(value - 1);
        const at = (dstRow + x) * 4;
        rgba[at] = (hex >> 16) & 0xff;
        rgba[at + 1] = (hex >> 8) & 0xff;
        rgba[at + 2] = hex & 0xff;
        rgba[at + 3] = 255;
        hasPixels = true;
      }
    }
  }

  if (!hasPixels) return null;
  const texture = new THREE.DataTexture(rgba, pxW, pxH, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return { texture, width: map.width, height: map.height };
}

/** Whether rock stands on the block of tiles or within two tiles of it. */
function rockNear({ rock, columns, rows }: RockSurface, [x, y, width, height]: GroundBlock) {
  for (let row = Math.max(0, (y - 2) * ROCK_GRID); row <= Math.min(rows - 1, (y + height + 2) * ROCK_GRID); row++)
    for (let column = Math.max(0, (x - 2) * ROCK_GRID); column <= Math.min(columns - 1, (x + width + 2) * ROCK_GRID); column++)
      if (rock[row * columns + column]) return true;
  return false;
}

/** The rock types' detail sprites, which the loaded textures are in the order of. */
function detailSprites(types: readonly RockType[]) {
  return types.map(({ detail }) => detail).join('\n');
}

/** A rock's bake and the key (`mountainKeys`, `pieceKeys`) it was made for. */
interface ShapeBake {
  key: string;
  bake: BakedRock;
}

/**
 * A map's finished rock and what it is baked from, in parts that are drawn and baked each on its own: the mountains by
 * their numbers, from 1, then the rocks placed on their own. Each part has its shape and, once
 * asked for, its key (`mountainKeys`, `pieceKeys`) and its geometry.
 */
class RockParts {
  readonly shapes: readonly RockShape[];
  /** The rock types shown: the painted rock's in its order, then the placed rocks' others. */
  readonly types: readonly RockType[];
  private readonly mountains: number;
  private knownKeys: readonly string[] | null = null;
  private readonly geometries = new Map<number | 'all', THREE.BufferGeometry>();

  constructor(readonly surface: RockSurface | null, readonly ground: RockGround | null, readonly vegetation: RockVegetation | null,
    readonly pieces: readonly BuiltRockPiece[], private readonly light: GameLight) {
    const mountains = surface ? mountainShapes(surface) : [{ text: '', drawn: '', types: [] }];
    this.mountains = mountains.length - 1;
    this.shapes = [...mountains, ...pieces.map(pieceShape)];
    this.types = [...new Map([...(surface?.types ?? []), ...pieces.map(({ type }) => type)].map((type) => [type.id, type])).values()];
  }

  get keys(): readonly string[] {
    const { surface, ground, vegetation, pieces, light } = this;
    return this.knownKeys ??= [...(surface ? mountainKeys(surface, light, ground, vegetation, pieces) : ['']),
      ...pieceKeys(pieces, surface, light, ground, vegetation)];
  }

  /** A part's geometry, to draw it live until it is baked. */
  part(number: number): { geometry: THREE.BufferGeometry; piece?: BuiltRockPiece } {
    if (number <= this.mountains) return { geometry: this.painted(number) };
    const piece = this.pieces[number - this.mountains - 1];
    return { geometry: piece.geometry, piece };
  }

  /** How the baker is asked for a part. */
  request(number: number) {
    return number <= this.mountains ? { mountain: number } : { piece: number - this.mountains - 1 };
  }

  /** The geometry of one mountain, or of all the painted rock. */
  painted(mountain: number | 'all') {
    const geometry = this.geometries.get(mountain) ?? buildRockGeometry(this.surface!, mountain === 'all' ? undefined : mountain);
    this.geometries.set(mountain, geometry);
    return geometry;
  }

  /** Frees the mountains' geometries; the placed rocks' are the caller's. */
  dispose() {
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
  }
}

/** How long the sketch stays after the last stroke before the rock and the ground are finished, in milliseconds. */
const ROCK_SETTLE_DELAY = 800;
/** How long the rock waits after its last change before it bakes, in milliseconds. */
const ROCK_BAKE_DELAY = 300;
/** How long the ground waits after its last change before it is saved to disk, in milliseconds. */
const GROUND_SAVE_DELAY = 5000;

/** A pale pulse with a band of light running across it. */
function createShimmerMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float time;
      void main() {
        float band = smoothstep(0.7, 1.0, sin((gl_FragCoord.x + gl_FragCoord.y) / 24.0 - time * 6.0));
        gl_FragColor = vec4(0.85, 0.92, 1.0, 0.25 + 0.1 * sin(time * 4.0) + 0.3 * band);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });
}

function disposeBakedRock({ geometry, texture }: BakedRock) {
  geometry.dispose();
  texture.dispose();
}

/** The three.js side of the game view: one terrain mesh, its rock, the overlay lines, the game camera, panning and zooming. */
class GameViewRenderer {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: false });
  /** Settles once rock can be drawn without holding up the view. */
  readonly rockShaders = compileRockShaders(this.renderer);
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  /** Tops and walls in flat colours; the tops show the painted ground once it is given (`showGround`). */
  private readonly flatMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private groundMaterial: THREE.MeshBasicMaterial | null = null;
  /** The ground, the rock and the cliffs: what tools pick as ground. */
  private readonly terrain = new THREE.Group();
  /** The terrain's parts, each shown by a mesh that is kept while its part is. */
  private readonly ground = new THREE.Group();
  private readonly groundParts = new Map<MapGameMesh, THREE.Mesh>();
  private groundShown = [this.flatMaterial, this.flatMaterial];
  private readonly overlay = new THREE.Group();
  /** Placeholders over the rock still being drawn. */
  private readonly pending = new THREE.Group();
  private readonly shimmerMaterial = createShimmerMaterial();
  private shimmerFrame = 0;
  /** The rock shown, a child of the terrain so they pick as ground. */
  private readonly rock = new THREE.Group();
  /** The drawn cliffs, also a child of the terrain so they pick as ground. */
  private readonly cliffs = new THREE.Group();
  /** Each part's meshes, by its number in `RockParts`: its baked one, or one per rock type while it is drawn live. */
  private rockMeshes: THREE.Mesh[][] = [];
  private bakedMaterials = new Map<BakedRock, THREE.Material>();
  /** The materials mountains were last drawn live with, and what they were made from. */
  private live: { from: unknown[]; materials: THREE.ShaderMaterial[] } | null = null;
  private livePieces: THREE.Material[] = [];
  /** The mountains an elevation brush changed, drawn in place of the finished ones. */
  private sketch: RockSketch | null = null;
  private readonly sketchMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.flatMaterial);
  private placed = new THREE.Group();
  private preview = new THREE.Group();
  private terrainPreview = new THREE.Group();
  private walkabilityMesh: THREE.Mesh | null = null;
  /** The water bodies' tint, lying on the ground's parts. */
  private readonly waterBodies = new THREE.Group();
  private waterBodyMaterials: THREE.MeshBasicMaterial[] = [];
  private vegetationOverlayMesh: THREE.Mesh | null = null;
  private contourGroup = new THREE.Group();
  private roadOverlay = new THREE.Group();
  private roadHandles: THREE.Mesh[] = [];
  private draggingRoadHandle: { roadId: string; index: number } | null = null;
  private pieceHitGroup = new THREE.Group();
  private pieceOverlayGroup = new THREE.Group();
  private draggingPiece: {
    id: string;
    layerId: string;
    mapId: string;
    previous: NonNullable<GameMap['relief']>;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null = null;
  private keptGeometries: ReadonlySet<THREE.BufferGeometry> = new Set();
  private previewKept: ReadonlySet<THREE.BufferGeometry> = new Set();
  private xRayEnabled = false;
  private onZoomChange: ((percent: number) => void) | null = null;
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
    this.terrain.add(this.ground, this.rock, this.cliffs);
    this.scene.add(this.terrain, this.waterBodies, this.placed, this.preview, this.terrainPreview, this.contourGroup, this.roadOverlay, this.pieceHitGroup, this.pieceOverlayGroup, this.overlay, this.pending);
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

  show(parts: readonly MapGameMesh[], map: GameMap, tileSize: number) {
    const shown = new Set(parts);
    for (const [part, mesh] of this.groundParts)
      if (!shown.has(part)) {
        this.ground.remove(mesh);
        mesh.geometry.dispose();
        this.groundParts.delete(part);
      }
    for (const part of parts) {
      if (this.groundParts.has(part)) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(part.colors, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
      geometry.addGroup(0, part.topIndices, 0);
      geometry.addGroup(part.topIndices, part.indices.length - part.topIndices, 1);
      const mesh = new THREE.Mesh(geometry, this.groundShown);
      this.groundParts.set(part, mesh);
      this.ground.add(mesh);
    }
    this.showWaterBodies();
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

  /** Replaces the drawn cliffs; the meshes stay the caller's. */
  showCliffs(meshes: readonly THREE.Mesh[]) {
    this.cliffs.clear();
    if (meshes.length) this.cliffs.add(...meshes);
    this.render();
  }

  /** Shows the painted ground on the tops, or flat colours without it. The texture stays the caller's. */
  showGround(texture: THREE.Texture | null) {
    if (this.groundMaterial?.map !== texture) {
      this.groundMaterial?.dispose();
      this.groundMaterial = texture ? new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }) : null;
    }
    this.groundShown = [this.groundMaterial ?? this.flatMaterial, this.flatMaterial];
    for (const mesh of this.groundParts.values()) mesh.material = this.groundShown;
    this.render();
  }

  /**
   * Shows each of the rock's mountains: baked where its bake is ready, else, once the `details` are loaded, drawn live
   * with its rock types' art, its broad tops on `ground`, and the game's face light. The geometries and textures stay
   * the caller's.
   */
  showRock(
    rock: RockParts | null,
    details: THREE.Texture[] | null,
    baked: ReadonlyMap<string, ShapeBake>,
    light: GameLight,
  ) {
    // Invisible meshes for selecting and dragging the rocks placed on their own.
    for (const child of this.pieceHitGroup.children as THREE.Mesh[]) (child.material as THREE.Material).dispose();
    this.pieceHitGroup.clear();
    for (const { piece, geometry } of rock?.pieces ?? []) {
      const hit = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData = { rockPieceId: piece.id };
      this.pieceHitGroup.add(hit);
    }
    const retired: THREE.Material[] = [];
    let retiredLive: THREE.ShaderMaterial[] = [];
    const liveMaterials = ({ surface, ground, vegetation, types }: RockParts, textures: THREE.Texture[]) => {
      const from = [surface, textures, light, ground, vegetation];
      if (this.live?.from.every((part, i) => part === from[i])) return this.live.materials;
      retiredLive = this.live?.materials ?? [];
      const own = surface!.types.map(({ id }) => textures[types.findIndex((type) => type.id === id)]);
      this.live = { from, materials: rockMaterials(surface!, own, light, ground, vegetation) };
      return this.live.materials;
    };
    // The materials of placed rocks last drawn live stay until others are made, as `live` does.
    const livePieces: THREE.Material[] = [];
    const livePieceMaterial = ({ ground, types }: RockParts, { piece, type }: BuiltRockPiece, textures: THREE.Texture[]) => {
      const at = types.findIndex(({ id }) => id === type.id);
      const material = createRockPieceMaterial(type, at, textures[at], light, piece.seed, piece.baseY, ground, ground?.texture ?? null);
      livePieces.push(material);
      return material;
    };
    const bakedMaterials = new Map<BakedRock, THREE.Material>();
    this.rockMeshes = (rock?.shapes ?? []).map(({ text }, number) => {
      if (!text) return [];
      const bake = baked.get(text)?.bake;
      if (!bake) {
        if (!details) return [];
        const { geometry, piece } = rock!.part(number);
        if (piece) return [new THREE.Mesh(geometry, livePieceMaterial(rock!, piece, details))];
        return liveMaterials(rock!, details).map((material, index) => new THREE.Mesh(rockTypeGeometry(geometry, index), material));
      }
      const material = this.bakedMaterials.get(bake) ?? new THREE.MeshBasicMaterial({ map: bake.texture, alphaTest: 0.5,
        side: THREE.DoubleSide,
        // Drawn a little towards the camera, so the silhouette's faces at the rock's foot are not lost in the ground.
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
      bakedMaterials.set(bake, material);
      return [new THREE.Mesh(bake.geometry, material)];
    });
    for (const [bake, material] of this.bakedMaterials) if (!bakedMaterials.has(bake)) retired.push(material);
    this.bakedMaterials = bakedMaterials;
    if (livePieces.length) {
      retired.push(...this.livePieces);
      this.livePieces = livePieces;
    }
    this.placeRock();
    // Only once the new rock is drawn: the graphics card drops a shader nothing uses and takes long to prepare it again.
    // For the same reason the last live materials are kept while every mountain is baked.
    this.afterDraw.push(() => {
      for (const material of retired) material.dispose();
      disposeRockMaterials(retiredLive);
    });
    this.render();
  }

  /** Lays a shimmer over each rock whose shape has no baked picture yet. */
  showPending(rock: RockParts | null, baked: ReadonlyMap<string, ShapeBake>) {
    this.pending.clear();
    (rock?.shapes ?? []).forEach(({ text }, number) => {
      if (text && !baked.has(text)) this.pending.add(new THREE.Mesh(rock!.part(number).geometry, this.shimmerMaterial));
    });
    this.shimmer();
  }

  /** Draws frame after frame while anything shimmers. */
  private shimmer() {
    cancelAnimationFrame(this.shimmerFrame);
    this.shimmerMaterial.uniforms.time.value = performance.now() / 1000;
    this.render();
    if (this.pending.children.length) this.shimmerFrame = requestAnimationFrame(() => this.shimmer());
  }

  /** Renders a translucent ghost mesh while placing and a teal ring around the selected rock piece. */
  setRockPieceOverlay(selected: RockPiece | null, ghost: RockPiece | null) {
    for (const child of this.pieceOverlayGroup.children as Array<THREE.Mesh | THREE.LineLoop>) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
    this.pieceOverlayGroup.clear();
    if (selected) {
      const segs = 32;
      const pts: THREE.Vector3[] = [];
      const y = Math.max(selected.baseY, SEA_TOP) + 0.06;
      const r = selected.radius * 1.15;
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(selected.x + Math.cos(a) * r, y, -selected.y + Math.sin(a) * r));
      }
      this.pieceOverlayGroup.add(new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x38d9c0, depthTest: false }),
      ));
    }
    if (ghost) {
      const geo = buildRockPieceGeometry(ghost);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38d9c0,
        transparent: true,
        opacity: 0.42,
        wireframe: false,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 40;
      this.pieceOverlayGroup.add(mesh);
      const wire = new THREE.Mesh(
        geo.clone(),
        new THREE.MeshBasicMaterial({ color: 0x99f6e4, wireframe: true, transparent: true, opacity: 0.35 }),
      );
      wire.renderOrder = 41;
      this.pieceOverlayGroup.add(wire);
    }
    this.render();
  }

  /** Shows a sketch in place of the mountains it replaces, and picks it as ground; null shows the whole rock. The geometry stays the caller's. */
  showSketch(sketch: RockSketch | null) {
    this.sketch = sketch;
    this.terrain.remove(this.sketchMesh);
    if (sketch) {
      this.sketchMesh.geometry = sketch.geometry;
      this.terrain.add(this.sketchMesh);
    }
    this.placeRock();
    this.render();
  }

  /** Puts the rock in the view but for the mountains the sketch replaces. */
  private placeRock() {
    const replaced = this.sketch?.finished?.replaced;
    this.rock.clear();
    this.rockMeshes.forEach((meshes, number) => {
      if (meshes.length && !replaced?.has(number)) this.rock.add(...meshes);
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

  /** Draws 1-level terrace contour lines over the terrain. */
  setContours(segments: THREE.Vector3[]) {
    for (const child of this.contourGroup.children as THREE.LineSegments[]) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
    this.contourGroup.clear();
    if (segments.length > 0) {
      const material = new THREE.LineBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.55 });
      this.contourGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segments), material));
    }
    this.render();
  }

  /** Replaces the translucent walkability overlay mesh; null hides it. */
  setWalkability(geometry: THREE.BufferGeometry | null) {
    if (this.walkabilityMesh) {
      this.scene.remove(this.walkabilityMesh);
      this.walkabilityMesh.geometry.dispose();
      (this.walkabilityMesh.material as THREE.Material).dispose();
      this.walkabilityMesh = null;
    }
    if (geometry) {
      const material = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.walkabilityMesh = new THREE.Mesh(geometry, material);
      this.scene.add(this.walkabilityMesh);
    }
    this.render();
  }

  /** Tints each drawn water body with its swatch colour right on the terrain tops so bodies are easy to tell apart. */
  setWaterBodyOverlay(overlay: { texture: THREE.DataTexture; width: number; height: number } | null, opacity: number) {
    this.disposeWaterBodies();
    if (overlay) {
      const mat = new THREE.MeshBasicMaterial({
        map: overlay.texture,
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      });
      this.waterBodyMaterials = [mat, new THREE.MeshBasicMaterial({ visible: false })];
    }
    this.showWaterBodies();
    this.render();
  }

  private showWaterBodies() {
    this.waterBodies.clear();
    if (!this.waterBodyMaterials.length) return;
    for (const { geometry } of this.groundParts.values()) {
      const mesh = new THREE.Mesh(geometry, this.waterBodyMaterials);
      mesh.renderOrder = 5;
      this.waterBodies.add(mesh);
    }
  }

  private disposeWaterBodies() {
    this.waterBodyMaterials[0]?.map?.dispose();
    for (const material of this.waterBodyMaterials) material.dispose();
    this.waterBodyMaterials = [];
  }

  /** Live translucent overlay showing painted rock vegetation cells: green = lush, red = cleared. */
  setVegetationOverlay(
    config: { geometry: THREE.BufferGeometry; values: readonly number[]; width: number; height: number } | null,
  ) {
    if (this.vegetationOverlayMesh) {
      this.scene.remove(this.vegetationOverlayMesh);
      const mat = this.vegetationOverlayMesh.material as THREE.ShaderMaterial;
      (mat.uniforms.vegMap?.value as THREE.DataTexture | undefined)?.dispose();
      mat.dispose();
      this.vegetationOverlayMesh = null;
    }
    if (config) {
      const cellsWide = config.width * CELLS_PER_TILE;
      const cellsHigh = config.height * CELLS_PER_TILE;
      const rgba = new Uint8Array(cellsWide * cellsHigh * 4);
      let anyPainted = false;
      for (let cy = 0; cy < cellsHigh; cy++) {
        const srcRow = (cellsHigh - 1 - cy) * cellsWide;
        const dstRow = cy * cellsWide;
        for (let cx = 0; cx < cellsWide; cx++) {
          const v = config.values[srcRow + cx] ?? 1;
          if (v === 1) continue;
          const at = (dstRow + cx) * 4;
          rgba[at] = v === 0 ? 0 : 255;
          rgba[at + 1] = 0;
          rgba[at + 2] = 0;
          rgba[at + 3] = 255;
          anyPainted = true;
        }
      }
      if (anyPainted) {
        const texture = new THREE.DataTexture(rgba, cellsWide, cellsHigh, THREE.RGBAFormat);
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.needsUpdate = true;
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            vegMap: { value: texture },
            mapSize: { value: new THREE.Vector2(config.width, config.height) },
          },
          vertexShader: `
            varying vec3 vPos;
            void main() {
              vPos = position;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
          fragmentShader: `
            uniform sampler2D vegMap;
            uniform vec2 mapSize;
            varying vec3 vPos;
            void main() {
              vec4 cell = texture2D(vegMap, vec2(vPos.x, -vPos.z) / mapSize);
              if (cell.a < 0.5) discard;
              if (cell.r > 0.75) gl_FragColor = vec4(0.13, 0.77, 0.37, 0.5);
              else gl_FragColor = vec4(0.94, 0.27, 0.27, 0.48);
            }`,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -6,
        });
        this.vegetationOverlayMesh = new THREE.Mesh(config.geometry, mat);
        this.vegetationOverlayMesh.renderOrder = 20;
        this.scene.add(this.vegetationOverlayMesh);
      }
    }
    this.render();
  }

  /** Renders outdoor road splines and draggable control-point handles while in Roads mode. */
  setRoadOverlay(config: { roads: Path[]; selectedRoadId: string | null; mapHeight: number; heightAt: HeightAt } | null) {
    for (const child of this.roadOverlay.children) {
      const obj = child as THREE.Mesh | THREE.Line;
      obj.geometry?.dispose();
      (obj.material as THREE.Material)?.dispose();
    }
    this.roadOverlay.clear();
    this.roadHandles = [];
    if (!config) {
      this.render();
      return;
    }
    const { roads, selectedRoadId, mapHeight, heightAt } = config;
    for (const road of roads) {
      const isSelected = road.id === selectedRoadId;
      const linePoints = road.points.map(([tx, ty]) => {
        const north = mapHeight - ty;
        return new THREE.Vector3(tx, heightAt(tx, north) + OVERLAY_LIFT + 0.04, -north);
      });
      if (linePoints.length >= 2) {
        const lineMat = new THREE.LineBasicMaterial({
          color: isSelected ? 0x5eead4 : 0xfcd34d,
          transparent: !isSelected,
          opacity: isSelected ? 1 : 0.65,
        });
        this.roadOverlay.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(linePoints), lineMat));
      }
      if (isSelected) {
        road.points.forEach(([tx, ty], index) => {
          const north = mapHeight - ty;
          const handle = new THREE.Mesh(
            new THREE.SphereGeometry(0.24, 10, 8),
            new THREE.MeshBasicMaterial({ color: 0x14b8a6 }),
          );
          handle.position.set(tx, heightAt(tx, north) + OVERLAY_LIFT + 0.08, -north);
          handle.userData = { roadId: road.id, index };
          this.roadOverlay.add(handle);
          this.roadHandles.push(handle);
        });
      }
    }
    this.render();
  }

  /** Makes rock and placed meshes translucent so terrain behind tall geometry remains visible. */
  setXRay(enabled: boolean) {
    this.xRayEnabled = enabled;
    const apply = (group: THREE.Object3D | null) => {
      if (!group) return;
      group.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of materials) {
          if (!mat) continue;
          if (enabled) {
            mat.transparent = true;
            mat.opacity = 0.28;
            mat.depthWrite = false;
          } else {
            mat.opacity = 1;
            mat.depthWrite = true;
          }
          mat.needsUpdate = true;
        }
      });
    };
    apply(this.rock);
    apply(this.placed);
    this.render();
  }

  setOnZoomChange(cb: ((percent: number) => void) | null) {
    this.onZoomChange = cb;
    cb?.(Math.round((this.pixelsPerTile / this.tileSize) * 100));
  }

  /** The zoom some whole steps of a quarter tile away. From a fitted zoom between two steps, the first goes to the next step. */
  private zoomed(steps: number) {
    const step = this.tileSize / 4;
    const from = this.pixelsPerTile / step;
    const to = (steps > 0 ? Math.floor(from) : Math.ceil(from)) + steps;
    // A large map may be fitted below the smallest step; zooming out must not enlarge it.
    return THREE.MathUtils.clamp(to * step, Math.min(step, this.pixelsPerTile), this.tileSize * 8);
  }

  zoomBy(steps: number) {
    this.fitted = false;
    this.pixelsPerTile = this.zoomed(steps);
    this.onZoomChange?.(Math.round((this.pixelsPerTile / this.tileSize) * 100));
    this.render();
  }

  fitView() {
    this.fitted = true;
    this.fit();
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
    cancelAnimationFrame(this.frame);
    for (const free of this.afterDraw.splice(0)) free();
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
    if (this.walkabilityMesh) {
      this.scene.remove(this.walkabilityMesh);
      this.walkabilityMesh.geometry.dispose();
      (this.walkabilityMesh.material as THREE.Material).dispose();
      this.walkabilityMesh = null;
    }
    if (this.vegetationOverlayMesh) {
      this.scene.remove(this.vegetationOverlayMesh);
      const mat = this.vegetationOverlayMesh.material as THREE.ShaderMaterial;
      (mat.uniforms.vegMap?.value as THREE.DataTexture | undefined)?.dispose();
      mat.dispose();
      this.vegetationOverlayMesh = null;
    }
    cancelAnimationFrame(this.hoverFrame);
    this.disposeWaterBodies();
    for (const line of this.overlay.children as THREE.LineLoop[]) line.geometry.dispose();
    for (const child of this.contourGroup.children as THREE.LineSegments[]) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
    for (const child of this.roadOverlay.children) {
      const obj = child as THREE.Mesh | THREE.Line;
      obj.geometry?.dispose();
      (obj.material as THREE.Material)?.dispose();
    }
    for (const child of this.pieceOverlayGroup.children as Array<THREE.Mesh | THREE.LineLoop>) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
    for (const child of this.pieceHitGroup.children as THREE.Mesh[]) {
      (child.material as THREE.Material).dispose();
    }
    this.pieceHitGroup.clear();
    this.overlayMaterial.dispose();
    cancelAnimationFrame(this.shimmerFrame);
    this.shimmerMaterial.dispose();
    for (const material of [...this.bakedMaterials.values(), ...this.livePieces]) material.dispose();
    disposeRockMaterials(this.live?.materials ?? []);
    for (const mesh of this.groundParts.values()) mesh.geometry.dispose();
    this.flatMaterial.dispose();
    this.groundMaterial?.dispose();
    this.renderer.dispose();
    canvas.remove();
  }

  /** Shows the whole map, from the sea's edge to its highest top, as large as fits in whole screen pixels per tile. */
  private fit() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!this.map || width === 0 || height === 0) return;
    const { width: columns, height: rows, relief } = this.map;
    // Only what rises past the map's north edge, its last row, needs room above it.
    const top = relief ? tileLevels(relief, columns).reduce((most, level, tile) => Math.max(most, level - (rows - 1 - Math.floor(tile / columns))), 0) : 0;
    const screenHeight = rows + top;
    const pixels = window.devicePixelRatio;
    const fits = Math.min(width / this.map.width, height / screenHeight);
    this.pixelsPerTile = Math.max(1, Math.floor(fits * pixels)) / pixels;
    this.focus.set(this.map.width / 2, screenHeight / 2);
    this.onZoomChange?.(Math.round((this.pixelsPerTile / this.tileSize) * 100));
  }

  private hoverFrame = 0;
  /** The frame that will draw the view; all changes before it are drawn together. */
  private frame = 0;
  /** The size and pixel ratio the canvas was last sized for. */
  private drawnSize = '';
  /** What to free once the next frame no longer shows it. */
  private afterDraw: (() => void)[] = [];

  /** Draws the view on the next frame, once however much changed. */
  private render() {
    this.picked = null;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (width === 0 || height === 0) return;
    const size = `${width}x${height}@${window.devicePixelRatio}`;
    if (size !== this.drawnSize) this.renderer.setSize(width, height, false);
    this.drawnSize = size;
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
    if (this.xRayEnabled) {
      // Keep newly added rock/placed bakes translucent when X-Ray is active.
      this.rock?.traverse((c) => {
        const m = (c as THREE.Mesh).material as THREE.Material | undefined;
        if (m && m.opacity !== 0.28) { m.transparent = true; m.opacity = 0.28; m.depthWrite = false; }
      });
    }
    this.renderer.render(this.scene, this.camera);
    for (const free of this.afterDraw.splice(0)) free();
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
      if (this.pressing && PICKING_TOOLS.has(useEditorStore.getState().activeTool))
        return pickGameView(this.terrain, screen, map, this.tileSize, this.placed);
      if (this.picked?.x !== clientX || this.picked.y !== clientY)
        this.picked = { x: clientX, y: clientY, point: pickGameView(this.terrain, screen, map, this.tileSize) };
      return this.picked.point;
    }
    const north = screen.y - this.strokeHeight;
    if (screen.x < 0 || screen.x >= map.width || north < 0 || north >= map.height) return null;
    return { x: screen.x * this.tileSize, y: (map.height - north) * this.tileSize };
  };

  private pick(clientX: number, clientY: number) {
    return this.worldAt(clientX, clientY);
  }

  /** The ground last picked and the pointer position it is for, until the view changes. */
  private picked: { x: number; y: number; point: WorldPoint | null } | null = null;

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

    const state = useEditorStore.getState();

    // Alt + click samples the material, level, or rock type under the cursor.
    if (event.altKey && event.button === 0 && this.map) {
      const hit = this.worldAt(event.clientX, event.clientY);
      if (hit) {
        const tx = Math.floor(hit.x / this.tileSize);
        const ty = Math.floor(hit.y / this.tileSize);
        const cellSize = this.tileSize / CELLS_PER_TILE;
        const cell = Math.floor(hit.y / cellSize) * this.map.width * CELLS_PER_TILE + Math.floor(hit.x / cellSize);
        if (isRockBrush(state.activeTool)) {
          const rockType = this.map.relief?.rockTypes?.[cell];
          if (rockType) state.setMountainRockType(rockType);
        } else if (state.activeTool === 'elevationBrush') {
          const level = this.map.relief ? tileLevels(this.map.relief, this.map.width)[(this.map.height - 1 - ty) * this.map.width + tx] ?? 0 : 0;
          state.setElevationLevel(Math.max(0, level));
          if (level > 0) state.setTerraceRockType(this.map.relief!.cliffTypes?.[cell] || null);
        } else if (state.activeTool === 'terrain') {
          const ground = this.map.layers.find((layer) => usesGroundWeights(this.map!, layer));
          let best: { terrainId: string; weight: number } | null = null;
          for (const { terrainId, weights } of ground?.groundWeights?.materials ?? []) {
            if (weights[cell] > (best?.weight ?? 0)) best = { terrainId, weight: weights[cell] };
          }
          if (best) state.setSelectedTerrain(best.terrainId);
        }
      }
      return;
    }

    // Scenery scatter brush: places randomized instances inside the radius while respecting spacing & walkability.
    if (
      state.outdoorMode === 'place' &&
      state.outdoorPlaceTab === 'objects' &&
      state.outdoorScatterEnabled &&
      state.selectedObjectId &&
      event.button === 0 &&
      this.map
    ) {
      const hit = this.worldAt(event.clientX, event.clientY);
      if (!hit) return;
      const layer =
        state.currentMap?.layers.find((entry) => entry.id === state.selectedLayerId && entry.kind === 'object') ??
        state.currentMap?.layers.find((entry) => entry.kind === 'object');
      if (!layer) return;

      const grid = computeOutdoorWalkability(this.map, state.buildings, this.tileSize);
      const radiusPx = state.outdoorScatterRadius * this.tileSize;
      const spacingPx = state.outdoorScatterSpacing * this.tileSize;
      const existing: Array<{ x: number; y: number }> = (layer.objectInstances ?? []).map((item) => ({ x: item.x, y: item.y }));

      let placed = 0;
      const maxAttempts = state.outdoorScatterCount * 12;
      for (let attempt = 0; attempt < maxAttempts && placed < state.outdoorScatterCount; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = Math.sqrt(Math.random()) * radiusPx;
        const px = Math.round(hit.x + Math.cos(angle) * dist);
        const py = Math.round(hit.y + Math.sin(angle) * dist);
        const tx = Math.floor(px / this.tileSize);
        const ty = Math.floor(py / this.tileSize);
        if (tx < 0 || tx >= this.map.width || ty < 0 || ty >= this.map.height) continue;
        const kind = grid[ty * this.map.width + tx];
        if (kind === 'sea' || kind === 'building') continue;
        if (state.outdoorScatterSkipRock && kind === 'rock') continue;
        if (state.outdoorScatterSkipWater && kind === 'water') continue;
        if (existing.some((pt) => Math.hypot(pt.x - px, pt.y - py) < spacingPx)) continue;

        state.placeObjectInstance(layer.id, px, py, state.selectedObjectId);
        existing.push({ x: px, y: py });
        placed++;
      }
      return;
    }

    // Road spline editing directly on the terrain surface.
    if (state.outdoorMode === 'roads' && this.map) {
      const screen = this.screenPoint(event.clientX, event.clientY);
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((screen.x - this.focus.x) * this.pixelsPerTile) / (this.renderer.domElement.clientWidth / 2),
          ((screen.y - this.focus.y) * this.pixelsPerTile) / (this.renderer.domElement.clientHeight / 2),
        ),
        this.camera,
      );
      const handleHits = raycaster.intersectObjects(this.roadHandles, false);
      if (handleHits.length > 0) {
        const { roadId, index } = handleHits[0].object.userData as { roadId: string; index: number };
        if (event.button === 2) {
          const road = state.currentMap?.spatialPrimitives?.paths?.find((entry) => entry.id === roadId);
          if (road && road.points.length > 2) {
            state.updateRoadPath(roadId, { points: road.points.filter((_, i) => i !== index) });
          }
          return;
        }
        if (event.button === 0) {
          this.draggingRoadHandle = { roadId, index };
          return;
        }
      }
      if (event.button === 0) {
        const hit = this.worldAt(event.clientX, event.clientY);
        if (!hit) return;
        const point: [number, number] = [
          Number((hit.x / this.tileSize).toFixed(2)),
          Number((hit.y / this.tileSize).toFixed(2)),
        ];
        const existing = state.currentMap?.spatialPrimitives?.paths?.find((entry) => entry.id === state.selectedRoadId);
        if (existing) {
          state.updateRoadPath(existing.id, { points: [...existing.points, point] });
        } else {
          const surface = newRoadSurface();
          state.addRoadPath({
            id: `road-${Date.now()}`,
            name: 'New Road',
            points: [point],
            closed: false,
            width: 1.5,
            tags: ['island-road', `surface:${surface}`],
          });
        }
        return;
      }
      return;
    }

    // Standalone rock piece placement / selection / dragging / deletion.
    if (state.activeTool === 'elevationPiece' && this.map) {
      const elevationLayer = state.currentMap?.layers.find((entry) => entry.kind === 'elevation');
      const relief = state.currentMap?.relief;
      if (!elevationLayer || !relief || elevationLayer.locked) return;

      // Raycast existing piece hit meshes.
      this.pieceHitGroup.updateMatrixWorld(true);
      const screen = this.screenPoint(event.clientX, event.clientY);
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((screen.x - this.focus.x) * this.pixelsPerTile) / (this.renderer.domElement.clientWidth / 2),
          ((screen.y - this.focus.y) * this.pixelsPerTile) / (this.renderer.domElement.clientHeight / 2),
        ),
        this.camera,
      );
      const pieceHits = raycaster.intersectObjects(this.pieceHitGroup.children, false);
      if (pieceHits.length > 0) {
        const pieceId = pieceHits[0].object.userData.rockPieceId as string;
        const piece = relief.rockPieces?.find((entry) => entry.id === pieceId);
        if (piece) {
          if (event.button === 2) {
            const next = structuredClone(relief);
            next.rockPieces = (next.rockPieces ?? []).filter((entry) => entry.id !== pieceId);
            state.commitElevation(state.currentMap!.id, elevationLayer.id, relief, next);
            if (state.selectedRockPieceId === pieceId) state.setSelectedRockPieceId(null);
            return;
          }
          if (event.button === 0) {
            state.setSelectedRockPieceId(pieceId);
            const hit = this.worldAt(event.clientX, event.clientY);
            if (hit) {
              const wx = hit.x / this.tileSize;
              const wy = this.map.height - hit.y / this.tileSize;
              this.draggingPiece = {
                id: pieceId,
                layerId: elevationLayer.id,
                mapId: state.currentMap!.id,
                previous: structuredClone(relief),
                offsetX: piece.x - wx,
                offsetY: piece.y - wy,
                moved: false,
              };
            }
            return;
          }
        }
      }

      if (event.button === 0) {
        // Deselect if clicking empty ground while one is selected, OR place a new piece.
        if (state.selectedRockPieceId) {
          state.setSelectedRockPieceId(null);
          return;
        }
        const hit = this.worldAt(event.clientX, event.clientY);
        if (!hit) return;
        const x = Number((hit.x / this.tileSize).toFixed(2));
        const y = Number((this.map.height - hit.y / this.tileSize).toFixed(2));
        const tx = Math.floor(hit.x / this.tileSize);
        const ty = Math.floor(hit.y / this.tileSize);
        const level = tileLevels(relief, this.map.width)[(this.map.height - 1 - ty) * this.map.width + tx] ?? 0;
        const baseY = level < 0 ? SEA_TOP - ROCK_PIECE_DEFAULTS[state.rockPieceShape].sink : level;
        const rockTypeId = state.mountainRockType ?? useTerrainStore.getState().palette?.rockTypes?.[0]?.id ?? 'base:limestone';
        const newPiece: RockPiece = {
          id: `piece-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          x,
          y,
          baseY,
          shape: state.rockPieceShape,
          rockTypeId,
          radius: state.rockPieceRadius,
          height: state.rockPieceHeight,
          rotation: state.rockPieceRotation,
          seed: state.rockPieceSeed,
        };
        const next = structuredClone(relief);
        next.rockPieces = [...(next.rockPieces ?? []), newPiece];
        state.commitElevation(state.currentMap!.id, elevationLayer.id, relief, next);
        state.setRockPieceSeed(state.rockPieceSeed + 1);
      }
      return;
    }

    this.pressing = true;
    try {
      const start = this.map && this.worldAt(event.clientX, event.clientY);
      if (!start || !this.map) return;
      if (BRUSH_TOOLS.has(state.activeTool) && state.activeTool !== 'elevationVegetation') {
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
      return;
    } else if (this.draggingRoadHandle && this.map) {
      const hit = this.worldAt(event.clientX, event.clientY);
      if (hit) {
        const state = useEditorStore.getState();
        const road = state.currentMap?.spatialPrimitives?.paths?.find(
          (entry) => entry.id === this.draggingRoadHandle!.roadId,
        );
        if (road) {
          const nextPoints = road.points.map((pt, i): [number, number] =>
            i === this.draggingRoadHandle!.index
              ? [Number((hit.x / this.tileSize).toFixed(2)), Number((hit.y / this.tileSize).toFixed(2))]
              : pt,
          );
          state.updateRoadPath(road.id, { points: nextPoints });
        }
      }
    } else if (this.draggingPiece && this.map) {
      const hit = this.worldAt(event.clientX, event.clientY);
      if (hit) {
        const wx = hit.x / this.tileSize;
        const wy = this.map.height - hit.y / this.tileSize;
        const nx = Number((wx + this.draggingPiece.offsetX).toFixed(2));
        const ny = Number((wy + this.draggingPiece.offsetY).toFixed(2));
        const state = useEditorStore.getState();
        const before = state.elevationDraft ?? this.draggingPiece.previous;
        const draft = { ...before, rockPieces: structuredClone(before.rockPieces) };
        const piece = draft.rockPieces?.find((entry) => entry.id === this.draggingPiece!.id);
        if (piece) {
          piece.x = nx;
          piece.y = ny;
          const tx = Math.max(0, Math.min(this.map.width - 1, Math.floor(nx)));
          const ty = Math.max(0, Math.min(this.map.height - 1, this.map.height - 1 - Math.floor(ny)));
          const level = tileLevels(draft, this.map.width)[(this.map.height - 1 - ty) * this.map.width + tx] ?? 0;
          piece.baseY = level < 0 ? SEA_TOP - ROCK_PIECE_DEFAULTS[piece.shape].sink : level;
          this.draggingPiece.moved = true;
          state.setElevationDraft(draft);
        }
      }
    } else this.input.move(event);
    // While a tool is held, what follows the pointer is worked out once a frame, for where the pointer is then.
    if (!this.toolHeld) return this.onHover(this.pick(event.clientX, event.clientY));
    this.hoverFrame ||= requestAnimationFrame(() => {
      this.hoverFrame = 0;
      if (this.lastPointer) this.onHover(this.pick(this.lastPointer.x, this.lastPointer.y));
    });
  };

  private onPointerUp = (event: PointerEvent) => {
    this.renderer.domElement.releasePointerCapture(event.pointerId);
    if (this.drag) {
      this.drag = null;
      this.setCursor();
      return;
    }
    if (this.draggingRoadHandle) {
      this.draggingRoadHandle = null;
      return;
    }
    if (this.draggingPiece) {
      const drag = this.draggingPiece;
      this.draggingPiece = null;
      const state = useEditorStore.getState();
      const draft = state.elevationDraft;
      state.setElevationDraft(null);
      if (drag.moved && draft) {
        state.commitElevation(drag.mapId, drag.layerId, drag.previous, draft);
      }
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
    this.fitted = false;
    this.pixelsPerTile = this.zoomed(event.deltaY < 0 ? 1 : -1);
    this.focus.addScaledVector(offset, 1 / before - 1 / this.pixelsPerTile);
    this.onZoomChange?.(Math.round((this.pixelsPerTile / this.tileSize) * 100));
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
    } else if ((event.key === '[' || event.key === ']') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const delta = event.key === ']' ? 1 : -1;
      const state = useEditorStore.getState();
      if (isRockBrush(state.activeTool)) {
        state.setMountainRadius(state.mountainRadius + delta * 0.5);
      } else if (state.activeTool === 'elevationBrush' || state.activeTool === 'elevationLedge') {
        state.setElevationRadius(state.elevationRadius + delta);
      } else if (state.activeTool === 'terrain') {
        state.setBrushSize(state.brushSize + delta);
      } else if (state.activeTool === 'waterBrush' || state.activeTool === 'waterErase') {
        state.setWaterBrushRadius(state.waterBrushRadius + delta * 2);
      }
    }
  };

  private onKeyUp = (event: KeyboardEvent) => {
    if (event.code !== 'Space') return;
    this.spaceHeld = false;
    this.setCursor();
  };

  private preventMenu = (event: Event) => event.preventDefault();
}
