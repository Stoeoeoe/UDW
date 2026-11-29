import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Checkbox, HStack, Text, VStack, useToken } from '@chakra-ui/react';
import { tileIndex } from '../../../lib/islandGeography';
import type { IslandCandidate, Tile } from '../../../lib/islandPlanningModel';
import { islandPathNetwork } from '../../../lib/islandPathNetwork';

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

export function IslandCandidatePreview({ candidate }: { candidate: IslandCandidate }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [showReachability, setShowReachability] = useState(false);
  const network = useMemo(
    () => (showReachability ? islandPathNetwork(candidate, false) : undefined),
    [candidate, showReachability],
  );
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
    const context = target?.getContext('2d');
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
    terrain.forEach((value, i) =>
      cell(i % width, Math.floor(i / width), [water, land, dirt][value]),
    );
    if (network) drawRoutes(context, candidate, network, scale, colors[11]);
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
  }, [candidate, colors, network, populationColors]);

  return (
    <VStack align="stretch" spacing={3}>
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
      <Checkbox
        size="sm"
        isChecked={showReachability}
        onChange={(event) => setShowReachability(event.target.checked)}
      >
        Show walkable routes
      </Checkbox>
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
        <Text>Orange · dirt paths</Text>
        <Text>Yellow · occupied footprints</Text>
      </HStack>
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
