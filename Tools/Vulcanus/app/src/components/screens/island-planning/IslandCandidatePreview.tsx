import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Checkbox, HStack, Select, Text, VStack, useToken } from '@chakra-ui/react';
import { tileIndex } from '../../../lib/islandGeography';
import type { IslandCandidate, Tile } from '../../../lib/islandPlanningModel';
import { islandPathNetwork } from '../../../lib/islandPathNetwork';
import {
  isCliffEdge,
  isCliffShore,
  islandGroundCoverGrid,
  type IslandRelief,
} from '../../../lib/islandRelief';
import { islandRoadSurface } from '../../../lib/islandRoadSurface';

const groundColors = {
  sea: '#244765',
  shallows: '#42939c',
  sand: '#dab77e',
  grass: '#5b824a',
  'dry-grass': '#a39256',
  rock: '#8c827a',
};

function drawCliffEdges(
  context: CanvasRenderingContext2D,
  relief: IslandRelief & { elevation: readonly number[] },
  height: number,
  scale: number,
) {
  const { width, elevation } = relief;
  const cliff = (a: number, b: number) => {
    if (elevation[a] >= 0 && elevation[b] >= 0) return isCliffEdge(relief, a, b);
    return isCliffShore(Math.max(elevation[a], elevation[b]));
  };
  context.beginPath();
  context.strokeStyle = '#25232b';
  context.lineWidth = 2;
  elevation.forEach((_, cell) => {
    const x = cell % width;
    const y = height - 1 - Math.floor(cell / width);
    if (x < width - 1 && cliff(cell, cell + 1)) {
      context.moveTo((x + 1) * scale, y * scale);
      context.lineTo((x + 1) * scale, (y + 1) * scale);
    }
    if (y > 0 && cliff(cell, cell + width)) {
      context.moveTo(x * scale, y * scale);
      context.lineTo((x + 1) * scale, y * scale);
    }
  });
  context.stroke();
}

function drawRoutes(
  context: CanvasRenderingContext2D,
  candidate: IslandCandidate,
  network: ReturnType<typeof islandPathNetwork>,
  scale: number,
  color: string,
) {
  const { width, height } = candidate;
  const edges = new Map<string, [Tile, Tile]>();
  for (const { tiles } of network.routes) {
    for (let i = 1; i < tiles.length; i++) {
      const from = tiles[i - 1];
      const to = tiles[i];
      const a = tileIndex(from, width);
      const b = tileIndex(to, width);
      edges.set(a < b ? `${a}/${b}` : `${b}/${a}`, [from, to]);
    }
  }
  context.save();
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.lineCap = 'round';
  for (const [from, to] of edges.values()) {
    context.beginPath();
    context.moveTo((from.x + 0.5) * scale, (height - from.y - 0.5) * scale);
    context.lineTo((to.x + 0.5) * scale, (height - to.y - 0.5) * scale);
    context.stroke();
  }
  context.restore();
}

export function IslandCandidatePreview({
  candidate,
  routes = false,
  highlightedRoad,
  initialView = 'surface',
}: {
  candidate: IslandCandidate;
  routes?: boolean;
  highlightedRoad?: Tile[];
  initialView?: 'surface' | 'elevation';
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [showReachability, setShowReachability] = useState(false);
  const [view, setView] = useState(initialView);
  const { elevation, slopes } = candidate;
  const geography = candidate.provenance.specification.intent.geography;
  const ground = useMemo(
    () =>
      elevation &&
      geography &&
      islandGroundCoverGrid(
        candidate.width,
        candidate.height,
        elevation,
        slopes!,
        geography,
        candidate.provenance.seed,
      ),
    [candidate.width, candidate.height, candidate.provenance.seed, elevation, slopes, geography],
  );
  const network = useMemo(
    () => (routes || showReachability ? islandPathNetwork(candidate, false) : undefined),
    [candidate, routes, showReachability],
  );
  const roadSurface = useMemo(() => islandRoadSurface(candidate), [candidate]);
  const roadColors = useMemo(() => {
    const result = new Map<string, string>();
    for (const road of roadSurface.values()) if (road) result.set(road.name, road.color);
    return result;
  }, [roadSurface]);
  const colors = useToken('colors', [
    'blue.900',
    'green.700',
    'orange.600',
    'yellow.200',
    'pink.300',
    'cyan.200',
    'white',
    'purple.300',
    'green.200',
    'blue.200',
    'red.300',
    'teal.200',
  ]);
  const populationColors = useMemo(() => {
    const populations = candidate.provenance.definitions.filter(
      ({ placement }) => placement.kind === 'population',
    );
    return new Map(
      populations.map(({ id, name }, index) => [id, { name, color: colors[6 + (index % 5)] }]),
    );
  }, [candidate.provenance.definitions, colors]);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const context = target.getContext('2d');
    if (!context) return;
    const [water, land, dirt, footprint, shore, boat] = colors;
    const { width, height, terrain, instances } = candidate;
    const scale = 8;
    target.width = width * scale;
    target.height = height * scale;
    const cell = (x: number, y: number, color: string, inset = 0) => {
      context.fillStyle = color;
      context.fillRect(
        x * scale + inset,
        (height - 1 - y) * scale + inset,
        scale - 2 * inset,
        scale - 2 * inset,
      );
    };
    terrain.forEach((value, i) => {
      const road = roadSurface.get(i);
      const painted = value === 2 && road !== null && !routes;
      let color = value === 0 ? water : painted ? (road?.color ?? dirt) : land;
      if (elevation && ground) {
        const level = elevation[i];
        if (view === 'elevation')
          color = level < 0 ? `hsl(204 49% ${49 + level * 2}%)` : `hsl(73 35% ${36 + level * 3}%)`;
        else if (!painted) color = groundColors[ground[i]];
      }
      cell(i % width, Math.floor(i / width), color);
    });
    if (elevation) drawCliffEdges(context, { width, elevation, slopes }, height, scale);
    if (network) drawRoutes(context, candidate, network, scale, colors[11]);
    if (highlightedRoad) {
      context.beginPath();
      context.strokeStyle = '#ead0ff';
      context.lineWidth = 3;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      highlightedRoad.forEach(({ x, y }, i) => {
        const px = (x + 0.5) * scale;
        const py = (height - y - 0.5) * scale;
        if (i === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      });
      context.stroke();
    }
    for (const instance of instances) {
      const {
        anchor,
        clearance,
        footprint: occupied,
        boat: approach,
        corridor,
        geometry,
      } = instance;
      for (const { x, y } of clearance) cell(x, y, shore, 2);
      for (const { x, y } of occupied) cell(x, y, footprint, 1);
      if (approach) {
        for (const { x, y } of corridor) cell(x, y, boat, 3);
        cell(approach.x, approach.y, boat, 1);
      }
      if (geometry !== 'line') {
        const color =
          geometry === 'area' ? shore : populationColors.get(instance.definition)!.color;
        cell(anchor.x, anchor.y, color, 2);
      }
    }
    if (network) {
      context.strokeStyle = colors[10];
      context.lineWidth = 2;
      for (const { x, y } of network.unreachable)
        context.strokeRect(x * scale, (height - 1 - y) * scale, scale, scale);
    }
  }, [
    candidate,
    colors,
    elevation,
    ground,
    highlightedRoad,
    network,
    populationColors,
    roadSurface,
    routes,
    view,
  ]);

  return (
    <VStack align="stretch" spacing={3}>
      {elevation && (
        <Select
          aria-label="Geography view"
          size="sm"
          value={view}
          onChange={(event) => setView(event.target.value as typeof view)}
        >
          <option value="surface">Terrain surfaces</option>
          <option value="elevation">Elevation</option>
        </Select>
      )}
      <Box
        as="canvas"
        ref={canvas}
        alignSelf="start"
        maxW="min(100%, 384px)"
        maxH="288px"
        sx={{ imageRendering: 'pixelated' }}
        aria-label="Candidate terrain, landing, trail and placements"
        role="img"
      />
      {!routes && (
        <Checkbox
          size="sm"
          isChecked={showReachability}
          onChange={(event) => setShowReachability(event.target.checked)}
        >
          Show walkable routes
        </Checkbox>
      )}
      {network && (
        <Text fontSize="xs" color="editorMutedText">
          {network.routes.length + network.unreachable.length === 0
            ? 'No walking connections requested'
            : `Teal · ${network.routes.length} walking routes`}
          {network.unreachable.length > 0 && ` · Red · ${network.unreachable.length} unreachable`}
        </Text>
      )}
      <HStack spacing={4} flexWrap="wrap" fontSize="xs" color="editorMutedText">
        <Text>Pink · land access and clearance</Text>
        <Text>Cyan · boat approach</Text>
        {!routes && (!elevation || view === 'surface') && <Text>Orange · dirt paths</Text>}
        <Text>Yellow · occupied footprints</Text>
      </HStack>
      {!routes && view === 'surface' && roadColors.size > 0 && (
        <HStack spacing={3} flexWrap="wrap" fontSize="xs" color="editorMutedText">
          {[...roadColors].map(([name, color]) => (
            <HStack key={name} spacing={1.5}>
              <Box boxSize="8px" bg={color} />
              <Text>{name}</Text>
            </HStack>
          ))}
        </HStack>
      )}
      {elevation && (
        <HStack spacing={3} flexWrap="wrap" fontSize="xs" color="editorMutedText">
          {view === 'elevation' ? (
            <Text>Dark to light · deep water to higher ground</Text>
          ) : (
            Object.entries({
              Sea: groundColors.sea,
              Shallows: groundColors.shallows,
              Sand: groundColors.sand,
              ...(ground?.includes('grass') ? { Grass: groundColors.grass } : {}),
              ...(ground?.includes('dry-grass') ? { 'Dry grass': groundColors['dry-grass'] } : {}),
              Rock: groundColors.rock,
            }).map(([label, color]) => (
              <HStack key={label} spacing={1.5}>
                <Box boxSize="8px" bg={color} />
                <Text>{label}</Text>
              </HStack>
            ))
          )}
          <Text>Dark edges · cliffs</Text>
        </HStack>
      )}
      <HStack spacing={4} flexWrap="wrap" fontSize="xs" color="editorMutedText">
        {[...populationColors].map(([id, { name, color }]) => (
          <HStack key={id} spacing={1.5}>
            <Box boxSize="8px" bg={color} />
            <Text>{name}</Text>
          </HStack>
        ))}
      </HStack>
    </VStack>
  );
}
