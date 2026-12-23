import { z } from 'zod';

const resourceId = z.string().regex(/^[a-z0-9][a-z0-9_-]*:[a-z0-9][a-z0-9_.-]*$/);
const resource = { $schema: z.string().optional(), id: resourceId, name: z.string().trim().min(1) };
const size = z.number().min(0.02).max(4);
// The production TS config disables strictNullChecks; Zod still requires all three coordinates.
const axes = (coordinate: z.ZodNumber) =>
  z.tuple([coordinate, coordinate, coordinate]) as unknown as z.ZodType<[number, number, number]>;
const vector = axes(z.number().min(-4).max(4));
const shape = { size: axes(size) };
const color = z.string().regex(/^#[0-9a-f]{6}$/i);

export const plantElementSchema = z.discriminatedUnion('kind', [
  z.object({ ...resource, ...shape, kind: z.enum(['ellipsoid', 'box', 'wedge']) }),
  z.object({ ...resource, ...shape, kind: z.literal('leaf'), color }),
  z.object({ ...resource, kind: z.literal('mesh'), path: z.string().regex(/^assets\/(?:[\w~ .-]+\/)*[\w~ .-]+\.glb$/i).refine(path => !path.split('/').includes('..')) }),
]);
export type PlantElement = z.infer<typeof plantElementSchema>;
export type PlantVolumeElement = Extract<PlantElement, { kind: 'ellipsoid' | 'box' | 'wedge' }>;
export const isPlantVolume = (element: PlantElement): element is PlantVolumeElement =>
  element.kind === 'ellipsoid' || element.kind === 'box' || element.kind === 'wedge';

const base = { id: z.string().min(1), position: z.object({ x: z.number(), y: z.number() }) };
const node = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('stems'), height: size, spread: size, color }),
  z.object({ ...base, kind: z.literal('volume'), element: resourceId.optional(), center: vector }),
  z.object({ ...base, kind: z.literal('difference') }),
  z.object({ ...base, kind: z.literal('mesh'), element: resourceId.optional() }),
  z.object({ ...base, kind: z.literal('scatter'), count: z.number().int().min(1).max(96), scale: size }),
  z.object({ ...base, kind: z.literal('assemble') }),
]);
export type PlantNode = z.infer<typeof node>;
type Kind = PlantNode['kind'];
type Signal = 'volume' | 'mesh';
export const plantNodes: Record<Kind, { title: string; output?: Signal; inputs: Record<string, Signal> }> = {
  stems: { title: 'Grow Stems', output: 'mesh', inputs: {} },
  volume: { title: 'Canopy Volume', output: 'volume', inputs: {} },
  difference: { title: 'CSG Difference', output: 'volume', inputs: { Canopy: 'volume', Cutter: 'volume' } },
  mesh: { title: 'Leaf Mesh', output: 'mesh', inputs: {} },
  scatter: { title: 'Scatter Leaf Mesh', output: 'mesh', inputs: { Volume: 'volume', Mesh: 'mesh' } },
  assemble: { title: 'Assemble', inputs: { Stems: 'mesh', Foliage: 'mesh' } },
};

const wire = z.object({ from: z.string(), to: z.string(), input: z.string() });
export type PlantWire = z.infer<typeof wire>;
export const plantSchema = z.object({
  ...resource, seed: z.number().int().min(0).max(2147483647),
  spriteSize: z.object({ width: z.number().int().min(4), height: z.number().int().min(4) }).optional(),
  windPixels: z.number().int().min(0).max(2).optional(),
  nodes: z.array(node).max(40), edges: z.array(wire).max(80),
}).superRefine((plant, context) => {
  const nodes = new Map(plant.nodes.map(item => [item.id, item]));
  if (nodes.size !== plant.nodes.length || plant.nodes.filter(item => item.kind === 'assemble').length !== 1)
    context.addIssue({ code: 'custom', message: 'A plant needs unique node IDs and exactly one Assemble node.' });
  const prior: PlantWire[] = [];
  for (const edge of plant.edges) {
    if (!canConnectPlant({ ...plant, edges: prior }, edge) ||
        prior.some(item => item.to === edge.to && item.input === edge.input))
      context.addIssue({ code: 'custom', message: `Invalid connection to ${edge.to} / ${edge.input}.` });
    prior.push(edge);
  }
});

export type Plant = z.infer<typeof plantSchema>;

export function canConnectPlant(plant: Pick<Plant, 'nodes' | 'edges'>, { from, to, input }: PlantWire) {
  const source = plant.nodes.find(item => item.id === from);
  const target = plant.nodes.find(item => item.id === to);
  if (!source || !target || !plantNodes[source.kind].output ||
      plantNodes[source.kind].output !== plantNodes[target.kind].inputs[input]) return false;
  const seen = new Set<string>();
  function reaches(id: string): boolean {
    if (id === from) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return plant.edges.some(edge => edge.from === id && reaches(edge.to));
  }
  return !reaches(to);
}

export function newPlantNode(kind: Kind, id: string, position: PlantNode['position']): PlantNode {
  const base = { id, position };
  switch (kind) {
    case 'stems': return { ...base, kind, height: 0.28, spread: 0.24, color: '#734622' };
    case 'volume': return { ...base, kind, center: [0, 0.35, 0] };
    case 'scatter': return { ...base, kind, count: 28, scale: 1 };
    default: return { ...base, kind };
  }
}

export function newPlant(id: string, name: string): Plant {
  return {
    id, name, seed: 42,
    nodes: [newPlantNode('stems', 'stems', { x: 40, y: 60 }), newPlantNode('assemble', 'assemble', { x: 320, y: 60 })],
    edges: [{ from: 'stems', to: 'assemble', input: 'Stems' }],
  };
}
