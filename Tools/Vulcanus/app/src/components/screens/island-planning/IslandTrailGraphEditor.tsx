import { useEffect, useRef, useState } from 'react';
import { Box, Button, HStack, Input, Select, Text, VStack } from '@chakra-ui/react';
import {
  Handle,
  Position,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../../common/graph/GraphEditor.css';
import './IslandGraphPins.css';
import { readIslandTexture } from './readIslandTexture';
import { GraphCanvas } from '../../common/graph/GraphCanvas';
import { GraphEditorShell } from '../../common/graph/GraphEditorShell';
import { useGraphEditor } from '../../common/graph/useGraphEditor';
import { runEditorHistoryCommand } from '../../../store/useEditorStore';
import { GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { FieldLabel } from '../../common/Typography';
import {
  canConnectTrailNodes,
  createTrailGraph,
  trailNodePorts,
  type TrailGraph,
  type TrailGraphNode,
  type TrailPort,
} from '../../../lib/islandTrailGraphSchema';

type ViewNode = Node<{ kind: TrailGraphNode['kind']; texture?: string }, 'trail'>;

function TrailNode({ data, selected }: NodeProps<ViewNode>) {
  const { title, inputs, output } = trailNodePorts[data.kind];
  return (
    <Box w="144px">
      <GraphNodeFrame title={title} subtitle={data.texture} selected={selected}>
        {inputs.map((port) => (
          <Box key={port} className={`cutscene-graph-port island-pin-${port}`}>
            <Handle
              type="target"
              position={Position.Left}
              id={port}
              aria-label={`${title} ${port} input`}
            />
            <Text fontSize="xs">{port}</Text>
          </Box>
        ))}
        {output && (
          <Box className={`cutscene-graph-port source island-pin-${output}`}>
            <Handle
              type="source"
              position={Position.Right}
              id={output}
              aria-label={`${title} ${output} output`}
            />
            <Text fontSize="xs">{output}</Text>
          </Box>
        )}
      </GraphNodeFrame>
    </Box>
  );
}

const nodeTypes = { trail: TrailNode };

function viewNodes(graph?: TrailGraph): ViewNode[] {
  return (
    graph?.nodes.map((node) => ({
      id: node.id,
      type: 'trail',
      position: node.position,
      data: { kind: node.kind, texture: node.kind === 'texture' ? node.mask.name : undefined },
    })) ?? []
  );
}

export function IslandTrailGraphEditor({
  graph,
  onChange,
}: {
  graph: TrailGraph | undefined;
  onChange: (graph: TrailGraph | undefined) => void;
}) {
  if (!graph)
    return (
      <Button
        type="button"
        size="sm"
        alignSelf="start"
        onClick={() => onChange(createTrailGraph())}
      >
        Create trail graph
      </Button>
    );

  return (
    <ReactFlowProvider>
      <TrailWorkspace graph={graph} onChange={onChange} />
    </ReactFlowProvider>
  );
}

function TrailWorkspace({ graph, onChange }: { graph: TrailGraph; onChange: (graph: TrailGraph | undefined) => void }) {
  const [selectedId, setSelectedId] = useState<string | null>('paint');
  const [error, setError] = useState('');
  const upload = useRef<HTMLInputElement>(null);
  const current = useRef(graph);
  useEffect(() => { current.current = graph; }, [graph]);

  const selected = graph.nodes.find(({ id }) => id === selectedId);
  const edges: Edge[] = graph.edges.map(({ from, to, input }) => ({
    id: `${to}/${input}`,
    source: from,
    sourceHandle: input,
    target: to,
    targetHandle: input,
    className: `island-pin-${input}`,
  }));
  const editor = useGraphEditor<ViewNode>({
    nodes: graph.nodes,
    edges,
    singleSelection: { id: selectedId, onChange: setSelectedId },
    supportsCommand: (command) => ['fit', 'undo', 'redo'].includes(command),
    canOpenPicker: () => false,
    history: runEditorHistoryCommand,
    move,
  });
  function move(moved: { id: string; position: { x: number; y: number } }[]) {
    const positions = new Map(moved.map(({ id, position }) => [id, position]));
    onChange({
      ...graph,
      nodes: graph.nodes.map((node) => {
        const position = positions.get(node.id);
        return position ? { ...node, position } : node;
      }),
    });
  }
  function accepts(connection: Connection | Edge) {
    const source = graph.nodes.find(({ id }) => id === connection.source);
    const target = graph.nodes.find(({ id }) => id === connection.target);
    return Boolean(
      source &&
      target &&
      connection.targetHandle &&
      canConnectTrailNodes(source, target, connection.targetHandle as TrailPort),
    );
  }
  function connect(connection: Connection) {
    if (!accepts(connection)) return;
    const { source, target, targetHandle } = connection;
    onChange({
      ...graph,
      edges: [
        ...graph.edges.filter(({ to, input }) => to !== target || input !== targetHandle),
        { from: source, to: target, input: targetHandle as TrailPort },
      ],
    });
  }
  function changeNode(next: TrailGraphNode) {
    onChange({ ...graph!, nodes: graph.nodes.map((node) => (node.id === next.id ? next : node)) });
  }
  async function importMask(file: File) {
    setError('');
    try {
      const mask = await readIslandTexture(file);
      const latest = current.current;
      if (!latest) return;
      const previous = latest.nodes.find(({ kind }) => kind === 'texture');
      const node: TrailGraphNode =
        previous?.kind === 'texture'
          ? { ...previous, mask }
          : { id: crypto.randomUUID(), kind: 'texture', position: { x: 170, y: 250 }, mask };
      onChange({
        ...latest,
        nodes: previous
          ? latest.nodes.map((entry) => (entry.id === node.id ? node : entry))
          : [...latest.nodes, node],
      });
      setSelectedId(node.id);
    } catch {
      setError(`Could not read ${file.name} as a texture mask.`);
    }
  }

  return (
    <Box as="details" open>
      <Box as="summary" fontWeight="semibold">
        Trail graph
      </Box>
      <VStack align="stretch" spacing={3} mt={2}>
        <HStack flexWrap="wrap">
          <Button size="sm" type="button" onClick={() => upload.current?.click()}>
            Import texture mask
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => onChange(undefined)}>
            Remove trail graph
          </Button>
          <input
            hidden
            ref={upload}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Texture mask file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importMask(file);
              event.target.value = '';
            }}
          />
        </HStack>
        {error && (
          <Text role="alert" color="red.300">
            {error}
          </Text>
        )}
        <Box
          h="300px"
          borderWidth="1px"
          borderColor="editorShellBorder"
          borderRadius="md"
          overflow="hidden"
        >
          <GraphEditorShell editor={editor} choices={[]} toolbar={false}>
            <GraphCanvas<ViewNode>
              nodes={viewNodes(graph)}
              edges={edges}
              nodeTypes={nodeTypes}
              editor={editor}
              fitView
              minZoom={0.3}
              fitViewOptions={{ padding: 0.2 }}
              isValidConnection={accepts}
              onConnect={connect}
            />
          </GraphEditorShell>
        </Box>
        {selected?.kind === 'paint' && (
          <VStack align="start" spacing={2}>
            <Text fontSize="sm" fontWeight="semibold">
              Paint dirt
            </Text>
            <Box as="label" w="full">
              <FieldLabel as="span">Mask source</FieldLabel>
              <Select
                size="sm"
                aria-label="Mask source"
                value={
                  graph.edges.find(({ to, input }) => to === selected.id && input === 'mask')?.from
                }
                onChange={(event) =>
                  connect({
                    source: event.target.value,
                    sourceHandle: 'mask',
                    target: selected.id,
                    targetHandle: 'mask',
                  })
                }
              >
                {graph.nodes
                  .filter(({ kind }) => trailNodePorts[kind].output === 'mask')
                  .map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.kind === 'texture' ? node.mask.name : trailNodePorts[node.kind].title}
                    </option>
                  ))}
              </Select>
            </Box>
            <Box as="label" w="full">
              <FieldLabel as="span">Dirt threshold</FieldLabel>
              <Input
                size="sm"
                aria-label="Dirt threshold"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={Number.isFinite(selected.threshold) ? selected.threshold : ''}
                onChange={(event) =>
                  changeNode({ ...selected, threshold: event.target.valueAsNumber })
                }
              />
            </Box>
          </VStack>
        )}
        {selected?.kind === 'noise' && (
          <VStack align="start" spacing={2}>
            <Text fontSize="sm" fontWeight="semibold">
              Seeded noise
            </Text>
            <Text as="label" fontSize="xs">
              Noise scale (tiles)
              <Input
                size="sm"
                type="number"
                min={1}
                max={96}
                value={Number.isFinite(selected.scale) ? selected.scale : ''}
                onChange={(event) => changeNode({ ...selected, scale: event.target.valueAsNumber })}
              />
            </Text>
            <Text as="label" fontSize="xs">
              Seed offset
              <Input
                size="sm"
                type="number"
                min={0}
                value={Number.isFinite(selected.seedOffset) ? selected.seedOffset : ''}
                onChange={(event) =>
                  changeNode({ ...selected, seedOffset: event.target.valueAsNumber })
                }
              />
            </Text>
          </VStack>
        )}
      </VStack>
    </Box>
  );
}
