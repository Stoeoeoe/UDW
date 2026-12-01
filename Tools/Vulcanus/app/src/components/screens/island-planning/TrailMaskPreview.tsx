import { useEffect, useRef } from 'react';
import { Box } from '@chakra-ui/react';
import { trailGraphMask } from '../../../lib/islandTrailGraph';
import type { IslandCandidate } from '../../../lib/islandPlanningModel';
import type { TrailGraph } from '../../../lib/islandTrailGraphSchema';

export function TrailMaskPreview({
  candidate,
  graph,
}: {
  candidate: IslandCandidate;
  graph: TrailGraph;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current!;
    const context = target.getContext('2d');
    if (!context) return;
    const { width, height, provenance } = candidate;
    const { values } = trailGraphMask(graph, provenance.seed, width, height);
    const scale = 8;
    target.width = width * scale;
    target.height = height * scale;
    values.forEach((value, i) => {
      const gray = Math.round(value * 255);
      context.fillStyle = `rgb(${gray} ${gray} ${gray})`;
      context.fillRect(
        (i % width) * scale,
        (height - 1 - Math.floor(i / width)) * scale,
        scale,
        scale,
      );
    });
  }, [candidate, graph]);

  return (
    <Box
      as="canvas"
      ref={canvas}
      alignSelf="start"
      maxW="min(100%, 384px)"
      maxH="288px"
      sx={{ imageRendering: 'pixelated' }}
      role="img"
      aria-label="Trail graph mask"
    />
  );
}
