import { useEffect, useRef, useState } from 'react';
import { Box, Button, Text } from '@chakra-ui/react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnConnectStartParams,
  type XYPosition,
} from '@xyflow/react';
import { GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { GraphDeleteButton } from '../../common/graph/GraphEditorToolbar';
import { focusGraphOnPointerDown, isGraphDeleteKey } from '../../common/graph/graphKeyboard';
import { GraphNodePicker, type GraphChoice } from '../../common/graph/GraphNodePicker';
import { providesPlannedLandAccess } from '../../../lib/islandFeatureRegistry';
import { removeTrailDestination, trailDestinations } from '../../../lib/islandTrailEndpoints';
import {
  defaultIslandGeography,
  type ElementRequest,
  type IslandElementDefinition,
  type IslandIntent,
  type IslandLandform,
} from '../../../lib/islandPlanningModel';
import { FitIslandCanvas } from './IslandGenerationCanvas';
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
  const { name, area, height, enabled } = landform;
  return (
    <Box w="185px">
      <GraphNodeFrame
        title={name}
        selected={selected}
        subtitle={enabled ? `Ridge · ${area} · height ${height}` : 'Ridge · disabled'}
      />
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

const categories = { beach: 'Landings', population: 'Populations', trail: 'Trails', pond: 'Water' };
type Choice = GraphChoice & ({ definition: IslandElementDefinition } | { landform: 'ridge' });

function CompositionWorkspace({
  intent,
  definitions,
  selected,
  onSelect,
  onRemoveFeature,
  onOpenRoadNetwork,
  updateIntent,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const flow = useReactFlow();
  const [picker, setPicker] = useState<{
    x: number;
    y: number;
    position: XYPosition;
    from?: OnConnectStartParams;
  }>();
  const connecting = useRef<OnConnectStartParams>();
  const droppedPin = useRef(false);
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const [nodes, setNodes, onNodesChange] = useNodesState<CompositionNode>([]);
  useEffect(() => {
    const byId = new Map(definitions.map((definition) => [definition.id, definition]));
    setNodes([
      ...intent.requests.map<FeatureNode>((request, index) => ({
        id: request.id,
        type: 'island-feature',
        position: intent.featurePositions?.[request.id] ?? {
          x: (index % 3) * 290,
          y: Math.floor(index / 3) * 190,
        },
        selected: request.id === selected,
        data: { request, title: islandFeatureTitle(request, byId.get(request.definition)) },
      })),
      ...(intent.landforms ?? []).map<LandformNode>((landform, index) => ({
        id: landformNodeId(landform.id),
        type: 'island-landform',
        position: landform.position ?? { x: index * 240, y: -150 },
        selected: selected === landformNodeId(landform.id),
        data: { landform },
      })),
    ]);
  }, [definitions, intent.requests, intent.featurePositions, intent.landforms, selected, setNodes]);

  const edges = featureLinks(intent.requests).map((edge) => ({
    ...edge,
    selected: selectedEdges.has(edge.id),
  }));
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
  const connections = edges.filter((edge) => edge.selected);
  const featureSelected =
    intent.requests.some((request) => request.id === selected) ||
    intent.landforms?.some(({ id }) => landformNodeId(id) === selected);
  function deleteSelection() {
    if (connections.length) removeConnections(connections);
    else if (featureSelected) onRemoveFeature();
  }
  const choices: Choice[] = [
    ...(!picker?.from ? [{ id: 'ridge', label: 'Inland Ridge', category: 'Landforms', landform: 'ridge' as const }] : []),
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
  function showPicker(clientX: number, clientY: number, from?: OnConnectStartParams) {
    if (from && intent.requests.length >= 32) return;
    const bounds = root.current!.getBoundingClientRect();
    setPicker({
      x: Math.max(0, Math.min(bounds.width - 320, clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height - 410, clientY - bounds.top)),
      position: flow.screenToFlowPosition({ x: clientX, y: clientY }),
      from,
    });
  }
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
      let id = 'inland-ridge';
      for (let i = 2; intent.landforms?.some((landform) => landform.id === id); i++)
        id = `inland-ridge-${i}`;
      const position = picker!.position;
      updateIntent((current) => {
        const geography = current.geography ?? defaultIslandGeography;
        return {
          ...current,
          geography,
          landforms: [...(current.landforms ?? []), {
            id, position, kind: choice.landform, name: choice.label, enabled: true, area: 'north',
            length: { min: 45, max: 65 },
            height: Math.max(1, geography.relief),
            steepness: 1.4,
          }],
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
    <Box
      ref={root}
      className="cutscene-graph-canvas"
      h="full"
      tabIndex={0}
      onPointerDownCapture={(event) => focusGraphOnPointerDown(event, root)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setPicker(undefined);
          setSelectedEdges(new Set());
          onSelect(null);
          return;
        }
        if (!isGraphDeleteKey(event)) return;
        if ((event.target as Element).closest('input, textarea, select, button, [contenteditable]'))
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) deleteSelection();
      }}
    >
      <ReactFlow<CompositionNode, FeatureEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        minZoom={0.15}
        onNodesChange={(changes) => {
          onNodesChange(changes);
          const node = changes.find((change) => change.type === 'select' && change.selected);
          if (node?.type === 'select') onSelect(node.id);
        }}
        onNodeClick={(_, node) => {
          root.current?.focus({ preventScroll: true });
          setPicker(undefined);
          setSelectedEdges(new Set());
          onSelect(node.id);
        }}
        onNodeDoubleClick={(_, node) => {
          if ('request' in node.data && node.data.request.placement.kind === 'trail')
            onOpenRoadNetwork(node.id);
        }}
        onEdgeClick={(_, edge) => {
          root.current?.focus({ preventScroll: true });
          onSelect(edge.target);
        }}
        onEdgesChange={(changes) => {
          const selection = changes.filter((change) => change.type === 'select');
          if (!selection.length) return;
          setSelectedEdges((current) => {
            const next = new Set(current);
            for (const change of selection) {
              if (change.selected) next.add(change.id);
              else next.delete(change.id);
            }
            return next;
          });
        }}
        onPaneClick={() => {
          if (droppedPin.current) return;
          setPicker(undefined);
          onSelect(null);
        }}
        onPaneContextMenu={(event) => {
          event.preventDefault();
          showPicker(event.clientX, event.clientY);
        }}
        onNodeDragStop={(_, node) =>
          updateIntent((current) =>
            node.type === 'island-landform'
              ? {
                  ...current,
                  landforms: current.landforms?.map((landform) =>
                    landformNodeId(landform.id) === node.id
                      ? { ...landform, position: node.position }
                      : landform,
                  ),
                }
              : {
                  ...current,
                  featurePositions: { ...current.featurePositions, [node.id]: node.position },
                },
          )
        }
        isValidConnection={canConnect}
        onConnectStart={(_, params) => {
          connecting.current = params;
          setPicker(undefined);
        }}
        onConnectEnd={(event, state) => {
          const from = connecting.current;
          connecting.current = undefined;
          if (!from?.nodeId || state.isValid || state.toNode) return;
          const origin = intent.requests.find(({ id }) => id === from.nodeId)!;
          if (from.handleType === 'source' && origin.placement.kind === 'trail') return;
          const point = 'changedTouches' in event ? event.changedTouches[0] : event;
          showPicker(point.clientX, point.clientY, from);
          droppedPin.current = true;
          setTimeout(() => {
            droppedPin.current = false;
          }, 0);
        }}
        onConnect={connect}
        edgesReconnectable={false}
        deleteKeyCode={null}
      >
        <FitIslandCanvas />
        <Background />
        <Controls showInteractive={false} />
        <Panel position="top-left">
          <Button
            size="xs"
            onClick={() => {
              const bounds = root.current!.getBoundingClientRect();
              showPicker(bounds.left + 24, bounds.top + 48);
            }}
          >
            Add feature
          </Button>
          <GraphDeleteButton
            disabled={!featureSelected && connections.length === 0}
            onClick={deleteSelection}
          />
        </Panel>
      </ReactFlow>
      {picker && (
        <GraphNodePicker
          key={`${picker.x}:${picker.y}`}
          x={picker.x}
          y={picker.y}
          choices={choices}
          onInsert={insertChoice}
          onClose={() => setPicker(undefined)}
        />
      )}
    </Box>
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
