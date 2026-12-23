import { Box, Button, Text } from '@chakra-ui/react';
import {
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { GraphDeleteButton } from '../../common/graph/GraphEditorToolbar';
import { FitGraphOnOpen, GraphCanvas } from '../../common/graph/GraphCanvas';
import { GraphEditorShell } from '../../common/graph/GraphEditorShell';
import { useGraphEditor } from '../../common/graph/useGraphEditor';
import { runEditorHistoryCommand } from '../../../store/useEditorStore';
import { type GraphChoice } from '../../common/graph/GraphNodePicker';
import { providesPlannedLandAccess } from '../../../lib/islandFeatureRegistry';
import { removeTrailDestination, trailDestinations } from '../../../lib/islandTrailEndpoints';
import {
  defaultIslandGeography,
  type ElementRequest,
  type IslandElementDefinition,
  type IslandIntent,
  type IslandLandform,
} from '../../../lib/islandPlanningModel';
import { ROCK_PIECE_DEFAULTS } from '../../../lib/rockPieces';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { createIslandRequest } from './IslandSchemaForm';

type FeatureNode = Node<
  {
    request: ElementRequest;
    title: string;
  },
  'island-feature'
>;
type LandformNode = Node<{ landform: IslandLandform }, 'island-landform'>;
type CompositionNode = FeatureNode | LandformNode;
export const landformNodeId = (id: string) => `landform:${id}`;
type Relationship = { endpoint: 'from' | 'to' } | { ruleId: string };
type FeatureEdge = Edge<{ relationship: Relationship }>;

function rangeText(min: number, max: number) {
  return min === max ? String(min) : `${min}–${max}`;
}

const distributions = {
  site: 'Planned sites',
  fixed: 'Fixed location',
  random: 'Scattered',
  clustered: 'Clusters',
};

export function islandFeatureTitle(request: ElementRequest, definition?: IslandElementDefinition) {
  const { placement } = request;
  const title = definition?.name ?? request.definition;
  return placement.kind === 'beach' && placement.facing
    ? `${placement.facing[0].toUpperCase()}${placement.facing.slice(1)} ${title.toLowerCase()}`
    : title;
}

function FeatureCard({ data: { request, title }, selected }: NodeProps<FeatureNode>) {
  const { count, placement } = request;
  const { min, max } = count.desired ?? count.allowed;
  const detail =
    placement.kind === 'population'
      ? distributions[placement.distribution.kind]
      : placement.kind === 'pond'
        ? `${placement.size.min}–${placement.size.max} tiles across`
        : placement.kind === 'building'
          ? 'Level ground, door on a trail'
          : `${placement.width} tiles wide`;
  const trail = placement.kind === 'trail';
  const relationship = request.constraints?.some(
    (constraint) =>
      (trail || constraint.kind !== 'reachable') &&
      'target' in constraint &&
      'request' in constraint.target,
  );
  return (
    <Box w="185px">
      <GraphNodeFrame
        title={title}
        selected={selected}
        subtitle={`${rangeText(min, max)} · ${detail}`}
      >
        {trail ? (
          <>
            <FeaturePort title={title} id="from" label="From" />
            <FeaturePort title={title} id="to" label="Endpoints" />
          </>
        ) : (
          <FeaturePort title={title} id="reachable" label="Reachable from" />
        )}
        {relationship && (
          <FeaturePort title={title} id="rule" label="Other rule" connectable={false} />
        )}
        <Box className="cutscene-graph-port source island-pin-layout">
          <Handle
            type="source"
            position={Position.Right}
            id="feature"
            aria-label={`${title} feature output`}
          />
          <Text fontSize="xs">Feature</Text>
        </Box>
      </GraphNodeFrame>
    </Box>
  );
}

function FeaturePort({
  id,
  label,
  title,
  connectable = true,
}: {
  id: string;
  label: string;
  title: string;
  connectable?: boolean;
}) {
  return (
    <Box className={`cutscene-graph-port island-pin-${id === 'reachable' ? 'routes' : 'layout'}`}>
      <Handle
        type="target"
        position={Position.Left}
        id={id}
        isConnectable={connectable}
        aria-label={`${title} ${label} input`}
      />
      <Text fontSize="xs">{label}</Text>
    </Box>
  );
}

function LandformCard({ data: { landform }, selected }: NodeProps<LandformNode>) {
  const { name, enabled } = landform;
  const subtitle =
    landform.kind === 'ridge'
      ? enabled
        ? `Ridge · ${landform.area} · height ${landform.height}`
        : 'Ridge · disabled'
      : landform.kind === 'rockMass'
        ? enabled
          ? `Rock · ${landform.area} · ${landform.height} lvl${
              landform.vegetation !== 'natural' ? ` · ${landform.vegetation}` : ''
            }`
          : 'Rock · disabled'
        : enabled
          ? `${landform.shape[0].toUpperCase()}${landform.shape.slice(1)}s · ${rangeText(
              landform.count.min,
              landform.count.max,
            )} · ${landform.zone}`
          : 'Rock pieces · disabled';
  return (
    <Box w="185px">
      <GraphNodeFrame title={name} selected={selected} subtitle={subtitle} />
    </Box>
  );
}

const nodeTypes = { 'island-feature': FeatureCard, 'island-landform': LandformCard };

function featureLinks(requests: ElementRequest[]): FeatureEdge[] {
  const ids = new Set(requests.map(({ id }) => id));
  return requests.flatMap(({ id, placement, constraints }) => {
    function link(
      source: string,
      targetHandle: string,
      key: string,
      label: string,
      relationship: Relationship,
    ): FeatureEdge {
      return {
        id: `${id}/${key}`,
        source,
        sourceHandle: 'feature',
        target: id,
        targetHandle,
        label,
        data: { relationship },
        markerEnd: { type: MarkerType.ArrowClosed },
        className: `island-pin-${targetHandle === 'reachable' ? 'routes' : 'layout'}`,
      };
    }
    const links: FeatureEdge[] = [];
    if (placement.kind === 'trail') {
      if (ids.has(placement.from))
        links.push(link(placement.from, 'from', 'from', 'Starts at', { endpoint: 'from' }));
      if (ids.has(placement.to))
        links.push(link(placement.to, 'to', 'to', 'Leads to', { endpoint: 'to' }));
      for (const destination of placement.branches ?? [])
        if (ids.has(destination))
          links.push(link(destination, 'to', `to/${destination}`, 'Leads to', { endpoint: 'to' }));
    }
    for (const constraint of constraints ?? []) {
      if (
        !('target' in constraint) ||
        !('request' in constraint.target) ||
        !ids.has(constraint.target.request)
      )
        continue;
      const reachable = constraint.kind === 'reachable';
      const label = reachable
        ? constraint.hopRange
          ? `Walk ${rangeText(constraint.hopRange.min, constraint.hopRange.max)} tiles`
          : 'Walkable'
        : { distance: 'Distance', separation: 'Separation', avoid: 'Avoid' }[constraint.kind];
      links.push(
        link(
          constraint.target.request,
          reachable && placement.kind !== 'trail' ? 'reachable' : 'rule',
          `rule/${constraint.id}`,
          label,
          { ruleId: constraint.id },
        ),
      );
    }
    return links;
  });
}

type Props = {
  intent: IslandIntent;
  definitions: IslandElementDefinition[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onRemoveFeature: () => void;
  onOpenRoadNetwork: (id: string) => void;
  updateIntent: (change: (intent: IslandIntent) => IslandIntent) => void;
};

export function IslandCompositionCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CompositionWorkspace {...props} />
    </ReactFlowProvider>
  );
}

const categories = { beach: 'Landings', population: 'Populations', trail: 'Trails', pond: 'Water', building: 'Buildings' };
type Choice =
  | (GraphChoice & { definition: IslandElementDefinition })
  | (GraphChoice & { landform: IslandLandform['kind'] });

function CompositionWorkspace({
  intent,
  definitions,
  selected,
  onSelect,
  onRemoveFeature,
  onOpenRoadNetwork,
  updateIntent,
}: Props) {
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const nodes: CompositionNode[] = [
      ...intent.requests.map<FeatureNode>((request, index) => ({
        id: request.id,
        type: 'island-feature',
        position: intent.featurePositions?.[request.id] ?? {
          x: (index % 3) * 290,
          y: Math.floor(index / 3) * 190,
        },
        data: { request, title: islandFeatureTitle(request, byId.get(request.definition)) },
      })),
      ...(intent.landforms ?? []).map<LandformNode>((landform, index) => ({
        id: landformNodeId(landform.id),
        type: 'island-landform',
        position: landform.position ?? { x: index * 240, y: -150 },
        data: { landform },
      })),
  ];
  const links = featureLinks(intent.requests);
  const featureSelected = nodes.some(({ id }) => id === selected);
  const editor = useGraphEditor<CompositionNode>({
    nodes,
    edges: links,
    singleSelection: { id: selected, onChange: onSelect, inspectEdgeTarget: true },
    supportsCommand: (command) => ['add', 'delete', 'fit', 'undo', 'redo'].includes(command),
    canOpenPicker: (from) => !from || (intent.requests.length < 32 &&
      (from.handleType !== 'source' ||
        intent.requests.find(({ id }) => id === from.nodeId)?.placement.kind !== 'trail')),
    canDeleteSelection: (_, edges) => featureSelected || links.some(({ id }) => edges.has(id)),
    history: runEditorHistoryCommand,
    run: deleteSelection,
    move,
  });
  const { picker, setPicker, setSelectedEdges } = editor;

  function move(moved: { id: string; position: { x: number; y: number } }[]) {
    const positions = new Map(moved.map(({ id, position }) => [id, position]));
    updateIntent((current) => ({
      ...current,
      featurePositions: {
        ...current.featurePositions,
        ...Object.fromEntries(current.requests.flatMap(({ id }) =>
          positions.has(id) ? [[id, positions.get(id)!]] : [])),
      },
      landforms: current.landforms?.map((landform) => {
        const position = positions.get(landformNodeId(landform.id));
        return position ? { ...landform, position } : landform;
      }),
    }));
  }
  function removeConnections(removed: FeatureEdge[]) {
    const ids = new Set(removed.map(({ id }) => id));
    updateIntent((current) => ({
      ...current,
      requests: current.requests.map((request) => {
        let next = request;
        for (const edge of removed) {
          if (edge.target !== request.id) continue;
          const { relationship } = edge.data!;
          if ('endpoint' in relationship) {
            const { endpoint } = relationship;
            if (next.placement.kind === 'trail') {
              if (endpoint === 'to')
                next = { ...next, placement: removeTrailDestination(next.placement, edge.source) };
              else if (next.placement.from === edge.source)
                next = { ...next, placement: { ...next.placement, from: '' } };
            }
          } else {
            next = {
              ...next,
              constraints: next.constraints?.filter(
                (rule) =>
                  rule.id !== relationship.ruleId ||
                  !('target' in rule) ||
                  !('request' in rule.target) ||
                  rule.target.request !== edge.source,
              ),
            };
          }
        }
        return next;
      }),
    }));
    setSelectedEdges((current) => new Set([...current].filter((id) => !ids.has(id))));
    onSelect(null);
  }
  const connections = links.filter(({ id }) => editor.selectedEdges.has(id));
  function deleteSelection() {
    if (connections.length) removeConnections(connections);
    else if (featureSelected) onRemoveFeature();
  }
  const choices: Choice[] = [
    ...(!picker?.from
      ? [
          { id: 'ridge', label: 'Inland Ridge', category: 'Landforms', landform: 'ridge' as const },
          { id: 'rockMass', label: 'Rock Formation', category: 'Landforms', landform: 'rockMass' as const },
          { id: 'rockPieces', label: 'Rock Pieces', category: 'Landforms', landform: 'rockPieces' as const },
        ]
      : []),
    ...(intent.requests.length < 32 ? definitions
      .filter(({ placement }) => placement.kind !== 'trail' || !placement.roadStyle)
      .filter(({ placement }) => !picker?.from || placement.kind !== 'trail')
      .map((definition) => ({
        id: definition.id,
        label: definition.name,
        category: categories[definition.placement.kind],
        definition,
      })) : []),
  ];
  function canConnect({ source, target, targetHandle }: Connection | Edge) {
    if (source === target) return false;
    const from = intent.requests.find(({ id }) => id === source);
    const to = intent.requests.find(({ id }) => id === target);
    if (!from || !to) return false;
    if (targetHandle === 'reachable')
      return (
        to.placement.kind !== 'trail' &&
        from.placement.kind !== 'trail' &&
        !to.constraints?.some(
          (rule) =>
            rule.kind === 'reachable' && 'request' in rule.target && rule.target.request === source,
        )
      );
    if (to.placement.kind !== 'trail' || !providesPlannedLandAccess(from)) return false;
    const destinations = trailDestinations(to.placement);
    return targetHandle === 'from'
      ? !destinations.includes(source)
      : targetHandle === 'to' &&
          to.placement.from !== source &&
          !destinations.includes(source) &&
          destinations.length < 31;
  }
  function connect(connection: Connection) {
    if (!canConnect(connection)) return;
    const { source, target, targetHandle } = connection;
    updateIntent((current) => ({
      ...current,
      requests: current.requests.map((request) =>
        request.id === target ? bindRelationship(request, source, targetHandle) : request,
      ),
    }));
    onSelect(target);
  }
  function insertChoice(choice: Choice) {
    if ('landform' in choice) {
      const baseId =
        choice.landform === 'ridge'
          ? 'inland-ridge'
          : choice.landform === 'rockMass'
            ? 'rock-formation'
            : 'rock-pieces';
      let id = baseId;
      for (let i = 2; intent.landforms?.some((landform) => landform.id === id); i++)
        id = `${baseId}-${i}`;
      const position = picker!.position;
      const paletteRocks = useTerrainStore.getState().palette?.rockTypes ?? [];
      const defaultRock = paletteRocks[0]?.id ?? 'base:limestone';
      const defaultSeaRock =
        paletteRocks.find(({ id: rockId }) => rockId.includes('boulder') || rockId.includes('sea'))?.id ??
        defaultRock;
      updateIntent((current) => {
        const geography = current.geography ?? defaultIslandGeography;
        const landform: IslandLandform =
          choice.landform === 'ridge'
            ? {
                id,
                position,
                kind: 'ridge',
                name: choice.label,
                enabled: true,
                area: 'north',
                length: { min: 45, max: 65 },
                height: Math.max(1, geography.relief),
                steepness: 1.4,
              }
            : choice.landform === 'rockMass'
              ? {
                  id,
                  position,
                  kind: 'rockMass',
                  name: choice.label,
                  enabled: true,
                  area: 'north',
                  length: { min: 30, max: 50 },
                  rockTypeId: defaultRock,
                  height: 2,
                  steepness: 1.5,
                  vegetation: 'natural',
                }
              : {
                  id,
                  position,
                  kind: 'rockPieces',
                  name: choice.label,
                  enabled: true,
                  zone: 'sea',
                  shape: 'stack',
                  rockTypeId: defaultSeaRock,
                  count: { min: 3, max: 6 },
                  radius: {
                    min: Math.round(ROCK_PIECE_DEFAULTS.stack.radius * 0.8 * 100) / 100,
                    max: Math.round(ROCK_PIECE_DEFAULTS.stack.radius * 1.4 * 100) / 100,
                  },
                  height: {
                    min: Math.round(ROCK_PIECE_DEFAULTS.stack.height * 0.7 * 10) / 10,
                    max: Math.round(ROCK_PIECE_DEFAULTS.stack.height * 1.3 * 10) / 10,
                  },
                  minSpacing: 5,
                };
        return {
          ...current,
          geography,
          landforms: [...(current.landforms ?? []), landform],
        };
      });
      setPicker(undefined);
      onSelect(landformNodeId(id));
      return;
    }
    const { definition } = choice;
    const base =
      definition.id
        .split(':')
        .at(-1)!
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/^[^a-z0-9]+/, '') || 'feature';
    let id = base;
    for (let i = 2; intent.requests.some((request) => request.id === id); i++) id = `${base}-${i}`;
    const request = createIslandRequest(definition, id);
    const from = picker!.from;
    if (
      from?.handleType === 'target' &&
      (from.handleId === 'from' || from.handleId === 'to') &&
      request.placement.kind === 'population'
    )
      request.placement.distribution = { kind: 'site' };
    if (request.placement.kind === 'trail') {
      const endpoints = intent.requests.filter(providesPlannedLandAccess);
      request.placement.from = endpoints[0]?.id ?? '';
      request.placement.to = endpoints[1]?.id ?? '';
    }
    updateIntent((current) => ({
      ...current,
      requests: [
        ...current.requests.map((entry) =>
          from?.handleType === 'target' && from.nodeId === entry.id
            ? bindRelationship(entry, id, from.handleId)
            : entry,
        ),
        from?.handleType === 'source'
          ? bindRelationship(request, from.nodeId!, 'reachable')
          : request,
      ],
      featurePositions: { ...current.featurePositions, [id]: picker!.position },
    }));
    setPicker(undefined);
    onSelect(id);
  }
  return (
    <GraphEditorShell editor={editor} choices={choices} onInsert={insertChoice} toolbar={false}>
      <GraphCanvas<CompositionNode, FeatureEdge>
        nodes={nodes}
        edges={links}
        nodeTypes={nodeTypes}
        editor={editor}
        minZoom={0.15}
        onNodeDoubleClick={(_, node) => {
          if ('request' in node.data && node.data.request.placement.kind === 'trail')
            onOpenRoadNetwork(node.id);
        }}
        isValidConnection={canConnect}
        onConnect={connect}
      >
        <FitGraphOnOpen />
        <Panel position="top-left">
          <Button
            size="xs"
            onClick={() => editor.command('add')}
          >
            Add feature
          </Button>
          <GraphDeleteButton
            disabled={!editor.hasEditableSelection}
            onClick={() => editor.command('delete')}
          />
        </Panel>
      </GraphCanvas>
    </GraphEditorShell>
  );
}

function bindRelationship(request: ElementRequest, source: string, handle: string | null) {
  const { placement } = request;
  if (placement.kind === 'trail') {
    if (handle === 'from') return { ...request, placement: { ...placement, from: source } };
    if (handle === 'to')
      return {
        ...request,
        placement: placement.to
          ? { ...placement, branches: [...(placement.branches ?? []), source] }
          : { ...placement, to: source },
      };
  }
  const rules = request.constraints ?? [];
  if (
    rules.some(
      (rule) =>
        rule.kind === 'reachable' && 'request' in rule.target && rule.target.request === source,
    )
  )
    return request;
  let id = `walk-from-${source}`;
  for (let i = 2; rules.some((rule) => rule.id === id); i++) id = `walk-from-${source}-${i}`;
  return {
    ...request,
    constraints: [...rules, { id, kind: 'reachable' as const, target: { request: source } }],
  };
}
