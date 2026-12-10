import { z } from 'zod';
import { islandTextureMaskSchema } from './islandTrailGraphSchema';

const stages = [
  'inputs',
  'landing',
  'sites',
  'connections',
  'geography',
  'scatter',
  'routes',
  'trail',
  'output',
] as const;
const nodeBase = {
  id: z.string().min(1),
  position: z.strictObject({ x: z.number(), y: z.number() }),
};
const node = z.union([
  z.strictObject({ ...nodeBase, kind: z.enum(stages) }),
  z.strictObject({
    ...nodeBase,
    kind: z.literal('noise'),
    scale: z.number().min(1).max(96),
    offset: z.int().min(0).max(0xffffffff),
  }),
  z.strictObject({ ...nodeBase, kind: z.literal('texture'), mask: islandTextureMaskSchema }),
  z.strictObject({ ...nodeBase, kind: z.literal('site'), request: z.string().min(1) }),
]);
const edge = z.strictObject({ from: z.string(), to: z.string(), input: z.string() });
const shape = z.strictObject({ nodes: z.array(node).max(32), edges: z.array(edge).max(64) });
export type IslandGenerationGraph = z.infer<typeof shape>;
export type IslandGenerationNode = z.infer<typeof node>;
export type IslandGenerationStage = IslandGenerationNode['kind'];

type Value =
  | 'attributes'
  | 'landing'
  | 'sites'
  | 'claims'
  | 'field'
  | 'terrain'
  | 'layout'
  | 'routes'
  | 'surface';
type Port = [id: string, type: Value, label: string, optional?: boolean];
export const islandGenerationNodes: Record<
  IslandGenerationStage,
  { title: string; output?: [type: Value, label: string]; inputs: Port[]; category?: string }
> = {
  inputs: { title: 'Island inputs', output: ['attributes', 'Seed and attributes'], inputs: [] },
  landing: {
    title: 'Beach landing',
    output: ['landing', 'Landing anchors'],
    inputs: [['attributes', 'attributes', 'Attributes']],
  },
  sites: {
    title: 'Planned sites',
    output: ['sites', 'Site anchors'],
    inputs: [['landing', 'landing', 'Landing']],
  },
  site: {
    title: 'Plan site request',
    category: 'Placement',
    output: ['sites', 'Site anchors'],
    inputs: [
      ['sites', 'sites', 'Anchors'],
      ['density', 'field', 'Density field', true],
    ],
  },
  connections: {
    title: 'Plan connections',
    output: ['claims', 'Spatial claims'],
    inputs: [['sites', 'sites', 'Anchors']],
  },
  noise: {
    title: 'Noise field',
    category: 'Fields',
    output: ['field', 'Field'],
    inputs: [['attributes', 'attributes', 'Seed']],
  },
  texture: { title: 'Texture field', category: 'Fields', output: ['field', 'Field'], inputs: [] },
  geography: {
    title: 'Geography',
    output: ['terrain', 'Land & water'],
    inputs: [
      ['claims', 'claims', 'Claims'],
      ['field', 'field', 'Coast field'],
    ],
  },
  scatter: {
    title: 'Scatter elements',
    output: ['layout', 'Placed elements'],
    inputs: [
      ['terrain', 'terrain', 'Terrain'],
      ['density', 'field', 'Density field', true],
    ],
  },
  routes: {
    title: 'Walking network',
    output: ['routes', 'Walkable routes'],
    inputs: [['placements', 'layout', 'Placements']],
  },
  trail: {
    title: 'Trail Surface',
    output: ['surface', 'Dirt layer'],
    inputs: [['routes', 'routes', 'Routes']],
  },
  output: {
    title: 'Island candidate',
    inputs: [
      ['placements', 'layout', 'Terrain & placements'],
      ['surface', 'surface', 'Dirt layer', true],
    ],
  },
};

export function canConnectIslandNodes(
  from: IslandGenerationNode,
  to: IslandGenerationNode,
  input: string,
) {
  return islandGenerationNodes[to.kind].inputs.some(
    ([port, type]) => port === input && type === islandGenerationNodes[from.kind].output?.[0],
  );
}

export const islandGenerationGraphSchema = shape.superRefine((graph, context) => {
  const issue = (message: string) => context.addIssue({ code: 'custom', message });
  const nodes = new Map(graph.nodes.map((entry) => [entry.id, entry]));
  if (nodes.size !== graph.nodes.length) issue('Island graph node IDs must be unique.');
  for (const kind of stages) {
    const count = graph.nodes.filter((entry) => entry.kind === kind).length;
    if (count > 1 || (kind === 'output' && count !== 1))
      issue(`Island graph accepts one ${islandGenerationNodes[kind].title} node.`);
  }
  const connected = new Set<string>();
  for (const { from, to, input } of graph.edges) {
    const source = nodes.get(from);
    const target = nodes.get(to);
    if (!source || !target || !canConnectIslandNodes(source, target, input))
      issue('Island graph connections must join matching ports.');
    const key = JSON.stringify([to, input]);
    if (connected.has(key)) issue('Each island graph input accepts one connection.');
    connected.add(key);
  }
  for (const entry of graph.nodes) {
    for (const [input, , label, optional] of islandGenerationNodes[entry.kind].inputs) {
      if (!optional && !connected.has(JSON.stringify([entry.id, input])))
        issue(`${islandGenerationNodes[entry.kind].title} needs a ${label} connection.`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function hasCycle(id: string): boolean {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const cycle = graph.edges.filter(({ to }) => to === id).some(({ from }) => hasCycle(from));
    visiting.delete(id);
    visited.add(id);
    return cycle;
  }
  if (graph.nodes.some(({ id }) => hasCycle(id)))
    issue('Island graph connections cannot form a cycle.');
});

export function compileIslandGraph(graph: IslandGenerationGraph) {
  const byId = new Map(graph.nodes.map((entry) => [entry.id, entry]));
  const visited = new Set<string>();
  const steps: { node: IslandGenerationNode; inputs: Record<string, string> }[] = [];
  function visit(node: IslandGenerationNode) {
    if (visited.has(node.id)) return;
    const inputs: Record<string, string> = {};
    for (const { from, to, input } of graph.edges) {
      if (to !== node.id) continue;
      visit(byId.get(from)!);
      inputs[input] = from;
    }
    visited.add(node.id);
    steps.push({ node, inputs });
  }
  visit(graph.nodes.find(({ kind }) => kind === 'output')!);
  return steps;
}

export function canRemoveIslandGenerationNode(graph: IslandGenerationGraph, node: IslandGenerationNode) {
  return node.kind === 'site' ||
    ((node.kind === 'noise' || node.kind === 'texture') &&
      !graph.edges.some(({ from, input }) => from === node.id && input === 'field'));
}

export function removeIslandGenerationNode(
  graph: IslandGenerationGraph,
  node: IslandGenerationNode,
): IslandGenerationGraph {
  const upstream =
    node.kind === 'site'
      ? graph.edges.find(({ to, input }) => to === node.id && input === 'sites')!.from
      : undefined;
  return {
    nodes: graph.nodes.filter(({ id }) => id !== node.id),
    edges: graph.edges.flatMap((edge) => {
      if (edge.to === node.id) return [];
      if (edge.from !== node.id) return [edge];
      return upstream ? [{ ...edge, from: upstream }] : [];
    }),
  };
}

export function createIslandGenerationGraph(): IslandGenerationGraph {
  return {
    nodes: [
      { id: 'inputs', kind: 'inputs', position: { x: 0, y: 24 } },
      { id: 'landing', kind: 'landing', position: { x: 220, y: 0 } },
      { id: 'sites', kind: 'sites', position: { x: 420, y: 0 } },
      { id: 'connections', kind: 'connections', position: { x: 625, y: 0 } },
      { id: 'coast', kind: 'noise', position: { x: 0, y: 205 }, scale: 10, offset: 0 },
      { id: 'geography', kind: 'geography', position: { x: 220, y: 220 } },
      { id: 'scatter', kind: 'scatter', position: { x: 420, y: 220 } },
      { id: 'routes', kind: 'routes', position: { x: 625, y: 220 } },
      { id: 'trail', kind: 'trail', position: { x: 420, y: 420 } },
      { id: 'output', kind: 'output', position: { x: 625, y: 420 } },
    ],
    edges: [
      { from: 'inputs', to: 'landing', input: 'attributes' },
      { from: 'landing', to: 'sites', input: 'landing' },
      { from: 'sites', to: 'connections', input: 'sites' },
      { from: 'inputs', to: 'coast', input: 'attributes' },
      { from: 'connections', to: 'geography', input: 'claims' },
      { from: 'coast', to: 'geography', input: 'field' },
      { from: 'geography', to: 'scatter', input: 'terrain' },
      { from: 'scatter', to: 'routes', input: 'placements' },
      { from: 'routes', to: 'trail', input: 'routes' },
      { from: 'scatter', to: 'output', input: 'placements' },
      { from: 'trail', to: 'output', input: 'surface' },
    ],
  };
}
