import { useEffect, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useStore,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnConnectStartParams,
  type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../../common/graph/GraphEditor.css';
import './IslandGraphPins.css';
import { GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { GraphNodePicker, type GraphChoice } from '../../common/graph/GraphNodePicker';
import { readIslandTexture } from './readIslandTexture';
import {
  canConnectIslandNodes,
  islandGenerationNodes,
  type IslandGenerationGraph,
  type IslandGenerationNode,
  type IslandGenerationStage,
} from '../../../lib/islandGenerationGraph';

type GraphNode = Node<{ kind: IslandGenerationStage; label?: string }, 'island-stage'>;
type Choice = GraphChoice & { kind: 'noise' | 'texture' | 'site'; request?: string };
type Picker = { x: number; y: number; position: XYPosition; from?: OnConnectStartParams };

function StageNode({ data, selected }: NodeProps<GraphNode>) {
  const { title, inputs, output } = islandGenerationNodes[data.kind];
  return (
    <Box w="176px">
      <GraphNodeFrame
        title={title}
        selected={selected}
        subtitle={data.kind === 'trail' ? 'Subgraph' : data.label}
      >
        {inputs.map(([id, source, label]) => (
          <Box className={`cutscene-graph-port island-pin-${source}`} key={id}>
            <Handle
              type="target"
              position={Position.Left}
              id={id}
              aria-label={`${title} ${label} input`}
            />
            <Text fontSize="xs">{label}</Text>
          </Box>
        ))}
        {output && (
          <Box className={`cutscene-graph-port source island-pin-${output[0]}`}>
            <Handle
              type="source"
              position={Position.Right}
              id="output"
              aria-label={`${title} output`}
            />
            <Text fontSize="xs">{output[1]}</Text>
          </Box>
        )}
      </GraphNodeFrame>
    </Box>
  );
}

const nodeTypes = { 'island-stage': StageNode };

export function FitIslandCanvas() {
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const initialized = useNodesInitialized();
  const { fitView } = useReactFlow();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !initialized || width <= 1 || height <= 1) return;
    const frame = requestAnimationFrame(() => {
      fitted.current = true;
      void fitView({ padding: 0.12 });
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, height, initialized, width]);
  return null;
}

const viewNodes = (graph: IslandGenerationGraph, selected: string | null): GraphNode[] =>
  graph.nodes.map((node) => ({
    id: node.id,
    type: 'island-stage',
    position: node.position,
    selected: node.id === selected,
    data: {
      kind: node.kind,
      label:
        node.kind === 'site' ? node.request : node.kind === 'texture' ? node.mask.name : undefined,
    },
  }));

type Props = {
  graph: IslandGenerationGraph;
  siteRequests: { id: string; label: string }[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (graph: IslandGenerationGraph) => void;
  onOpenTrail: () => void;
};

export function IslandGenerationCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <GenerationWorkspace {...props} />
    </ReactFlowProvider>
  );
}

function GenerationWorkspace({
  graph,
  siteRequests,
  selected,
  onSelect,
  onChange,
  onOpenTrail,
}: Props) {
  const { screenToFlowPosition } = useReactFlow();
  const root = useRef<HTMLDivElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const pendingTexture = useRef<Picker>();
  const draggingPin = useRef<OnConnectStartParams>();
  const droppedPin = useRef(false);
  const [picker, setPicker] = useState<Picker>();
  const [error, setError] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState(viewNodes(graph, selected));
  useEffect(() => setNodes(viewNodes(graph, selected)), [graph, selected, setNodes]);
  const stages = new Map(graph.nodes.map(({ id, kind }) => [id, kind]));
  const edges: Edge[] = graph.edges.map(({ from, to, input }) => ({
    id: `${to}/${input}`,
    source: from,
    sourceHandle: 'output',
    target: to,
    targetHandle: input,
    className: `island-pin-${islandGenerationNodes[stages.get(from)!].output?.[0]}`,
  }));
  function accepts(connection: Connection | Edge) {
    const source = graph.nodes.find(({ id }) => id === connection.source);
    const target = graph.nodes.find(({ id }) => id === connection.target);
    return Boolean(
      source &&
      target &&
      connection.targetHandle &&
      canConnectIslandNodes(source, target, connection.targetHandle) &&
      !reaches(source.id, target.id),
    );
  }
  function reaches(from: string, upstream: string, seen = new Set<string>()): boolean {
    if (from === upstream) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return graph.edges.some((edge) => edge.to === from && reaches(edge.from, upstream, seen));
  }
  function openPicker(x: number, y: number, from?: OnConnectStartParams) {
    if (graph.nodes.length >= 32) return;
    const bounds = root.current!.getBoundingClientRect();
    setPicker({
      x: Math.max(0, Math.min(bounds.width - 320, x - bounds.left)),
      y: Math.max(0, Math.min(bounds.height - 410, y - bounds.top)),
      position: screenToFlowPosition({ x, y }),
      from,
    });
  }
  function matchingInput(kind: Choice['kind'], from?: OnConnectStartParams) {
    if (!from?.nodeId) return undefined;
    const origin = islandGenerationNodes[stages.get(from.nodeId)!];
    return islandGenerationNodes[kind].inputs.find(([, type]) => type === origin.output?.[0]);
  }
  const choices: Choice[] = [
    ...(['noise', 'texture'] as const).map((kind) => ({
      id: kind,
      kind,
      label: islandGenerationNodes[kind].title,
      category: islandGenerationNodes[kind].category!,
    })),
    ...siteRequests
      .filter(({ id }) => !graph.nodes.some((node) => node.kind === 'site' && node.request === id))
      .map(({ id, label }) => ({
        id: `site/${id}`,
        kind: 'site' as const,
        label: `Plan site: ${label}`,
        category: 'Placement',
        request: id,
      })),
  ];
  const from = picker?.from;
  const compatible = choices.filter(({ kind }) => {
    if (!from?.nodeId) return true;
    if (from.handleType === 'source') return Boolean(matchingInput(kind, from));
    return islandGenerationNodes[stages.get(from.nodeId)!].inputs.some(
      ([input, type]) =>
        input === from.handleId && type === islandGenerationNodes[kind].output?.[0],
    );
  });
  function insert(node: IslandGenerationNode, at: Picker) {
    const edges = [...graph.edges];
    if (node.kind === 'noise') {
      const seed = graph.nodes.find(({ kind }) => kind === 'inputs')!;
      edges.push({ from: seed.id, to: node.id, input: 'attributes' });
    }
    if (node.kind === 'site') {
      const base = graph.nodes.find(({ kind }) => kind === 'sites')!;
      const origin = at.from;
      const previous = edges.find(
        ({ to, input }) => to === origin?.nodeId && input === origin.handleId,
      );
      const anchors =
        origin?.handleType === 'source' && matchingInput('site', origin)?.[0] === 'sites'
          ? origin.nodeId!
          : origin?.handleType === 'target' && previous
            ? previous.from
            : base.id;
      edges.push({ from: anchors, to: node.id, input: 'sites' });
      if (origin?.handleType === 'source' && matchingInput('site', origin)?.[0] === 'density')
        edges.push({ from: origin.nodeId!, to: node.id, input: 'density' });
    }
    if (at.from?.handleType === 'target') {
      const { nodeId: to, handleId: input } = at.from;
      const prior = edges.findIndex((edge) => edge.to === to && edge.input === input);
      if (prior !== -1) edges.splice(prior, 1);
      edges.push({ from: node.id, to: to!, input: input! });
    }
    onChange({ nodes: [...graph.nodes, node], edges });
    onSelect(node.id);
    setPicker(undefined);
  }
  const insertLatest = useRef(insert);
  insertLatest.current = insert;
  return (
    <Box ref={root} className="cutscene-graph-canvas" h="full">
      <ReactFlow<GraphNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        minZoom={0.15}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => {
          if (droppedPin.current) return;
          setPicker(undefined);
          onSelect(null);
        }}
        onPaneContextMenu={(event) => {
          event.preventDefault();
          openPicker(event.clientX, event.clientY);
        }}
        onConnectStart={(_, params) => {
          setPicker(undefined);
          draggingPin.current = params;
        }}
        onConnectEnd={(event, state) => {
          const origin = draggingPin.current;
          draggingPin.current = undefined;
          if (!origin || state.isValid || state.toNode) return;
          const point = 'changedTouches' in event ? event.changedTouches[0] : event;
          openPicker(point.clientX, point.clientY, origin);
          droppedPin.current = true;
          setTimeout(() => {
            droppedPin.current = false;
          }, 0);
        }}
        onNodeDoubleClick={(_, node) => {
          if (node.data.kind === 'trail') onOpenTrail();
        }}
        onNodeDragStop={(_, node) =>
          onChange({
            ...graph,
            nodes: graph.nodes.map((entry) =>
              entry.id === node.id ? { ...entry, position: node.position } : entry,
            ),
          })
        }
        isValidConnection={accepts}
        onConnect={(connection) => {
          if (!accepts(connection)) return;
          const { source, target, targetHandle } = connection;
          onChange({
            ...graph,
            edges: [
              ...graph.edges.filter(({ to, input }) => to !== target || input !== targetHandle),
              { from: source, to: target, input: targetHandle! },
            ],
          });
        }}
        deleteKeyCode={null}
        edgesReconnectable={false}
      >
        <FitIslandCanvas />
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
      {picker && (
        <GraphNodePicker
          key={`${picker.x}:${picker.y}:${from?.nodeId ?? ''}`}
          x={picker.x}
          y={picker.y}
          choices={compatible}
          onClose={() => setPicker(undefined)}
          onInsert={(choice) => {
            const base = { id: crypto.randomUUID(), position: picker.position };
            if (choice.kind === 'noise') {
              const offset = graph.nodes.filter(({ kind }) => kind === 'noise').length;
              insert({ ...base, kind: 'noise', scale: 6, offset }, picker);
            } else if (choice.kind === 'site') {
              insert({ ...base, kind: 'site', request: choice.request! }, picker);
            } else {
              pendingTexture.current = picker;
              setPicker(undefined);
              upload.current?.click();
            }
          }}
        />
      )}
      <input
        ref={upload}
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label="Island texture field file"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          const at = pendingTexture.current;
          pendingTexture.current = undefined;
          if (!file) return;
          try {
            setError('');
            const mask = await readIslandTexture(file);
            insertLatest.current(
              { id: crypto.randomUUID(), kind: 'texture', position: at!.position, mask },
              at!,
            );
          } catch {
            setError('Could not read this texture field.');
          }
        }}
      />
      {error && (
        <Text position="absolute" bottom={3} right={3} color="red.300" role="alert">
          {error}
        </Text>
      )}
    </Box>
  );
}
