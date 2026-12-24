import { useCallback, useEffect, useRef } from 'react';
import { useToast } from '@chakra-ui/react';
import { Graphics } from 'pixi.js';
import type { Viewport } from 'pixi-viewport';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { cliffLines } from '../../../lib/cliffLine';
import { cliffLedgeAt, defaultCliffType } from '../../../lib/cliffTypes';
import { islandSlope } from '../../../lib/islandRelief';
import { waterCells } from '../../../lib/mapGameMesh';
import {
  eraseElevationAccess,
  paintCliffLedges,
  placeElevationLadder,
  paintElevation,
  placeElevationRamp,
} from '../../../lib/mapElevation';
import { CELLS_PER_TILE } from '../../../lib/groundWeights';
import {
  brushRockHeights,
  brushRockVegetation,
  groundTexels,
  levelRockHeights,
  smoothRockHeights,
  storeRockHeights,
  TEXELS_PER_TILE,
} from '../../../lib/rockHeights';
import { useEditorStore } from '../../../store/useEditorStore';
import { useTerrainStore } from '../../../store/useTerrainStore';
import type { MapRelief } from '../../../types/schema';

type Point = { x: number; y: number };
type Stroke = {
  mapId: string;
  layerId: string;
  previous: MapRelief;
  relief: MapRelief;
  /** The pointer's last place, in the flat view's world pixels. */
  last: Point;
  /** Paints the stroke from one place of the pointer to the next, returning whether anything changed. */
  paint: (relief: MapRelief, from: Point, to: Point) => boolean;
  changed: boolean;
  /** The frame that will show what the level brush painted since the last one. */
  frame?: number;
  /** A rock brush's work while it is held: it acts on its own each frame, not as the pointer moves. */
  growth?: Growth;
};
type Growth = {
  /** The pointer, in the flat view's world pixels. */
  world: Point;
  /** Rock heights as grown so far, unrounded, so slow growth at the brush's edge adds up. */
  exact: Float32Array;
  ground: Float32Array;
  lower: boolean;
  /** The height the Flatten brush evens to, in texels: that of the first rock the stroke meets. */
  flattenTo?: number;
  time: number;
  frame: number;
};

/** Rock the Mountain brush grows per second at full strength, in texels: four levels. */
const MOUNTAIN_RATE = 4 * TEXELS_PER_TILE;
/** How fast the Flatten and Set level brushes move rock at full strength, in texels per second: sixteen levels. */
const LEVELLING_RATE = 16 * TEXELS_PER_TILE;
/** How fast the Smooth brush works at full strength: the times per second it would average the rock out. */
const SMOOTHING_RATE = 30;

export function useElevationEditor(viewport: Viewport | null, requestRender: () => void) {
  const map = useEditorStore((state) => state.currentMap);
  const selectedLayerId = useEditorStore((state) => state.selectedLayerId);
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? DEFAULT_TILE_SIZE);
  const activeTool = useEditorStore((state) => state.activeTool);
  const layer = map?.layers.find((item) => item.kind === 'elevation');
  const toast = useToast();
  const stroke = useRef<Stroke | null>(null);
  const preview = useEditorStore((state) => state.elevationDraft);
  // The game view covers the flat view and shows the elevation itself.
  const covered = useEditorStore((state) => state.showGameView && state.shownMap?.metadata?.locationType !== 'Indoor');
  const setPreview = useEditorStore((state) => state.setElevationDraft);
  const graphics = useRef<Graphics | null>(null);

  const toCell = useCallback(
    (world: Point, width: number, height: number): Point | null => {
      const x = Math.floor(world.x / tileSize);
      const row = Math.floor(world.y / tileSize);
      return x >= 0 && x < width && row >= 0 && row < height ? { x, y: height - 1 - row } : null;
    },
    [tileSize],
  );

  const cancel = useCallback(() => {
    const frame = stroke.current?.growth?.frame ?? stroke.current?.frame;
    if (frame) cancelAnimationFrame(frame);
    stroke.current = null;
    setPreview(null);
  }, [setPreview]);

  const end = useCallback(() => {
    const draft = stroke.current;
    if (!draft) return false;
    cancel();
    if (draft.changed) {
      useEditorStore
        .getState()
        .commitElevation(draft.mapId, draft.layerId, draft.previous, draft.relief);
    }
    return true;
  }, [cancel]);

  useEffect(() => {
    const release = (event: PointerEvent) => {
      if (event.button === 0 || event.button === 2) end();
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [cancel, end]);

  useEffect(() => cancel(), [map?.id, map?.relief, selectedLayerId, activeTool, cancel]);

  useEffect(() => {
    if (!viewport) return;
    const overlay = new Graphics();
    overlay.eventMode = 'none';
    graphics.current = viewport.addChild(overlay);
    return () => {
      graphics.current = null;
      if (!overlay.destroyed) overlay.destroy();
      requestRender();
    };
  }, [viewport, requestRender]);

  useEffect(() => {
    const overlay = graphics.current;
    if (!overlay || overlay.destroyed || covered) return;
    overlay.clear();
    const draft = stroke.current;
    const relief =
      draft?.previous === map?.relief && draft?.layerId === layer?.id
        ? (preview ?? map?.relief)
        : map?.relief;
    if (map && layer?.visible && relief) {
      drawElevation(overlay, relief, map.width, map.height, tileSize, layer.id === selectedLayerId);
    }
    requestRender();
  }, [viewport, map, layer, selectedLayerId, preview, tileSize, covered, requestRender]);

  /** Starts a stroke or places a ramp or ladder; `secondary` is a right-click, which no elevation tool takes yet. */
  const begin = useCallback(
    (world: Point, secondary = false) => {
      const state = useEditorStore.getState();
      const current = state.currentMap;
      const selected = current?.layers.find((item) => item.id === state.selectedLayerId);
      if (!current || selected?.kind !== 'elevation') return false;
      if (secondary && state.activeTool !== 'elevationMountain' && state.activeTool !== 'elevationVegetation' && state.activeTool !== 'elevationLedge') return false;
      const { width, height, relief } = current;
      const cell = toCell(world, width, height);
      if (!cell || !relief || !selected.visible || selected.locked) return true;

      // These brushes replace only their own cell arrays and leave the rest of the relief as it is, so they need no copy.
      const next = state.activeTool === 'elevationBrush' || state.activeTool === 'elevationLedge' ? { ...relief } : structuredClone(relief);
      const startStroke = (paint: Stroke['paint']) => {
        const changed = paint(next, world, world);
        stroke.current = { mapId: current.id, layerId: selected.id, previous: relief, relief: next, last: world, paint, changed };
        if (changed) setPreview(next, true);
      };
      const radius = state.elevationRadius;
      switch (state.activeTool) {
        case 'elevationBrush': {
          const level = state.elevationLevel;
          const inTiles = ({ x, y }: Point) => ({ x: x / tileSize, north: height - y / tileSize });
          const water = waterCells(current, tileSize);
          // The default is not stored, so those cliffs follow it.
          const picked = state.terraceRockType;
          const type = picked && picked !== defaultCliffType(current.relief, useTerrainStore.getState().palette) ? picked : '';
          startStroke((target, from, to) =>
            paintElevation(target, width, height, inTiles(from), inTiles(to), radius, level, water, type));
          break;
        }
        case 'elevationLedge': {
          const inTiles = ({ x, y }: Point) => ({ x: x / tileSize, north: height - y / tileSize });
          const water = waterCells(current, tileSize);
          startStroke((target, from, to) =>
            paintCliffLedges(target, width, height, inTiles(from), inTiles(to), radius, !secondary, water));
          break;
        }
        case 'elevationVegetation': {
          if (!next.rockHeights) {
            toast({ title: 'Paint some rock first before adding or removing vegetation.', status: 'info', duration: 2200 });
            break;
          }
          const cells = width * height * CELLS_PER_TILE ** 2;
          const cellsWide = width * CELLS_PER_TILE;
          const veg = next.rockVegetation ?? (next.rockVegetation = new Array<number>(cells).fill(1));
          const ground = groundTexels(next, width, height);
          const heights = next.rockHeights;
          const value = secondary ? 0 : state.rockVegetationValue;
          const paintVeg = (worldPos: Point) => {
            const { mountainRadius, mountainHardness } = useEditorStore.getState();
            const cellSize = tileSize / CELLS_PER_TILE;
            const brush = {
              centre: { x: worldPos.x / cellSize, y: worldPos.y / cellSize },
              radius: mountainRadius * CELLS_PER_TILE,
              hardness: mountainHardness,
            };
            return brushRockVegetation(veg, heights, ground, cellsWide, brush, value);
          };
          const changed = paintVeg(world);
          const growth: Growth = {
            world,
            exact: new Float32Array(0),
            ground,
            lower: secondary,
            time: performance.now(),
            frame: 0,
          };
          const draft: Stroke = {
            mapId: current.id, layerId: selected.id, previous: relief, relief: next, last: world,
            paint: () => false, changed, growth,
          };
          stroke.current = draft;
          if (changed) setPreview(next);
          const tick = () => {
            if (stroke.current !== draft) return;
            if (paintVeg(growth.world)) {
              draft.changed = true;
              setPreview(next);
            }
            growth.frame = requestAnimationFrame(tick);
          };
          growth.frame = requestAnimationFrame(tick);
          break;
        }
        case 'elevationMountain':
        case 'elevationFlatten':
        case 'elevationSetLevel':
        case 'elevationSmooth': {
          const tool = state.activeTool;
          const raises = (tool === 'elevationMountain' && !secondary) || tool === 'elevationSetLevel';
          if (!raises && !next.rockHeights) break;
          const type = state.mountainRockType ?? useTerrainStore.getState().palette?.rockTypes?.[0]?.id;
          if (!type && raises) {
            toast({ title: 'Raising rock needs a rock type in the terrain palette.', status: 'warning', duration: 2800 });
            break;
          }
          const cells = width * height * CELLS_PER_TILE ** 2;
          const heights = next.rockHeights ?? (next.rockHeights = new Array(cells).fill(0));
          const types = next.rockTypes ?? (next.rockTypes = new Array<string>(cells).fill(''));
          const growth: Growth = {
            world,
            exact: Float32Array.from(heights),
            ground: groundTexels(next, width, height),
            lower: secondary,
            time: performance.now(),
            frame: 0,
          };
          const draft: Stroke = {
            mapId: current.id, layerId: selected.id, previous: relief, relief: next, last: world,
            paint: () => false, changed: false, growth,
          };
          stroke.current = draft;
          const grow = (time: number) => {
            if (stroke.current !== draft) return;
            const seconds = Math.min(0.1, (time - growth.time) / 1000);
            growth.time = time;
            const { mountainRadius, mountainStrength, mountainHardness, mountainLevel } = useEditorStore.getState();
            const cellSize = tileSize / CELLS_PER_TILE;
            const cellsWide = width * CELLS_PER_TILE;
            const centre = { x: growth.world.x / cellSize, y: growth.world.y / cellSize };
            const brush = { centre, radius: mountainRadius * CELLS_PER_TILE, hardness: mountainHardness };
            const { exact, ground } = growth;
            const work = mountainStrength * seconds;
            let retyped = false;
            if (tool === 'elevationMountain')
              retyped = brushRockHeights(exact, ground, cellsWide, brush, MOUNTAIN_RATE * work * (growth.lower ? -1 : 1), types, type ?? '');
            else if (tool === 'elevationSetLevel')
              levelRockHeights(exact, ground, cellsWide, brush, LEVELLING_RATE * work, mountainLevel * TEXELS_PER_TILE, types, type!);
            else if (tool === 'elevationSmooth') smoothRockHeights(exact, ground, cellsWide, brush, 1 - Math.exp(-SMOOTHING_RATE * work));
            else {
              const under = Math.floor(centre.y) * cellsWide + Math.floor(centre.x);
              if (growth.flattenTo === undefined && exact[under] > ground[under]) growth.flattenTo = exact[under];
              if (growth.flattenTo !== undefined)
                levelRockHeights(exact, ground, cellsWide, brush, LEVELLING_RATE * work, growth.flattenTo, types, null);
            }
            if (storeRockHeights(growth.exact, heights, types) || retyped) {
              draft.changed = true;
              setPreview(next);
            }
            growth.frame = requestAnimationFrame(grow);
          };
          growth.frame = requestAnimationFrame(grow);
          break;
        }
        case 'elevationRamp':
          if (placeElevationRamp(next, width, cell, state.elevationRampDirection)) {
            state.commitElevation(current.id, selected.id, relief, next);
          } else {
            toast({
              title:
                'Place the ramp on its lower tile with flat ground at both ends, one level apart.',
              status: 'warning',
              duration: 2800,
            });
          }
          break;
        case 'elevationLadder':
          if (next.ladders.some((foot) => foot.x === cell.x && foot.y === cell.y)) break;
          if (placeElevationLadder(next, width, cell)) {
            state.commitElevation(current.id, selected.id, relief, next);
          } else {
            toast({
              title:
                'Place the ladder at the foot of a straight north-facing rise, one level high.',
              status: 'warning',
              duration: 2800,
            });
          }
          break;
        case 'elevationErase':
          if (eraseElevationAccess(next, width, cell))
            state.commitElevation(current.id, selected.id, relief, next);
          break;
        default:
          return false;
      }
      return true;
    },
    [toCell, toast, setPreview, tileSize],
  );

  const move = useCallback(
    (world: Point) => {
      const draft = stroke.current;
      const current = useEditorStore.getState().currentMap;
      if (!draft || !current || draft.mapId !== current.id) return false;
      if (draft.growth) {
        draft.growth.world = world;
        return true;
      }
      if (draft.paint(draft.relief, draft.last, world)) {
        draft.changed = true;
        // Drawn once a frame, however often the pointer reports.
        draft.frame ??= requestAnimationFrame(() => {
          draft.frame = undefined;
          setPreview(draft.relief, true);
        });
      }
      draft.last = world;
      return true;
    },
    [setPreview],
  );

  return { begin, move, end };
}

function drawElevation(
  graphics: Graphics,
  relief: MapRelief,
  width: number,
  height: number,
  size: number,
  editing: boolean,
) {
  if (editing) {
    const palette = [0x89ac6a, 0xe2c45d, 0xf69c54, 0xec7777, 0xbda4eb];
    const cellsWide = width * CELLS_PER_TILE;
    const cell = size / CELLS_PER_TILE;
    const cells = relief.levelCells;
    // Runs of one level along a row of cells are one rectangle, and each level is filled at once.
    const runs = new Map<number, [number, number, number][]>();
    for (let start = 0, at = 1; at <= cells.length; at++) {
      if (at % cellsWide !== 0 && cells[at] === cells[start]) continue;
      if (!runs.has(cells[start])) runs.set(cells[start], []);
      runs.get(cells[start])!.push([start % cellsWide, Math.floor(start / cellsWide), at - start]);
      start = at;
    }
    for (const [level, rows] of runs) {
      for (const [x, y, length] of rows) graphics.rect(x * cell, y * cell, length * cell, cell);
      graphics.fill({ color: level < 0 ? 0x59a5ed : palette[level % palette.length], alpha: level === 0 ? 0.14 : 0.45 });
    }
  }
  if (relief.rockHeights) drawRock(graphics, relief, width, height, size);
  const cliffs = cliffLines(width, height, relief, [0, 0, width, height]);
  const at = (x: number, north: number): [number, number] => [x * size, (height - north) * size];
  // A dark strip for the face, on the low side of the line.
  for (const line of cliffs) {
    for (let index = 1; index < line.length; index++) {
      const [a, b] = [line[index - 1], line[index]];
      const span = Math.min(0.5, 0.13 + 0.09 * (a.top - a.below));
      const length = Math.hypot(b.x - a.x, b.north - a.north) || 1;
      const square = [(b.north - a.north) / length, (a.x - b.x) / length] as const;
      const [ax, an] = a.out ?? square;
      const [bx, bn] = b.out ?? square;
      graphics.poly([
        ...at(a.x, a.north),
        ...at(b.x, b.north),
        ...at(b.x + bx * span, b.north + bn * span),
        ...at(a.x + ax * span, a.north + an * span),
      ]);
    }
  }
  graphics.fill({ color: 0x30231c, alpha: 0.82 });
  for (const [first, ...rest] of cliffs) {
    graphics.moveTo(...at(first.x, first.north));
    for (const point of rest) graphics.lineTo(...at(point.x, point.north));
  }
  graphics.stroke({ color: 0xe5b584, width: 1.5 });
  for (const line of cliffs) {
    for (let index = 1; index < line.length; index++) {
      const [a, b] = [line[index - 1], line[index]];
      if (a.ramp || b.ramp) continue;
      const midX = (a.x + b.x) / 2;
      const midNorth = (a.north + b.north) / 2;
      const length = Math.hypot(b.x - a.x, b.north - a.north) || 1;
      const [nx, ny] = [(b.north - a.north) / length, (a.x - b.x) / length];
      if (!cliffLedgeAt(width, height, relief, midX, midNorth, nx, ny, (a.top + b.top) / 2)) continue;
      graphics.moveTo(...at(a.x, a.north));
      graphics.lineTo(...at(b.x, b.north));
    }
  }
  graphics.stroke({ color: 0xfff3b0, width: 3 });
  relief.slopes.forEach((slope, index) => {
    if (slope === islandSlope.flat) return;
    const x = ((index % width) + 0.5) * size;
    const y = (height - 0.5 - Math.floor(index / width)) * size;
    const dx =
      slope === islandSlope.risesEast ? size / 4 : slope === islandSlope.risesWest ? -size / 4 : 0;
    const dy = dx === 0 ? -size / 4 : 0;
    graphics
      .moveTo(x - dx, y - dy)
      .lineTo(x + dx, y + dy)
      .lineTo(x + dy / 2, y - dx / 2)
      .moveTo(x + dx, y + dy)
      .lineTo(x - dy / 2, y + dx / 2);
  });
  graphics.stroke({ color: 0xf5f7ff, width: 1.5 });
  for (const { x, y } of relief.ladders) {
    const left = (x + 0.25) * size;
    const right = (x + 0.75) * size;
    const top = (height - y - 1.25) * size;
    graphics.moveTo(left, top).lineTo(left, top + size / 2);
    graphics.moveTo(right, top).lineTo(right, top + size / 2);
    for (const rung of [1, 2, 3]) {
      graphics.moveTo(left, top + (rung * size) / 8).lineTo(right, top + (rung * size) / 8);
    }
  }
  graphics.stroke({ color: 0xffd271, width: 1.5 });
}

/** Rock heights this high or more show the lightest grey in the flat view: eight levels. */
const ROCK_SHADE_TOP = 8 * TEXELS_PER_TILE;

/** Rock above the ground as grey cells, lighter the higher it stands; runs of one shade along a row are one rectangle. */
function drawRock(graphics: Graphics, relief: MapRelief, width: number, height: number, size: number) {
  const heights = relief.rockHeights!;
  const ground = groundTexels(relief, width, height);
  const cellsWide = width * CELLS_PER_TILE;
  const cell = size / CELLS_PER_TILE;
  const shades = new Map<number, Array<[number, number, number]>>();
  for (let cy = 0; cy < heights.length / cellsWide; cy++) {
    let runStart = 0;
    let runShade = -1;
    for (let cx = 0; cx <= cellsWide; cx++) {
      const index = cy * cellsWide + cx;
      const shade =
        cx < cellsWide && heights[index] > ground[index]
          ? Math.round(Math.min(1, heights[index] / ROCK_SHADE_TOP) * 15)
          : -1;
      if (shade === runShade) continue;
      if (runShade >= 0) {
        if (!shades.has(runShade)) shades.set(runShade, []);
        shades.get(runShade)!.push([runStart, cy, cx - runStart]);
      }
      runStart = cx;
      runShade = shade;
    }
  }
  for (const [shade, runs] of shades) {
    for (const [x, y, length] of runs) graphics.rect(x * cell, y * cell, length * cell, cell);
    const grey = Math.round(0x50 + (shade / 15) * (0xf0 - 0x50));
    graphics.fill({ color: (grey << 16) | (grey << 8) | grey, alpha: 0.8 });
  }
}
