import { z } from 'zod';

const position = z.strictObject({ x: z.number(), y: z.number() });
const node = { id: z.string().min(1), position };
export const islandTextureMaskSchema = z
  .strictObject({
    name: z.string().min(1),
    width: z.int().min(1).max(64),
    height: z.int().min(1).max(64),
    samples: z.array(z.int().min(0).max(255)).max(4096),
  })
  .refine(({ width, height, samples }) => samples.length === width * height, {
    message: 'Mask size must match its sample grid.',
  });
const graphNode = z.discriminatedUnion('kind', [
  z.strictObject({ ...node, kind: z.literal('seed') }),
  z.strictObject({ ...node, kind: z.literal('routes') }),
  z.strictObject({
    ...node,
    kind: z.literal('noise'),
    scale: z.number().min(1).max(96),
    seedOffset: z.int().min(0).max(0xffffffff),
  }),
  z.strictObject({ ...node, kind: z.literal('texture'), mask: islandTextureMaskSchema }),
  z.strictObject({ ...node, kind: z.literal('paint'), threshold: z.number().min(0).max(1) }),
  z.strictObject({ ...node, kind: z.literal('output') }),
]);

const ports = ['seed', 'routes', 'mask', 'terrain'] as const;
export type TrailPort = (typeof ports)[number];
export type TrailGraphNode = z.infer<typeof graphNode>;
export type TrailGraphNodeKind = TrailGraphNode['kind'];

export const trailNodePorts: Record<
  TrailGraphNodeKind,
  { title: string; inputs: TrailPort[]; output?: TrailPort }
> = {
  seed: { title: 'Island seed', inputs: [], output: 'seed' },
  routes: { title: 'Walking network', inputs: [], output: 'routes' },
  noise: { title: 'Seeded noise', inputs: ['seed'], output: 'mask' },
  texture: { title: 'Texture mask', inputs: [], output: 'mask' },
  paint: { title: 'Paint dirt', inputs: ['routes', 'mask'], output: 'terrain' },
  output: { title: 'Island terrain', inputs: ['terrain'] },
};

const edge = z.strictObject({ from: z.string(), to: z.string(), input: z.enum(ports) });
export type TrailGraphEdge = z.infer<typeof edge>;
const graphShape = z.strictObject({
  nodes: z.array(graphNode).max(16),
  edges: z.array(edge).max(16),
});
export type TrailGraph = z.infer<typeof graphShape>;

export function canConnectTrailNodes(from: TrailGraphNode, to: TrailGraphNode, input: TrailPort) {
  return (
    trailNodePorts[from.kind].output === input && trailNodePorts[to.kind].inputs.includes(input)
  );
}

export const islandTrailGraphSchema = graphShape.superRefine(({ nodes, edges }, context) => {
  const byId = new Map(nodes.map((entry) => [entry.id, entry]));
  const issue = (message: string) => context.addIssue({ code: 'custom', message });
  if (byId.size !== nodes.length) issue('Trail graph node IDs must be unique.');
  const inputs = new Set<string>();
  for (const { from, to, input } of edges) {
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target || !canConnectTrailNodes(source, target, input))
      issue('Trail graph connections must join matching ports.');
    const key = JSON.stringify([to, input]);
    if (inputs.has(key)) issue('Each trail graph input accepts one connection.');
    inputs.add(key);
  }
  const outputs = nodes.filter(({ kind }) => kind === 'output');
  if (outputs.length !== 1) {
    issue('The trail graph needs one Island terrain output.');
    return;
  }
  function requireInput(target: TrailGraphNode) {
    for (const input of trailNodePorts[target.kind].inputs) {
      const connection = edges.find(({ to, input: port }) => to === target.id && port === input);
      const source = connection && byId.get(connection.from);
      if (!source || !canConnectTrailNodes(source, target, input)) {
        issue(`${trailNodePorts[target.kind].title} needs a ${input} connection.`);
        continue;
      }
      // Ports move in one direction from seed and routes through paint to terrain.
      requireInput(source);
    }
  }
  requireInput(outputs[0]);
});

export function createTrailGraph(): TrailGraph {
  return {
    nodes: [
      { id: 'seed', kind: 'seed', position: { x: 0, y: 120 } },
      { id: 'routes', kind: 'routes', position: { x: 170, y: 0 } },
      { id: 'noise', kind: 'noise', position: { x: 170, y: 120 }, scale: 3, seedOffset: 0 },
      { id: 'paint', kind: 'paint', position: { x: 350, y: 70 }, threshold: 0.5 },
      { id: 'output', kind: 'output', position: { x: 530, y: 70 } },
    ],
    edges: [
      { from: 'seed', to: 'noise', input: 'seed' },
      { from: 'routes', to: 'paint', input: 'routes' },
      { from: 'noise', to: 'paint', input: 'mask' },
      { from: 'paint', to: 'output', input: 'terrain' },
    ],
  };
}
