import { noiseField, randomStream, tileIndex } from './islandGeography';
import type { IslandCandidate, Tile } from './islandPlanningModel';
import type { TrailGraph, TrailGraphNode } from './islandTrailGraphSchema';

export function islandTextureField(
  mask: Extract<TrailGraphNode, { kind: 'texture' }>['mask'],
  width: number,
  height: number,
) {
  return ({ x, y }: Tile) =>
    mask.samples[
      Math.floor(((height - 1 - y) * mask.height) / height) * mask.width +
        Math.floor((x * mask.width) / width)
    ] / 255;
}

export function trailGraphMask(graph: TrailGraph, seed: number, width: number, height: number) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const output = graph.nodes.find(({ kind }) => kind === 'output')!;
  const paint = nodes.get(
    graph.edges.find(({ to, input }) => to === output.id && input === 'terrain')!.from,
  );
  if (paint?.kind !== 'paint') throw new Error('Trail graph terrain must come from Paint dirt.');
  const source = nodes.get(
    graph.edges.find(({ to, input }) => to === paint.id && input === 'mask')!.from,
  );
  if (source?.kind === 'noise') {
    const noise = noiseField(
      width,
      height,
      source.scale,
      randomStream((seed + source.seedOffset) >>> 0, source.id),
    );
    return {
      threshold: paint.threshold,
      values: Float32Array.from({ length: width * height }, (_, i) =>
        noise({ x: i % width, y: Math.floor(i / width) }),
      ),
    };
  }
  if (source?.kind !== 'texture') throw new Error('Paint dirt needs a trail mask.');
  const sample = islandTextureField(source.mask, width, height);
  return {
    threshold: paint.threshold,
    values: Float32Array.from({ length: width * height }, (_, i) =>
      sample({ x: i % width, y: Math.floor(i / width) }),
    ),
  };
}

export function paintTrailGraph(
  candidate: IslandCandidate,
  graph: TrailGraph,
  routes: { tiles: Tile[] }[],
) {
  const { width, height, terrain, provenance } = candidate;
  const { threshold, values } = trailGraphMask(graph, provenance.seed, width, height);
  for (const { tiles } of routes) {
    for (const tile of tiles) {
      const cell = tileIndex(tile, width);
      if (values[cell] >= threshold) terrain[cell] = 2;
    }
  }
}
