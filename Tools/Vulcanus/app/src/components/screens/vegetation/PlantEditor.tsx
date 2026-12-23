import { useEffect, useRef, useState } from 'react';
import { Box, Button, Checkbox, Flex, FormControl, FormLabel, HStack, Input, NumberInput, NumberInputField, Select, Text, VStack } from '@chakra-ui/react';
import { Handle, Position, ReactFlowProvider, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { TbDice5 } from 'react-icons/tb';
import { useEditorStore, runEditorHistoryCommand } from '../../../store/useEditorStore';
import {
  canConnectPlant, isPlantVolume, newPlantNode, plantNodes, plantElementSchema, plantSchema,
  type Plant, type PlantElement, type PlantNode, type PlantWire,
} from '../../../lib/plants';
import { buildPlant } from '../../../lib/plantGeometry';
import { chooseProjectMesh } from '../../../lib/buildings/kitAssets';
import { projectGameLight } from '../../../lib/gameLight';
import { EditorWorkspaceShell } from '../../common/EditorWorkspaceShell';
import { CompactInput } from '../../common/Fields';
import { InspectorShell } from '../../common/InspectorShell';
import { ToolbarToggleButton } from '../../common/Toolbar';
import { FitGraphOnOpen, GraphCanvas } from '../../common/graph/GraphCanvas';
import { GraphEditorShell } from '../../common/graph/GraphEditorShell';
import { GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { useGraphEditor } from '../../common/graph/useGraphEditor';
import { mountOrbitView } from '../building/ArchitecturePreview';
import { plantPixelBounds, plantScene, renderPlant, showPlantCutter } from './plantRender';
import { bakePlant } from './bakePlant';

type EditorNode = Node<{ kind: PlantNode['kind']; element?: string }, 'plant'>;
const wireKey = ({ to, input }: PlantWire) => `${to}/${input}`;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const MAX_SEED = 2147483647;

function PlantNodeView({ data, selected }: NodeProps<EditorNode>) {
  const { title, inputs, output } = plantNodes[data.kind];
  return (
    <Box w="176px">
      <GraphNodeFrame title={title} selected={selected} subtitle={data.element}>
        {Object.keys(inputs).map(input => (
          <Box className="cutscene-graph-port" key={input}>
            <Handle type="target" position={Position.Left} id={input} aria-label={`${title} ${input} input`} />
            <Text fontSize="xs">{input}</Text>
          </Box>
        ))}
        {output && (
          <Box className="cutscene-graph-port source">
            <Handle type="source" position={Position.Right} id="output" aria-label={`${title} output`} />
            <Text fontSize="xs">{output === 'mesh' ? 'Mesh' : 'Volume'}</Text>
          </Box>
        )}
      </GraphNodeFrame>
    </Box>
  );
}

const nodeTypes = { plant: PlantNodeView };

function PlantGraph({ plant, onChange, selected, select }: {
  plant: Plant; onChange: (plant: Plant) => void; selected: string | null; select: (id: string | null) => void;
}) {
  const nodes: EditorNode[] = plant.nodes.map(node => ({
    id: node.id, type: 'plant', position: node.position,
    data: { kind: node.kind, ...('element' in node ? { element: node.element } : {}) },
  }));
  const edges: Edge[] = plant.edges.map(edge => ({
    id: wireKey(edge), source: edge.from, target: edge.to, sourceHandle: 'output', targetHandle: edge.input,
  }));
  const current = plant.nodes.find(node => node.id === selected);
  const editor = useGraphEditor<EditorNode>({
    nodes, edges,
    singleSelection: { id: selected, onChange: select },
    supportsCommand: command => ['add', 'delete', 'fit', 'undo', 'redo'].includes(command),
    canOpenPicker: () => nodes.length < 40,
    canDeleteSelection: (_, wires) => !!wires.size || Boolean(current && current.kind !== 'assemble'),
    history: runEditorHistoryCommand,
    run() {
      const wires = editor.selectedEdges;
      if (wires.size) onChange({ ...plant, edges: plant.edges.filter(edge => !wires.has(wireKey(edge))) });
      else if (current && current.kind !== 'assemble') {
        onChange({
          ...plant, nodes: plant.nodes.filter(node => node.id !== current.id),
          edges: plant.edges.filter(edge => edge.from !== current.id && edge.to !== current.id),
        });
      }
      editor.clear();
    },
    move(moved) {
      const positions = new Map(moved.map(({ id, position }) => [id, position]));
      onChange({ ...plant, nodes: plant.nodes.map(node => ({
        ...node, position: positions.get(node.id) ?? node.position,
      })) });
    },
  });
  const from = editor.picker?.from;
  const origin = plant.nodes.find(node => node.id === from?.nodeId);
  const choices = (Object.keys(plantNodes) as PlantNode['kind'][]).filter(kind => {
    if (kind === 'assemble') return false;
    if (!from || !origin) return true;
    return from.handleType === 'source'
      ? Object.values(plantNodes[kind].inputs).includes(plantNodes[origin.kind].output!)
      : Boolean(from.handleId && plantNodes[kind].output === plantNodes[origin.kind].inputs[from.handleId]);
  }).map(kind => ({ id: kind, label: plantNodes[kind].title, category: 'Vegetation', kind }));
  function connect(candidate: Plant, wire: PlantWire) {
    return {
      ...candidate, edges: [...candidate.edges.filter(edge => wireKey(edge) !== wireKey(wire)), wire],
    };
  }
  return (
    <GraphEditorShell editor={editor} choices={choices} onInsert={({ kind }) => {
      if (!editor.picker) return;
      const node = newPlantNode(kind, crypto.randomUUID(), editor.picker.position);
      let next = { ...plant, nodes: [...plant.nodes, node] };
      if (origin && from?.handleType === 'source') {
        const input = Object.keys(plantNodes[kind].inputs).find(key => plantNodes[kind].inputs[key] === plantNodes[origin.kind].output);
        if (input) next = connect(next, { from: origin.id, to: node.id, input });
      } else if (origin && from?.handleId) {
        next = connect(next, { from: node.id, to: origin.id, input: from.handleId });
      }
      onChange(next);
      select(node.id);
      editor.setPicker(undefined);
    }}>
      <GraphCanvas<EditorNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} editor={editor} minZoom={0.15}
        deleteKeyCode={null} edgesReconnectable={false}
        isValidConnection={({ source, target, targetHandle }) =>
          !!targetHandle && canConnectPlant(plant, { from: source, to: target, input: targetHandle })}
        onConnect={({ source, target, targetHandle }) => {
          if (!targetHandle) return;
          const wire = { from: source, to: target, input: targetHandle };
          if (canConnectPlant(plant, wire)) onChange(connect(plant, wire));
        }}
      >
        <FitGraphOnOpen />
      </GraphCanvas>
    </GraphEditorShell>
  );
}

function Amount({ label, value, onChange, min, max = Infinity, step = 0.05 }: {
  label: string; value: number; onChange: (value: number) => void; min: number; max?: number; step?: number;
}) {
  return (
    <FormControl>
      <FormLabel>{label}</FormLabel>
      <NumberInput value={value} min={min} max={max} step={step} size="sm"
        onChange={(_, number) => {
          if (Number.isFinite(number) && number >= min && number <= max) onChange(number);
        }}>
        <NumberInputField aria-label={label} />
      </NumberInput>
    </FormControl>
  );
}

function Dimensions({ value, onChange, position = false }: {
  value: [number, number, number]; onChange: (value: [number, number, number]) => void; position?: boolean;
}) {
  return (
    <HStack align="start">
      {(position ? ['East', 'Up', 'South'] : ['Width', 'Height', 'Depth']).map((label, index) => (
        <Amount key={label} label={label} value={value[index]} min={position ? -4 : 0.02} max={4}
          onChange={number => {
            const next: [number, number, number] = [...value];
            next[index] = number;
            onChange(next);
          }} />
      ))}
    </HStack>
  );
}

function NodeFields({ node, elements, change }: {
  node: PlantNode; elements: PlantElement[]; change: (node: PlantNode) => void;
}) {
  if (node.kind === 'volume' || node.kind === 'mesh') {
    const compatible = elements.filter(element => isPlantVolume(element) === (node.kind === 'volume'));
    return (
      <>
        <FormControl>
          <FormLabel>Plant element</FormLabel>
          <Select value={node.element ?? ''} placeholder="Choose an element"
            onChange={event => change({ ...node, element: event.target.value || undefined })}>
            {compatible.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </FormControl>
        {node.kind === 'volume' && <Dimensions position value={node.center} onChange={center => change({ ...node, center })} />}
      </>
    );
  }
  if (node.kind === 'stems') return (
    <>
      <Amount label="Height" value={node.height} min={0.02} max={4} onChange={height => change({ ...node, height })} />
      <Amount label="Spread" value={node.spread} min={0.02} max={4} onChange={spread => change({ ...node, spread })} />
      <FormControl><FormLabel>Bark</FormLabel><Input type="color" value={node.color} onChange={e => change({ ...node, color: e.target.value })} /></FormControl>
    </>
  );
  if (node.kind === 'scatter') return (
    <>
      <Amount label="Leaf count" value={node.count} min={1} max={96} step={1}
        onChange={count => { if (Number.isInteger(count)) change({ ...node, count }); }} />
      <Amount label="Mesh scale" value={node.scale} min={0.02} max={4} onChange={scale => change({ ...node, scale })} />
    </>
  );
  return null;
}

export function PlantEditor({ id }: { id: string }) {
  const saved = useEditorStore(state => state.plants.find(entry => entry.id === id));
  const draft = useEditorStore(state => state.islandConceptDrafts[`plant:${id}`]) as Plant | undefined;
  const plant = draft ?? saved;
  const elements = useEditorStore(state => state.plantElements);
  const project = useEditorStore(state => state.project);
  const projectPath = useEditorStore(state => state.projectPath);
  const [selection, select] = useState<string | null>(null);
  const selected = plant?.nodes.find(node => node.id === selection);
  const orbit = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState<Plant>();
  const [artSize, setArtSize] = useState<{ width: number; height: number }>();
  const [previewError, setPreviewError] = useState('');
  const [baking, setBaking] = useState(false);
  const [bakeResult, setBakeResult] = useState('');
  const [seedEdit, setSeedEdit] = useState<{ plantId: string; builtSeed: number; text: string }>();
  const update = (next: Plant) => useEditorStore.getState().updateIslandConceptDraft('plant', id, next);

  useEffect(() => {
    if (!plant || !orbit.current || !preview.current) return;
    const host = orbit.current;
    const canvas = preview.current;
    let cancelled = false;
    let release: (() => void) | undefined;
    setRendered(undefined);
    setPreviewError('');
    canvas.width = canvas.height = 0;
    void buildPlant(plant, elements).then(result => {
      if (cancelled) { result.dispose(); return; }
      release = result.dispose;
      const tileSize = project!.tileSize;
      const frame = plantScene(result.model, projectGameLight(project), tileSize, plant.spriteSize);
      const { scene } = frame;
      renderPlant(canvas, frame, tileSize);
      setArtSize(plantPixelBounds(canvas));
      const releaseCutter = showPlantCutter(scene, plant, elements, selection, result.model.scale.x);
      release = () => { releaseCutter?.(); result.dispose(); };
      const view = mountOrbitView(host, scene, 'Plant 3D orbit');
      release = () => { view.dispose(); releaseCutter?.(); result.dispose(); };
      setRendered(plant);
    }).catch(error => {
      if (!cancelled) {
        setPreviewError(message(error));
        setRendered(undefined);
      }
    });
    return () => { cancelled = true; release?.(); };
  }, [plant, elements, project, selection]);

  if (!plant) return <Text p={4}>Plant unavailable.</Text>;
  const tileSize = project!.tileSize;
  const art = rendered === plant ? artSize : undefined;
  const spriteSize = plant.spriteSize;
  const rows = Math.ceil((spriteSize?.height ?? art?.height ?? 0) / tileSize);
  const overSize = art && (art.width > (spriteSize?.width ?? tileSize) || (spriteSize && art.height > spriteSize.height));
  const resize = (axis: 'width' | 'height', value: number) => {
    if (spriteSize && Number.isInteger(value)) update({ ...plant, spriteSize: { ...spriteSize, [axis]: value } });
  };
  const seedText = seedEdit?.plantId === id && seedEdit.builtSeed === plant.seed ? seedEdit.text : String(plant.seed);
  const seed = Number(seedText);
  const validSeed = seedText !== '' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED;
  const seedPending = !validSeed || seed !== plant.seed;
  const buildSeed = (next: number) => {
    setSeedEdit(undefined);
    setBakeResult('');
    if (next !== plant.seed) update({ ...plant, seed: next });
  };
  async function bake() {
    if (!plant || !preview.current || !projectPath || baking || rendered !== plant) return;
    setBaking(true);
    setBakeResult('');
    try {
      plantSchema.parse(plant);
      const pixels = document.createElement('canvas');
      pixels.width = preview.current.width;
      pixels.height = preview.current.height;
      pixels.getContext('2d')!.drawImage(preview.current, 0, 0);
      await useEditorStore.getState().saveIslandConcept('plant', id);
      await bakePlant(plant, pixels, projectPath);
      setBakeResult(`Baked map object ${id}.`);
    } catch (error) {
      setBakeResult(message(error));
    } finally {
      setBaking(false);
    }
  }
  return (
    <EditorWorkspaceShell rightPanelDefaultSize={36} rightPanelMinSize={24}
      content={<ReactFlowProvider><PlantGraph plant={plant} onChange={update} selected={selection} select={select} /></ReactFlowProvider>}
      rightPanel={
        <InspectorShell title={selected ? plantNodes[selected.kind].title : 'Plant'}>
          <Flex as="form" align="end" gap={1} onSubmit={event => {
            event.preventDefault();
            if (validSeed) buildSeed(seed);
          }}>
            <FormControl>
              <FormLabel htmlFor="plant-seed">Seed</FormLabel>
              <CompactInput id="plant-seed" type="number" min={0} max={MAX_SEED} step={1} value={seedText}
                onChange={event => setSeedEdit({ plantId: id, builtSeed: plant.seed, text: event.target.value })} />
            </FormControl>
            <Button size="sm" type="submit" isDisabled={!validSeed}>Build</Button>
            <ToolbarToggleButton type="button" label="Try next seed" icon={<TbDice5 />} isDisabled={baking}
              onClick={() => buildSeed((plant.seed + 1) % (MAX_SEED + 1))} />
          </Flex>
          <Checkbox isChecked={!!spriteSize} onChange={event => update({ ...plant, spriteSize: event.target.checked ? {
            width: Math.min(tileSize, Math.max(4, art?.width ?? tileSize)),
            height: Math.max(4, art?.height ?? tileSize),
          } : undefined })}>Set sprite size</Checkbox>
          {spriteSize && <HStack>
            <Amount label="Sprite width (px)" min={4} max={tileSize} step={1} value={spriteSize.width} onChange={value => resize('width', value)} />
            <Amount label="Sprite height (px)" min={4} step={1} value={spriteSize.height} onChange={value => resize('height', value)} />
          </HStack>}
          <Amount label="Wind at tip (px)" min={0} max={2} step={1} value={plant.windPixels ?? 0}
            onChange={windPixels => { if (Number.isInteger(windPixels)) update({ ...plant, windPixels }); }} />
          {selected && <NodeFields node={selected} elements={elements}
            change={node => update({ ...plant, nodes: plant.nodes.map(entry => entry.id === node.id ? node : entry) })} />}
          <Text fontSize="sm">3D Orbit</Text>
          <Box ref={orbit} h="180px" bg="editorCanvasBg" />
          <Text fontSize="sm">Game Camera</Text>
          {!!rows && <Text fontSize="xs" color="editorMutedText">
            {art && `${art.width} × ${art.height} px artwork · `}1 × {rows} tiles baked
          </Text>}
          <Flex bg="editorCanvasBg" minH="96px" align="center" justify="center">
            <Box as="canvas" ref={preview} aria-label="Plant game camera" sx={{ imageRendering: 'pixelated', zoom: 3 }} />
          </Flex>
          {previewError && <Text role="alert" fontSize="sm">{previewError}</Text>}
          {overSize && <Text role="alert" fontSize="sm">The artwork exceeds the sprite frame.</Text>}
          <Button size="sm" isLoading={baking} isDisabled={seedPending || rendered !== plant || !!previewError || !!overSize} onClick={() => void bake()}>
            Bake Object
          </Button>
          {bakeResult && <Text role="status" fontSize="sm">{bakeResult}</Text>}
        </InspectorShell>
      }
    />
  );
}

export function PlantElementEditor({ id }: { id: string }) {
  const saved = useEditorStore(state => state.plantElements.find(entry => entry.id === id));
  const draft = useEditorStore(state => state.islandConceptDrafts[`plant-element:${id}`]) as PlantElement | undefined;
  const element = draft ?? saved;
  const projectPath = useEditorStore(state => state.projectPath);
  const [assetError, setAssetError] = useState('');
  if (!element) return <Text p={4}>Plant element unavailable.</Text>;
  const change = (entry: PlantElement) => useEditorStore.getState().updateIslandConceptDraft('plant-element', id, entry);
  return (
      <VStack align="stretch">
        <FormControl><FormLabel>Name</FormLabel><Input value={element.name} onChange={event => change({ ...element, name: event.target.value })} /></FormControl>
        <FormControl><FormLabel>Shape</FormLabel>
          <Select value={element.kind} onChange={event => {
            const kind = event.target.value as PlantElement['kind'];
            const base = { id, name: element.name, $schema: element.$schema };
            if (kind === 'mesh') change({ ...base, kind, path: '' });
            else if (kind === 'leaf') change({ ...base, kind, size: [0.12, 0.1, 0.12], color: '#5f6b3c' });
            else change({ ...base, kind, size: 'size' in element ? element.size : [0.6, 0.3, 0.4] });
          }}>
            <option value="ellipsoid">Ellipsoid volume</option>
            <option value="box">Box volume</option>
            <option value="wedge">Wedge volume</option>
            <option value="leaf">Leaf cluster</option>
            <option value="mesh">GLB mesh</option>
          </Select>
        </FormControl>
        {element.kind === 'mesh'
          ? <FormControl isInvalid={!plantElementSchema.safeParse(element).success}><FormLabel>Project GLB path</FormLabel>
              <HStack>
                <Input value={element.path} placeholder="assets/leaf-cluster.glb" onChange={event => {
                  setAssetError('');
                  change({ ...element, path: event.target.value });
                }} />
                {projectPath && <Button onClick={() => {
                  setAssetError('');
                  void chooseProjectMesh(projectPath).then(path => {
                    if (path && useEditorStore.getState().projectPath === projectPath)
                      change(plantElementSchema.parse({ ...element, path }));
                  }).catch(error => setAssetError(message(error)));
                }}>Choose GLB</Button>}
              </HStack>
              {assetError && <Text role="alert">{assetError}</Text>}
            </FormControl>
          : <Dimensions value={element.size} onChange={size => change({ ...element, size })} />}
        {element.kind === 'leaf' && <FormControl><FormLabel>Foliage</FormLabel>
          <Input type="color" value={element.color} onChange={event => change({ ...element, color: event.target.value })} />
        </FormControl>}
      </VStack>
  );
}
