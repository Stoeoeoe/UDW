import { useEffect, useState, type RefObject } from 'react';
import {
  Box,
  Button,
  Checkbox,
  FormControl,
  HStack,
  Input,
  Menu,
  MenuButton,
  MenuGroup,
  MenuItem,
  MenuList,
  Portal,
  Select,
} from '@chakra-ui/react';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlowProvider,
  type XYPosition,
  type Node,
  type NodeProps,
  type Connection,
} from '@xyflow/react';
import type {
  ElementRequest,
  IslandElementDefinition,
  RoadConnection,
  RoadNetwork,
} from '../../../lib/islandPlanningModel';
import {
  layOutRoadNetwork,
  removeRoadSelection,
  roadAnchorId,
  roadConnectionKey,
  roadEndpointPair,
  roadStyles,
} from '../../../lib/islandTrailEndpoints';
import { runEditorHistoryCommand } from '../../../store/useEditorStore';
import { GraphCanvas } from '../../common/graph/GraphCanvas';
import { GraphEditorShell } from '../../common/graph/GraphEditorShell';
import { GraphDeleteButton } from '../../common/graph/GraphEditorToolbar';
import { GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { useGraphEditor } from '../../common/graph/useGraphEditor';
import { FieldLabel } from '../../common/Typography';
import { islandFeatureTitle } from './IslandCompositionCanvas';
import { FitIslandCanvas } from './IslandGenerationCanvas';

type ViewNode = Node<{ title: string; source: string; color?: string }, 'road-anchor'>;
const segmentNodeId = (id: string) => `segment:${id}`;

function RoadAnchorCard({ data, selected }: NodeProps<ViewNode>) {
  return (
    <Box width="168px" borderTop={data.color ? '2px solid' : undefined} borderTopColor={data.color}>
      <GraphNodeFrame title={data.title} subtitle={data.source} selected={selected}>
        <Handle type="target" position={Position.Left} aria-label={`${data.title} road input`} />
        <Handle type="source" position={Position.Right} aria-label={`${data.title} road output`} />
      </GraphNodeFrame>
    </Box>
  );
}

const nodeTypes = { 'road-anchor': RoadAnchorCard };
type TrailPlacement = Extract<ElementRequest['placement'], { kind: 'trail' }>;

interface Props {
  network: RoadNetwork;
  placement: TrailPlacement;
  requests: ElementRequest[];
  definitions: IslandElementDefinition[];
  inspector: RefObject<HTMLDivElement>;
  onSelectRoad: (key: string | null) => void;
  onChange: (placement: TrailPlacement) => void;
}

export function IslandRoadNetworkCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <RoadNetworkWorkspace {...props} />
    </ReactFlowProvider>
  );
}

function RoadNetworkWorkspace({
  network,
  placement,
  requests,
  definitions,
  inspector,
  onSelectRoad,
  onChange,
}: Props) {
  const entry = placement.from;
  const styles = roadStyles(definitions);
  const [featureId, setFeatureId] = useState('');
  const [showRoadNodes, setShowRoadNodes] = useState(false);
  const updateNetwork = (roadNetwork: RoadNetwork) => onChange({ ...placement, roadNetwork });
  const showsSegment = (link: RoadConnection) =>
    Boolean(link.id && (showRoadNodes || !link.from || !link.to));
  const bound = new Set(network.anchors.map(({ request }) => request));
  const available = requests.flatMap((request) => {
    if (
      !bound.has(request.id) ||
      request.placement.kind !== 'population' ||
      request.placement.distribution.kind !== 'site'
    )
      return [];
    const site = Array.from({ length: request.count.allowed.max }, (_, i) => i).find(
      (i) => !network.anchors.some((anchor) => anchor.request === request.id && anchor.site === i),
    );
    return site === undefined ? [] : [{ request, site }];
  });
  const definitionFor = (request: ElementRequest) =>
    definitions.find(({ id }) => id === request.definition);
  function move(nodes: { id: string; position: XYPosition }[]) {
    const positions = new Map(nodes.map(({ id, position }) => [id, position]));
    updateNetwork({
      ...network,
      anchors: network.anchors.map((anchor) => {
        const position = positions.get(anchor.id);
        return position ? { ...anchor, position } : anchor;
      }),
      connections: network.connections.map((link) => {
        const position = link.id && positions.get(segmentNodeId(link.id));
        return position ? { ...link, position } : link;
      }),
    });
  }
  const edges = network.connections.flatMap((link) => {
    const key = roadConnectionKey(link);
    const edge = (id: string, source: string, target: string) => ({
      id,
      source,
      target,
      kind: 'road',
      className: 'island-pin-layout',
    });
    const style = link.style && styles.get(link.style);
    if (!showsSegment(link))
      return [
        {
          ...edge(key, link.from, link.to),
          label: style ? style.name : undefined,
          labelStyle: { fill: 'var(--chakra-colors-editorText)' },
          labelBgStyle: { fill: 'var(--chakra-colors-editorPanelBg)' },
          style: style ? { stroke: style.color } : undefined,
        },
      ];
    const node = segmentNodeId(link.id!);
    return [
      ...(link.from ? [edge(`${key}:from`, link.from, node)] : []),
      ...(link.to ? [edge(`${key}:to`, node, link.to)] : []),
    ];
  });
  const editor = useGraphEditor<ViewNode>({
    nodes: [
      ...network.anchors.map(({ id, request, site }) => ({
        id,
        kind: request === entry && site === 0 ? 'entry' : 'anchor',
      })),
      ...network.connections.flatMap((link) =>
        showsSegment(link) ? [{ id: segmentNodeId(link.id!), kind: 'segment' }] : [],
      ),
    ],
    edges,
    supportsCommand: (command) => ['delete', 'fit', 'undo', 'redo'].includes(command),
    run(command) {
      if (command === 'delete' && editor.hasEditableSelection) {
        const roads = new Set(editor.selectedEdges);
        for (const { id } of network.connections)
          if (id && editor.selected.has(segmentNodeId(id))) roads.add(id);
        onChange(removeRoadSelection(placement, network, editor.selected, roads));
        editor.clear();
        editor.root.current?.focus();
      } else if (command === 'undo' || command === 'redo') {
        runEditorHistoryCommand(command);
      }
    },
    move,
    finishDrag: move,
    insertable: () => false,
  });
  const nodes: ViewNode[] = network.anchors.map((anchor, i) => {
    const request = requests.find(({ id }) => id === anchor.request);
    const title = request ? islandFeatureTitle(request, definitionFor(request)) : anchor.request;
    return {
      id: anchor.id,
      type: 'road-anchor',
      position: anchor.position ?? { x: (i % 2) * 205, y: Math.floor(i / 2) * 125 },
      selected: editor.selected.has(anchor.id),
      data: {
        title: anchor.label ?? (anchor.site ? `${title} ${anchor.site + 1}` : title),
        source:
          anchor.request === entry && anchor.site === 0
            ? 'Entrance'
            : anchor.kind === 'hub'
              ? 'Hub'
              : `Spot ${anchor.site + 1}`,
      },
    };
  });
  for (const [i, link] of network.connections.entries()) {
    if (!link.id || !link.style || !showsSegment(link)) continue;
    const id = segmentNodeId(link.id);
    const style = styles.get(link.style);
    const from = nodes.find((node) => node.id === link.from);
    const to = nodes.find((node) => node.id === link.to);
    nodes.push({
      id,
      type: 'road-anchor',
      position:
        link.position ??
        (from && to
          ? { x: (from.position.x + to.position.x) / 2, y: (from.position.y + to.position.y) / 2 }
          : { x: 205, y: i * 125 }),
      selected: editor.selected.has(id),
      data: {
        title: style?.name ?? link.style,
        source: `${link.width ?? style?.width ?? placement.width} tiles wide`,
        color: style?.color,
      },
    });
  }
  const selectedLink = network.connections.find((link) => {
    const key = roadConnectionKey(link);
    return (
      editor.selectedEdges.has(key) ||
      Boolean(
        link.id &&
        (editor.selected.has(segmentNodeId(link.id)) ||
          editor.selectedEdges.has(`${key}:from`) ||
          editor.selectedEdges.has(`${key}:to`)),
      )
    );
  });
  const selectedRoad = selectedLink ? roadConnectionKey(selectedLink) : null;
  useEffect(() => onSelectRoad(selectedRoad), [selectedRoad, onSelectRoad]);
  const selectedAnchor =
    editor.selected.size === 1
      ? network.anchors.find(({ id }) => editor.selected.has(id))
      : undefined;
  const entrance = network.anchors.find(({ request, site }) => request === entry && site === 0);
  const destinations = network.anchors.filter(({ id }) => id !== entrance?.id);
  const hub =
    destinations.find(({ id }) => id === selectedAnchor?.id) ??
    destinations.find(({ kind }) => kind === 'hub') ??
    destinations[0];
  const selected = available.find(({ request }) => request.id === featureId) ?? available[0];
  const pin = editor.picker?.from;
  const pinnedSegment = network.connections.find(
    ({ id }) => id && segmentNodeId(id) === pin?.nodeId,
  );
  const canAttachAnchor = pinnedSegment
    ? !(pin?.handleType === 'source' ? pinnedSegment.to : pinnedSegment.from)
    : !pin || network.connections.length < 128;
  const anchorChoices =
    network.anchors.length < 64 && canAttachAnchor
      ? available.map(({ request, site }) => ({
          id: request.id,
          label: `${islandFeatureTitle(request, definitionFor(request))} ${site + 1}`,
          category: 'Site anchors',
          kind: 'anchor' as const,
          request,
          site,
        }))
      : [];
  const styleChoices =
    network.connections.length < 128 && !pin?.nodeId?.startsWith('segment:')
      ? [...styles].map(([id, style]) => ({
          id,
          label: style.name,
          category: 'Road segments',
          kind: 'segment' as const,
        }))
      : [];
  function addSegment(style: string) {
    const id = `road-${crypto.randomUUID()}`;
    const anchor = pin?.nodeId ?? '';
    updateNetwork({
      ...network,
      connections: [
        ...network.connections,
        {
          id,
          style,
          from: pin?.handleType === 'source' ? anchor : '',
          to: pin?.handleType === 'target' ? anchor : '',
          position: editor.picker?.position,
        },
      ],
    });
    setShowRoadNodes(true);
    editor.clear();
    editor.setSelected(new Set([segmentNodeId(id)]));
    editor.root.current?.focus();
  }
  function addAnchor(
    { request, site }: { request: ElementRequest; site: number },
    position?: XYPosition,
    fromPin?: typeof pin,
  ) {
    const id = roadAnchorId(network, request.id, site);
    const link =
      fromPin?.nodeId &&
      (fromPin.handleType === 'source'
        ? { from: fromPin.nodeId, to: id }
        : { from: id, to: fromPin.nodeId });
    const segment = fromPin && pinnedSegment;
    updateNetwork({
      anchors: [...network.anchors, { id, request: request.id, site, position }],
      connections: segment
        ? network.connections.map((existing) =>
            existing === segment
              ? { ...segment, [fromPin?.handleType === 'source' ? 'to' : 'from']: id }
              : existing,
          )
        : link
          ? [...network.connections, link]
          : network.connections,
    });
    editor.clear();
    editor.setSelected(new Set([id]));
    editor.root.current?.focus();
  }
  function proposedConnection({ source, target }: Pick<Connection, 'source' | 'target'>) {
    const fromSegment = network.connections.find(({ id }) => id && segmentNodeId(id) === source);
    const toSegment = network.connections.find(({ id }) => id && segmentNodeId(id) === target);
    if (source === target || (fromSegment && toSegment)) return;
    const previous = fromSegment ?? toSegment;
    if (fromSegment?.to || toSegment?.from || (!previous && network.connections.length >= 128))
      return;
    const link: RoadConnection = fromSegment
      ? { ...fromSegment, to: target }
      : toSegment
        ? { ...toSegment, from: source }
        : { from: source, to: target };
    if (
      link.from &&
      link.to &&
      (link.from === link.to ||
        network.connections.some(
          (other) => other !== previous && roadEndpointPair(other) === roadEndpointPair(link),
        ))
    )
      return;
    return { link, previous };
  }
  function editLink(updates: Partial<RoadConnection>) {
    updateNetwork({
      ...network,
      connections: network.connections.map((link) =>
        link === selectedLink ? { ...link, ...updates } : link,
      ),
    });
  }
  function applyLayout(pattern: Parameters<typeof layOutRoadNetwork>[2]) {
    if (!entrance || !hub) return;
    updateNetwork(layOutRoadNetwork(network, entrance.id, pattern, hub.id));
    editor.clear();
    requestAnimationFrame(() => editor.command('fit'));
  }
  return (
    <GraphEditorShell
      editor={editor}
      choices={[...anchorChoices, ...styleChoices]}
      onInsert={(choice) =>
        choice.kind === 'segment'
          ? addSegment(choice.id)
          : addAnchor(choice, editor.picker?.position, pin)
      }
      toolbar={
        <HStack px={3} py={1} bg="editorSectionBg" flexWrap="wrap">
          <Menu>
            <MenuButton as={Button} size="xs" isDisabled={!entrance || !destinations.length}>
              Quick layout
            </MenuButton>
            <MenuList>
              <MenuGroup title="Replace road connections">
                <MenuItem onClick={() => applyLayout('direct')}>Direct from entrance</MenuItem>
                {hub && destinations.length > 1 && (
                  <MenuItem onClick={() => applyLayout('hub')}>
                    Via {nodes.find(({ id }) => id === hub.id)?.data.title}
                  </MenuItem>
                )}
                {destinations.length > 1 && (
                  <MenuItem onClick={() => applyLayout('chain')}>Visit stops in order</MenuItem>
                )}
              </MenuGroup>
            </MenuList>
          </Menu>
          {network.connections.some(({ id }) => Boolean(id)) && (
            <Checkbox
              size="sm"
              isChecked={showRoadNodes}
              onChange={(event) => {
                setShowRoadNodes(event.target.checked);
                editor.clear();
              }}
            >
              Show road nodes
            </Checkbox>
          )}
          {selected && (
            <>
              <Select
                size="xs"
                aria-label="Feature for road anchor"
                w="auto"
                value={selected.request.id}
                onChange={(event) => setFeatureId(event.target.value)}
              >
                {available.map(({ request }) => (
                  <option key={request.id} value={request.id}>
                    {islandFeatureTitle(request, definitionFor(request))}
                  </option>
                ))}
              </Select>
              <Button
                size="xs"
                isDisabled={network.anchors.length >= 64}
                onClick={() => addAnchor(selected)}
              >
                Add site anchor
              </Button>
            </>
          )}
          {selectedAnchor && (
            <>
              <Input
                size="xs"
                aria-label="Road anchor name"
                placeholder="Anchor name"
                w="140px"
                value={selectedAnchor.label ?? ''}
                onChange={(event) => {
                  const label = event.target.value;
                  updateNetwork({
                    ...network,
                    anchors: network.anchors.map((anchor) =>
                      anchor.id === selectedAnchor.id
                        ? { ...anchor, label: label || undefined }
                        : anchor,
                    ),
                  });
                }}
              />
              <Checkbox
                size="sm"
                isChecked={selectedAnchor.kind === 'hub'}
                onChange={(event) =>
                  updateNetwork({
                    ...network,
                    anchors: network.anchors.map((anchor) =>
                      anchor.id === selectedAnchor.id
                        ? { ...anchor, kind: event.target.checked ? 'hub' : undefined }
                        : anchor,
                    ),
                  })
                }
              >
                Hub
              </Checkbox>
            </>
          )}
          <GraphDeleteButton
            disabled={!editor.hasEditableSelection}
            onClick={() => editor.command('delete')}
          />
        </HStack>
      }
    >
      {selectedLink && styles.size > 0 && (
        <Portal containerRef={inspector}>
          <HStack align="end" flexWrap="wrap" py={2}>
            <FormControl as="label" w="auto">
              <FieldLabel as="span">Road style</FieldLabel>
              <Select
                size="xs"
                w="auto"
                aria-label="Road style"
                value={selectedLink.style ?? ''}
                onChange={(event) => {
                  const style = event.target.value;
                  const id = selectedLink.id ?? `road-${crypto.randomUUID()}`;
                  editLink(
                    style
                      ? { id, style }
                      : {
                          id: undefined,
                          style: undefined,
                          width: undefined,
                          routing: undefined,
                          coverage: undefined,
                          bend: undefined,
                          position: undefined,
                        },
                  );
                  editor.clear();
                  if (style && showRoadNodes) editor.setSelected(new Set([segmentNodeId(id)]));
                  else
                    editor.setSelectedEdges(new Set([style ? id : roadEndpointPair(selectedLink)]));
                }}
              >
                <option
                  value=""
                  disabled={Boolean(selectedLink.id && (!selectedLink.from || !selectedLink.to))}
                >
                  Default trail
                </option>
                {[...styles].map(([id, style]) => (
                  <option key={id} value={id}>
                    {style.name}
                  </option>
                ))}
              </Select>
            </FormControl>
            {selectedLink.style && (
              <>
                <FormControl as="label" w="auto">
                  <FieldLabel as="span">Width (tiles)</FieldLabel>
                  <Input
                    size="xs"
                    w="74px"
                    type="number"
                    min={1}
                    max={5}
                    aria-label="Road width"
                    placeholder={String(styles.get(selectedLink.style)?.width ?? '')}
                    value={selectedLink.width ?? ''}
                    onChange={(event) =>
                      editLink({
                        width: event.target.value ? event.target.valueAsNumber : undefined,
                      })
                    }
                  />
                </FormControl>
                <FormControl as="label" w="auto">
                  <FieldLabel as="span">Routing</FieldLabel>
                  <Select
                    size="xs"
                    w="auto"
                    aria-label="Road routing"
                    value={selectedLink.routing ?? ''}
                    onChange={(event) =>
                      editLink({
                        routing: (event.target.value || undefined) as RoadConnection['routing'],
                      })
                    }
                  >
                    <option value="">Style routing</option>
                    <option value="shortest">Shortest</option>
                    <option value="winding">Winding</option>
                  </Select>
                </FormControl>
                <FormControl as="label" w="auto">
                  <FieldLabel as="span">Surface coverage</FieldLabel>
                  <Input
                    size="xs"
                    w="74px"
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    aria-label="Road surface coverage"
                    placeholder={String(styles.get(selectedLink.style)?.coverage ?? '')}
                    value={selectedLink.coverage ?? ''}
                    onChange={(event) =>
                      editLink({
                        coverage: event.target.value ? event.target.valueAsNumber : undefined,
                      })
                    }
                  />
                </FormControl>
                <FormControl as="label" w="auto">
                  <FieldLabel as="span">Bend</FieldLabel>
                  <Input
                    size="xs"
                    w="74px"
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    aria-label="Road bend"
                    placeholder={String(styles.get(selectedLink.style)?.bend ?? '')}
                    value={selectedLink.bend ?? ''}
                    onChange={(event) =>
                      editLink({
                        bend: event.target.value ? event.target.valueAsNumber : undefined,
                      })
                    }
                  />
                </FormControl>
              </>
            )}
          </HStack>
        </Portal>
      )}
      <GraphCanvas<ViewNode>
        {...editor.canvasProps}
        nodes={nodes}
        edges={edges.map((edge) => ({ ...edge, selected: editor.selectedEdges.has(edge.id) }))}
        nodeTypes={nodeTypes}
        minZoom={0.15}
        isValidConnection={(connection) => Boolean(proposedConnection(connection))}
        onConnect={(connection) => {
          const proposed = proposedConnection(connection);
          if (!proposed) return;
          const { link, previous } = proposed;
          updateNetwork({
            ...network,
            connections: previous
              ? network.connections.map((existing) => (existing === previous ? link : existing))
              : [...network.connections, link],
          });
          editor.clear();
          if (link.id && showsSegment(link)) editor.setSelected(new Set([segmentNodeId(link.id)]));
          else editor.setSelectedEdges(new Set([roadConnectionKey(link)]));
        }}
      >
        <FitIslandCanvas />
        <Background />
        <Controls showInteractive={false} />
      </GraphCanvas>
    </GraphEditorShell>
  );
}
