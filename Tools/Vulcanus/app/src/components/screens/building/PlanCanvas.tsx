import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import type { Building, BuildingArea } from '../../../types/building';
import { buildGrid, footprintEdges, innerWallCells, isOpenAir, isWall } from '../../../lib/buildings/grid';
import { findRegions, roomsByRegion } from '../../../lib/buildings/rooms';
import { courtyardProblem, floorPlan, insideCourtyard, towerStart, withFloor } from '../../../lib/buildings/plan';
import { compactCourtyard } from '../../../lib/buildings/mapPlacement';
import { blockedStairCells, stairFlight } from '../../../lib/buildings/stairs';
import type { PlanIssue } from '../../../lib/buildings/validate';
import {
  addOpening,
  addWall,
  eraseWall,
  openingRefusal,
  reconcile,
  wallLine,
} from '../../../lib/buildings/edit';
import {
  BUILDING_PLAN_DOOR_HEX,
  BUILDING_PLAN_FLOOR_HEX,
  BUILDING_PLAN_GHOST_HEX,
  BUILDING_PLAN_GRID_HEX,
  BUILDING_PLAN_LABEL_HEX,
  BUILDING_PLAN_PROBLEM_HEX,
  BUILDING_PLAN_SELECTION_HEX,
  BUILDING_PLAN_WALL_HEX,
  BUILDING_PLAN_WINDOW_HEX,
} from '../../../lib/editorColors';

export type PlanTool = 'select' | 'wall' | 'erase' | 'door' | 'window' | 'stairs' | 'chimney' | 'courtyard' |
  'footprint' | 'cut-footprint';

export type PlanSelection =
  { kind: 'room'; id: string } | { kind: 'opening'; id: string } | { kind: 'chimney' } | null;

type Cell = { x: number; y: number };
const rectangle = (start: Cell, end: Cell) => ({
  x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
  width: Math.abs(start.x - end.x) + 1, depth: Math.abs(start.y - end.y) + 1,
});

function subtract(area: BuildingArea & { height?: number }, cut: BuildingArea): (BuildingArea & { height?: number })[] {
  const right = area.x + area.width;
  const bottom = area.y + area.depth;
  const x = Math.max(area.x, cut.x);
  const y = Math.max(area.y, cut.y);
  const xx = Math.min(right, cut.x + cut.width);
  const yy = Math.min(bottom, cut.y + cut.depth);
  if (xx <= x || yy <= y) return [area];
  return [
    { ...area, depth: y - area.y },
    { ...area, y: yy, depth: bottom - yy },
    { ...area, y, width: x - area.x, depth: yy - y },
    { ...area, x: xx, y, width: right - xx, depth: yy - y },
  ].filter(({ width, depth }) => width > 0 && depth > 0);
}

/**
 * One floor's plan, drawn as its interior will look (or as a schematic until the kit is read), with what the inside
 * cannot show on top: room names, doors, windows, stairs, the chimney's column, the selection, problems and the active
 * tool's ghost.
 */
export function PlanCanvas({
  building,
  floor,
  issues,
  tool,
  scale,
  selection,
  defaultFloor,
  onChange,
  onSelect,
}: {
  building: Building;
  floor: number;
  issues: PlanIssue[];
  tool: PlanTool;
  scale: number;
  selection: PlanSelection;
  defaultFloor: string;
  onChange: (building: Building) => void;
  onSelect: (selection: PlanSelection) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const courtStart = useRef<Cell | null>(null);
  const [hover, setHover] = useState<Cell | null>(null);
  const [dragStart, setDragStart] = useState<Cell | null>(null);
  const plan = useMemo(() => floorPlan(building, floor), [building, floor]);
  const grid = useMemo(() => buildGrid(plan), [plan]);
  const ground = floor === 0;
  const top = floor === building.floors.length - 1;
  const stairsDown = floor > 0 ? building.floors[floor - 1].stairsUp : undefined;
  const changePlan = (next: typeof plan) => onChange(withFloor(building, floor, next));
  const regions = useMemo(() => findRegions(grid), [grid]);
  const tile = 16 * scale;
  const wing = ground ? building.wing : undefined;
  const canvasWidth = grid.width + (wing?.projection ?? 0);
  const tower = ground ? building.tower : undefined;
  const towerLeft = tower && towerStart(building);
  const southWall = ({ x, y }: Cell) => plan.footprint ? footprintEdges(grid, x, y).some(({ side }) => side === 'south') : y === grid.depth - 1;
  const entrance =
    ground && plan.openings.find((entry) => entry.kind === 'door' && southWall(entry));
  const refusalAt = (kind: 'door' | 'window', cell: Cell) =>
    openingRefusal(plan, kind, cell.x, cell.y, ground);

  const drawFootprint = tool === 'footprint' || tool === 'cut-footprint';
  const area = (tool === 'courtyard' || drawFootprint) && hover && dragStart ? rectangle(dragStart, hover) : undefined;
  const courtRefusal = (open: ReturnType<typeof rectangle>) => {
    if (!ground) return 'Draw courtyards on the ground floor.';
    const issue = courtyardProblem(building, open);
    if (issue) return issue;
    const compact = compactCourtyard(building, open);
    if (compact.width < 1 || compact.depth < 1) return 'Draw a courtyard large enough to stay open on the map.';
    if (building.floors.some((level) =>
      level.innerWalls.some((run) => innerWallCells(run).some(({ x, y }) => insideCourtyard(open, x, y))) ||
      (level.stairsUp && stairFlight(level.stairsUp).run.some(({ x, y }) => insideCourtyard(open, x, y)))))
      return 'Move the walls or stairs out of the courtyard first.';
  };
  const ghost: Cell[] =
    area ? Array.from({ length: area.width * area.depth }, (_, i) => ({
      x: area.x + i % area.width, y: area.y + Math.floor(i / area.width),
    })) :
    (tool === 'wall' || tool === 'erase') && hover
      ? wallLine(plan, dragStart ?? hover, hover)
      : hover && tool !== 'select'
        ? tool === 'stairs'
          ? stairFlight(hover).run
          : [tool === 'chimney' ? { x: hover.x, y: 0 } : hover]
        : [];
  const refusal = !hover
    ? null
    : area && !drawFootprint ? courtRefusal(area) : tool === 'door' || tool === 'window'
      ? refusalAt(tool, hover)
      : tool === 'stairs'
        ? stairsRefusal(hover)
        : null;

  function stairsRefusal(cell: Cell): string | null {
    if (top) return 'The top floor has no stairs up; add a floor above first.';
    const upper = buildGrid(floorPlan(building, floor + 1));
    const blocked = blockedStairCells(grid, upper, cell, stairsDown);
    if (blocked.lower.length) return 'The stairs need two clear floor cells running north.';
    if (blocked.upper.length) return 'Keep the stair opening and its north landing clear upstairs.';
    return null;
  }

  useEffect(() => {
    const context = ref.current!.getContext('2d')!;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    for (let y = 0; y < grid.depth; y++)
      for (let x = 0; x < grid.width; x++) {
        if (isOpenAir(grid, x, y)) continue;
        context.fillStyle = isWall(grid, x, y) ? BUILDING_PLAN_WALL_HEX : BUILDING_PLAN_FLOOR_HEX;
        context.fillRect(x * tile, y * tile, tile, tile);
      }

    context.strokeStyle = BUILDING_PLAN_GRID_HEX;
    context.lineWidth = 1;
    for (let x = 0; x <= grid.width; x++)
      line(context, x * tile + 0.5, 0, x * tile + 0.5, grid.depth * tile);
    for (let y = 0; y <= grid.depth; y++)
      line(context, 0, y * tile + 0.5, grid.width * tile, y * tile + 0.5);

    if (wing) {
      for (let y = 0; y < wing.span; y++) {
        for (let x = 0; x < wing.projection; x++) {
          const left = (grid.width + x) * tile;
          const top = (wing.offset + y) * tile;
          const wall = y === 0 || y === wing.span - 1 || x === wing.projection - 1;
          context.fillStyle = wall ? BUILDING_PLAN_WALL_HEX : BUILDING_PLAN_FLOOR_HEX;
          context.fillRect(left, top, tile, tile);
          context.strokeRect(left + 0.5, top + 0.5, tile, tile);
        }
      }
    }
    if (tower && towerLeft !== undefined) {
      for (let y = 0; y < tower.depth; y++) {
        for (let x = 0; x < tower.width; x++) {
          const left = (towerLeft + x) * tile;
          const top = (grid.depth + y) * tile;
          const wall = y === tower.depth - 1 || x === 0 || x === tower.width - 1;
          context.fillStyle = wall ? BUILDING_PLAN_WALL_HEX : BUILDING_PLAN_FLOOR_HEX;
          context.fillRect(left, top, tile, tile);
          context.strokeRect(left + 0.5, top + 0.5, tile, tile);
        }
      }
    }

    const outline = (cells: Cell[], color: string, width = 2) => {
      context.strokeStyle = color;
      context.lineWidth = width;
      for (const { x, y } of cells)
        context.strokeRect(x * tile + width / 2, y * tile + width / 2, tile - width, tile - width);
    };
    for (const opening of plan.openings)
      outline(
        [opening],
        opening.kind === 'door' ? BUILDING_PLAN_DOOR_HEX : BUILDING_PLAN_WINDOW_HEX,
      );
    if (wing) outline([{ x: grid.width - 1, y: wing.passage }], BUILDING_PLAN_DOOR_HEX);
    if (tower && entrance) outline([{ x: entrance.x, y: grid.depth + tower.depth - 1 }], BUILDING_PLAN_DOOR_HEX);
    if (building.chimney) outline([{ x: building.chimney.column, y: 0 }], BUILDING_PLAN_LABEL_HEX);
    if (plan.stairsUp) outline(stairFlight(plan.stairsUp).run, BUILDING_PLAN_LABEL_HEX);
    if (stairsDown) {
      const { run, landing } = stairFlight(stairsDown);
      outline(run, BUILDING_PLAN_LABEL_HEX);
      outline([landing], BUILDING_PLAN_DOOR_HEX);
    }
    for (const issue of issues)
      if (issue.floor === floor) outline(issue.cells, BUILDING_PLAN_PROBLEM_HEX);

    const { roomsIn } = roomsByRegion(plan, regions);
    context.font = `${Math.max(10, 4 * scale)}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    if (tower && towerLeft !== undefined) {
      context.fillStyle = BUILDING_PLAN_LABEL_HEX;
      context.fillText('Tower', (towerLeft + tower.width / 2) * tile,
        (grid.depth + (tower.depth - 1) / 2) * tile, (tower.width - 1) * tile);
    }
    if (wing) {
      context.fillStyle = BUILDING_PLAN_LABEL_HEX;
      context.fillText(wing.room, (grid.width + (wing.projection - 1) / 2) * tile,
        (wing.offset + wing.span / 2) * tile, (wing.projection - 1) * tile);
    }
    regions.regions.forEach((region, index) => {
      const room = roomsIn[index][0];
      if (!room) return;
      const centerX = (region.left + region.right + 1) / 2;
      const centerY = (region.top + region.bottom + 1) / 2;
      const overCourt = isOpenAir(grid, Math.floor(centerX), Math.floor(centerY));
      const cx = (overCourt ? room.at.x + 0.5 : centerX) * tile;
      const cy = (overCourt ? room.at.y + 0.5 : centerY) * tile;
      context.lineWidth = 3;
      context.strokeStyle = BUILDING_PLAN_WALL_HEX;
      context.strokeText(room.name, cx, cy);
      context.fillStyle = BUILDING_PLAN_LABEL_HEX;
      context.fillText(room.name, cx, cy);
      if (selection?.kind === 'room' && selection.id === room.id)
        outline(region.cells, BUILDING_PLAN_SELECTION_HEX, 3);
    });
    if (selection?.kind === 'opening') {
      const opening = plan.openings.find((entry) => entry.id === selection.id);
      if (opening) outline([opening], BUILDING_PLAN_SELECTION_HEX, 3);
    }
    if (selection?.kind === 'chimney' && building.chimney)
      outline([{ x: building.chimney.column, y: 0 }], BUILDING_PLAN_SELECTION_HEX, 3);

    context.fillStyle = refusal ? BUILDING_PLAN_PROBLEM_HEX : BUILDING_PLAN_GHOST_HEX;
    context.globalAlpha = 0.45;
    for (const { x, y } of ghost) context.fillRect(x * tile, y * tile, tile, tile);
    context.globalAlpha = 1;
  });

  const cellAt = (event: React.PointerEvent): Cell | null => {
    const rect = ref.current!.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) / tile);
    const y = Math.floor((event.clientY - rect.top) / tile);
    return x >= 0 && y >= 0 && x < canvasWidth && y < grid.depth &&
      (x < grid.width || (wing && y >= wing.offset && y < wing.offset + wing.span)) ? { x, y } : null;
  };

  const changeCourtyards = (courtyards: NonNullable<Building['courtyards']>) => {
    let next: Building = { ...building, courtyards: courtyards.length ? courtyards : undefined };
    building.floors.forEach((_, index) => {
      next = withFloor(next, index, reconcile(floorPlan(next, index), defaultFloor));
    });
    onChange(next);
    onSelect(null);
  };

  const click = (cell: Cell) => {
    if (tool === 'select') {
      const opening = plan.openings.find((o) => o.x === cell.x && o.y === cell.y);
      if (opening) return onSelect({ kind: 'opening', id: opening.id });
      if (building.chimney && cell.y === 0 && cell.x === building.chimney.column)
        return onSelect({ kind: 'chimney' });
      const region = regions.regionAt[cell.y][cell.x] ?? -1;
      const room = region >= 0 ? roomsByRegion(plan, regions).roomsIn[region][0] : undefined;
      return onSelect(room ? { kind: 'room', id: room.id } : null);
    }
    if (tool === 'door' || tool === 'window') {
      if (refusalAt(tool, cell)) return;
      if (tool === 'door' && southWall(cell) && entrance) {
        changePlan({
          ...plan,
          openings: plan.openings.map((entry) =>
            entry === entrance ? { ...entry, ...cell } : entry,
          ),
        });
        onSelect({ kind: 'opening', id: entrance.id });
        return;
      }
      const next = addOpening(plan, tool, cell.x, cell.y);
      changePlan(next);
      onSelect({ kind: 'opening', id: next.openings[next.openings.length - 1].id });
    }
    if (tool === 'stairs' && cell.x < grid.width && !stairsRefusal(cell)) changePlan({ ...plan, stairsUp: cell });
    if (tool === 'chimney' && cell.x >= 1 && cell.x <= building.width - 2) {
      onChange({ ...building, chimney: { column: cell.x } });
      onSelect({ kind: 'chimney' });
    }
  };

  return (
    <Box p={4}>
      <canvas
        ref={ref}
        aria-label="Building plan"
        width={canvasWidth * tile}
        height={(grid.depth + (tower?.depth ?? 0)) * tile}
        onPointerMove={(event) => setHover(cellAt(event))}
        onPointerLeave={() => {
          setHover(null);
          setDragStart(null);
          courtStart.current = null;
        }}
        onPointerDown={(event) => {
          const cell = cellAt(event);
          if (!cell) return;
          if (tool === 'courtyard') {
            courtStart.current = cell;
            setDragStart(cell);
          } else if (tool === 'wall' || tool === 'erase' || drawFootprint) setDragStart(cell);
          else click(cell);
        }}
        onPointerUp={(event) => {
          const cell = cellAt(event);
          const start = tool === 'courtyard' ? courtStart.current : dragStart;
          courtStart.current = null;
          if (!start || !cell) return;
          setDragStart(null);
          if (drawFootprint) {
            const drawn = rectangle(start, cell);
            const current = plan.footprint ?? [{ x: 0, y: 0, width: plan.width, depth: plan.depth }];
            const footprint = tool === 'footprint' ? [...current.flatMap((area) => subtract(area, drawn)), drawn] :
              current.flatMap((area) => subtract(area, drawn));
            if (footprint.length) changePlan({ ...reconcile({ ...plan, footprint }, defaultFloor), openings: plan.openings });
            return;
          }
          if (tool === 'courtyard') {
            if (!ground) return;
            const courtyards = building.courtyards ?? [];
            const existing = courtyards.find((entry) => insideCourtyard(entry, cell.x, cell.y));
            if (existing && cell.x === start.x && cell.y === start.y) {
              changeCourtyards(courtyards.filter((entry) => entry !== existing));
            } else {
              const open = rectangle(start, cell);
              if (!courtRefusal(open)) changeCourtyards([...courtyards, open]);
            }
            return;
          }
          const cells = wallLine(plan, start, cell);
          changePlan(
            tool === 'wall'
              ? addWall(plan, cells, defaultFloor)
              : eraseWall(plan, cells, defaultFloor),
          );
        }}
      />
      <Text fontSize="xs" color="editorMutedText" mt={2} minH={4}>
        {refusal ?? (tool === 'courtyard'
          ? 'Drag to draw a courtyard. Click inside one to remove it.'
          : drawFootprint ? 'Drag to change this floor’s footprint.' : hover ? `(${hover.x}, ${hover.y})` : '')}
      </Text>
    </Box>
  );
}

function line(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}
