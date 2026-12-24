import { loadBakedExtents } from '../../../lib/buildings/bakedExtents';
import { isIslandBuilding } from '../../../lib/islandBuildingFeature';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { prettifyError, ZodError } from 'zod';
import { FiHexagon, FiSun } from 'react-icons/fi';
import {
  Box,
  Button,
  Checkbox,
  Flex,
  FormControl,
  HStack,
  Input,
  Select,
  Spinner,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Text,
  Textarea,
  VStack,
} from '@chakra-ui/react';
import { fileSystem } from '../../../lib/fileSystem';
import {
  normalizeResourceDocument,
  resourceFileKey,
  resourceRegistry,
  type IslandPlanningResourceKind,
  type ResourceDocuments,
} from '../../../lib/resourceRegistry';
import { DEFAULT_ID_PREFIX, qualifyResourceId } from '../../../lib/resourceIds';
import { resolveIslandBiome } from '../../../lib/biomes';
import {
  bakeIslandMap,
  selectQuickTestIslandTileset,
} from '../../../lib/islandMapBake';
import { wildernessExample } from '../../../lib/islandPlanningExample';
import {
  islandCandidateResourceSchema,
  islandSpecificationSchema,
  type IslandCandidate,
  type IslandCandidateResource,
  type IslandIntent,
  type IslandSpecification,
} from '../../../lib/islandPlanningModel';
import { generateIslandCandidates, validateIslandCandidate } from '../../../lib/islandPlanner';
import { providesPlannedLandAccess } from '../../../lib/islandFeatureRegistry';
import { isIslandSceneryObject } from '../../../lib/islandSiteScenery';
import {
  createRoadNetwork,
  removeTrailDestination,
  roadConnectionKey,
  syncRoadNetwork,
} from '../../../lib/islandTrailEndpoints';
import { useEditorStore } from '../../../store/useEditorStore';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { IslandCandidatePreview } from './IslandCandidatePreview';
import { IslandBakeMapDialog } from './IslandBakeMapDialog';
import { IslandGenerationCanvas } from './IslandGenerationCanvas';
import { IslandCompositionCanvas, islandFeatureTitle, landformNodeId } from './IslandCompositionCanvas';
import { IslandRoadNetworkCanvas } from './IslandRoadNetworkCanvas';
import { IslandTrailGraphEditor } from './IslandTrailGraphEditor';
import { TrailMaskPreview } from './TrailMaskPreview';
import { FieldLabel } from '../../common/Typography';
import { EditorHeaderActions } from '../../common/EditorDocumentFrame';
import { InspectorShell } from '../../common/InspectorShell';
import type { IslandConceptKind } from '../../../store/slices/islandConceptSlice';
import { IslandLandformForm, IslandRequestForm, IslandSchemaForm, type IslandFormContext } from './IslandSchemaForm';
import { createEditorResourceDocument } from '../../../lib/editorResourceTypes';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { useSaveStore } from '../../../lib/saveManager';
import { EmptyScreen } from '../common/EmptyScreen';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import {
  createIslandGenerationGraph,
  islandGenerationNodes,
  canRemoveIslandGenerationNode,
  removeIslandGenerationNode,
  type IslandGenerationGraph,
} from '../../../lib/islandGenerationGraph';

const defaultGenerationGraph = createIslandGenerationGraph();

const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const message = (error: unknown) =>
  error instanceof ZodError
    ? prettifyError(error)
    : error instanceof Error
      ? error.message
      : String(error);
const assetCatalogs = async () => {
  const { objects, entityTypes, buildings, project } = useEditorStore.getState();
  const terrain = useTerrainStore.getState();
  if (!terrain.palette && !terrain.loadError) {
    try {
      await terrain.load();
    } catch {
      // Projects without a terrain palette still generate islands without rock types.
    }
  }
  const rockTypes = useTerrainStore.getState().palette?.rockTypes;
  return {
    objectIds: new Set(objects.map(({ id }) => id)),
    entityIds: new Set(entityTypes.map(({ id }) => id)),
    buildings,
    buildingExtents: await loadBakedExtents(buildings, project?.idPrefix),
    ...(rockTypes ? { rockTypeIds: new Set(rockTypes.map(({ id }) => id)) } : {}),
  };
};

function resolveSeed(value: string, batchSize = 1) {
  const seed = Number(value);
  if (!value.trim() || !Number.isInteger(seed) || seed < -1)
    throw new Error('Enter a non-negative integer seed or -1 for random.');
  if (seed !== -1) return seed;

  // Leave room for the batch's consecutive seeds within the planner's uint32 range.
  const highestStart = 0xffffffff - (batchSize - 1);
  const random = new Uint32Array(1);
  do {
    crypto.getRandomValues(random);
  } while (random[0] > highestStart);
  return random[0];
}

async function generateRuns(
  specification: IslandSpecification,
  seeds: number[],
): Promise<IslandCandidate[]> {
  const resources = { definitions: useEditorStore.getState().islandElements, ...(await assetCatalogs()) };
  return fileSystem.isElectron()
    ? window.ipcRenderer.invoke('app:island-planning-generate', { specification, resources, seeds })
    : generateIslandCandidates(specification, resources, seeds);
}

async function saveResource<K extends IslandPlanningResourceKind>(
  kind: K,
  document: ResourceDocuments[K],
) {
  const parsed = normalizeResourceDocument(document, kind);
  await fileSystem.saveJson(
    resourceRegistry[kind].folder,
    resourceFileKey(kind, parsed.id),
    parsed,
  );
  return parsed;
}

function useIslandFormContext(
  resourceIdLocked: boolean,
  specification?: IslandSpecification,
): IslandFormContext {
  const objects = useEditorStore((state) => state.objects);
  const tilesets = useEditorStore((state) => state.tilesets);
  const entities = useEditorStore((state) => state.entityTypes);
  const buildings = useEditorStore((state) => state.buildings);
  const rockTypes = useTerrainStore((state) => state.palette?.rockTypes);
  const definitions = useEditorStore((state) => state.islandElements);
  const specifications = useEditorStore((state) => state.islandSpecifications);
  useEffect(() => {
    void useTerrainStore.getState().load();
  }, []);
  const requests =
    specification?.intent.requests ?? specifications.flatMap(({ intent }) => intent.requests);
  return {
    resourceIdLocked,
    tags: [...new Set(definitions.flatMap(({ tags }) => tags))],
    definitionKind: (id) => definitions.find((entry) => entry.id === id)?.placement.kind,
    options: (source, owner) => {
      if (source === 'rock-type')
        return (rockTypes ?? []).map(({ id, name }) => ({ value: id, label: name }));
      if (source === 'definition')
        return definitions
          .filter(({ placement }) => placement.kind !== 'trail' || !placement.roadStyle)
          .map(({ id, name }) => ({ value: id, label: name }));
      if (source === 'asset')
        return owner.kind === 'object'
          ? objects.map(({ id, name }) => ({ value: id, label: name }))
          : entities.map(({ id, displayName }) => ({ value: id, label: displayName }));
      if (source === 'building')
        return buildings
          .filter(isIslandBuilding)
          .map(({ id, name }) => ({ value: id, label: name }));
      if (source === 'scenery-object')
        return objects
          .filter((object) => isIslandSceneryObject(object, tilesets.get(object.tilesetId)))
          .map(({ id, name }) => ({ value: id, label: name }));
      return [
        ...new Set(
          requests
            .filter(
              (request) =>
                request.id &&
                request.id !== owner.id &&
                (source !== 'endpoint' || providesPlannedLandAccess(request)),
            )
            .map(({ id }) => id),
        ),
      ].map((id) => ({ value: id, label: id }));
    },
  };
}

function NewArchetypeEditor({
  namespace,
  onCreate,
}: {
  namespace: string;
  onCreate: (specification: IslandSpecification) => void;
}) {
  const [draft, setDraft] = useState<Record<string, unknown>>({
    id: `${namespace}:new-island`,
    name: 'New island archetype',
    intent: { width: 48, height: 36, requests: [] },
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const add = useEditorStore((state) => state.addIslandConcept);
  const context = useIslandFormContext(false, draft as IslandSpecification);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      onCreate(await add('island-specification', draft as IslandSpecification));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <VStack
      as="form"
      align="stretch"
      noValidate
      spacing={4}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Box as="fieldset" disabled={busy} minW={0}>
        <IslandSchemaForm
          kind="island-specification"
          value={draft}
          onChange={setDraft}
          context={context}
        />
      </Box>
      <Button type="submit" size="sm" colorScheme="teal" alignSelf="start" isLoading={busy}>
        Create archetype
      </Button>
      {error && (
        <Text role="alert" whiteSpace="pre-wrap" color="red.300">
          {error}
        </Text>
      )}
    </VStack>
  );
}

export function IslandConceptEditor({ kind, id }: { kind: IslandConceptKind; id: string }) {
  const isArchetype = kind === 'island-specification';
  const caption = isArchetype ? 'archetype' : 'element definition';
  const resource = useEditorStore((state) =>
    (isArchetype ? state.islandSpecifications : state.islandElements).find(
      (entry) => entry.id === id,
    ),
  );
  const unit = `${kind}:${id}`;
  const draft = useEditorStore((state) => state.islandConceptDrafts[unit]);
  const edit = useEditorStore((state) => state.updateIslandConceptDraft);
  const save = useEditorStore((state) => state.saveIslandConcept);
  const discard = useEditorStore((state) => state.discardIslandConcept);
  const saveUnit = useSaveStore((state) => state.saveUnits[unit]);
  const busy = saveUnit?.status === 'saving';
  const value = draft ?? resource;
  const context = useIslandFormContext(
    true,
    isArchetype ? (value as IslandSpecification | undefined) : undefined,
  );
  if (!value)
    return (
      <EmptyScreen
        icon={isArchetype ? <FiSun /> : <FiHexagon />}
        title={`Island ${caption} unavailable`}
        description={id}
      />
    );

  const saveDraft = () => {
    if (!busy && draft)
      void save(kind, id).catch(() => {
        /* The save unit exposes the error. */
      });
  };
  const actions = (
    <>
      <HStack>
        <Button
          type="button"
          size="sm"
          colorScheme="teal"
          isLoading={busy}
          isDisabled={!draft}
          onClick={saveDraft}
        >
          Save {caption}
        </Button>
        <Button
          type="button"
          size="sm"
          isDisabled={!draft || busy}
          onClick={() => discard(kind, id)}
        >
          Revert edits
        </Button>
      </HStack>
    </>
  );
  const saveError = saveUnit?.error && (
    <Text role="alert" whiteSpace="pre-wrap" color="red.300">
      {saveUnit.error}
    </Text>
  );
  const attributes = (
    <VStack
      as="form"
      noValidate
      align="stretch"
      spacing={4}
      onSubmit={(event) => {
        event.preventDefault();
        saveDraft();
      }}
    >
      <Box as="fieldset" minW={0} disabled={busy}>
        <IslandSchemaForm
          kind={kind}
          graphInspector={isArchetype ? 'attributes' : undefined}
          value={value}
          onChange={(next) => edit(kind, id, next)}
          context={context}
        />
      </Box>
    </VStack>
  );
  if (!isArchetype)
    return (
      <VStack h="full" overflowY="auto" p={4} align="stretch">
        {attributes}
        {actions}
        {saveError}
      </VStack>
    );

  return (
    <IslandArchetypeWorkspace
      specification={value as IslandSpecification}
      attributes={attributes}
      trailSettings={
        <IslandSchemaForm
          kind="island-specification"
          graphInspector="trails"
          value={value}
          onChange={(next) => edit(kind, id, next)}
          context={context}
        />
      }
      context={context}
      actions={actions}
      saveError={saveError}
      updateIntent={(change) => {
        const latest = (useEditorStore.getState().islandConceptDrafts[unit] ??
          resource) as IslandSpecification;
        const next = change(latest.intent);
        edit(kind, id, {
          ...latest,
          intent: {
            ...next,
            requests: next.requests.map((request) =>
              request.placement.kind === 'trail' && request.placement.roadNetwork
                ? { ...request, placement: syncRoadNetwork(request.placement) }
                : request,
            ),
          },
        });
      }}
    />
  );
}

function IslandArchetypeWorkspace({
  specification,
  attributes,
  trailSettings,
  context,
  actions,
  saveError,
  updateIntent,
}: {
  specification: IslandSpecification;
  attributes: ReactNode;
  trailSettings: ReactNode;
  context: IslandFormContext;
  actions: ReactNode;
  saveError: ReactNode;
  updateIntent: (change: (intent: IslandIntent) => IslandIntent) => void;
}) {
  const graph = specification.intent.generationGraph ?? defaultGenerationGraph;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [featureId, setFeatureId] = useState<string | null>(null);
  const [showGeneration, setShowGeneration] = useState(false);
  const [editingTrail, setEditingTrail] = useState(false);
  const [editingRoad, setEditingRoad] = useState(false);
  const [selectedRoad, setSelectedRoad] = useState<string | null>(null);
  const roadInspector = useRef<HTMLDivElement>(null);
  const definitions = useEditorStore((state) => state.islandElements);
  const feature = specification.intent.requests.find(({ id }) => id === featureId);
  const landform = specification.intent.landforms?.find(({ id }) => landformNodeId(id) === featureId);
  const roadPlacement =
    editingRoad && feature?.placement.kind === 'trail' ? feature.placement : undefined;
  const roadNetwork =
    roadPlacement && (roadPlacement.roadNetwork ?? createRoadNetwork(roadPlacement));
  function openRoadNetwork(id: string) {
    setFeatureId(id);
    setSelectedRoad(null);
    setEditingRoad(true);
  }
  const definition = definitions.find(({ id }) => id === feature?.definition);
  const selected = graph.nodes.find(({ id }) => id === selectedId);
  const trail = graph.nodes.find(({ kind }) => kind === 'trail');
  const noise = graph.nodes.filter((node) => node.kind === 'noise');
  const siteRequests = specification.intent.requests
    .filter(
      ({ placement }) => placement.kind === 'population' && placement.distribution.kind === 'site',
    )
    .map(({ id, definition }) => ({ id, label: `${definition} · ${id}` }));
  const openTrail = () => {
    setSelectedId(trail!.id);
    setEditingTrail(true);
  };
  const changeGraph = (next: IslandGenerationGraph) =>
    updateIntent((intent) => ({ ...intent, generationGraph: next }));
  const addNoise = () => {
    const id = crypto.randomUUID();
    changeGraph({
      nodes: [
        ...graph.nodes,
        {
          id,
          kind: 'noise',
          position: { x: 0, y: 205 + noise.length * 150 },
          scale: 6,
          offset: noise.length,
        },
      ],
      edges: [
        ...graph.edges,
        {
          from: graph.nodes.find(({ kind }) => kind === 'inputs')!.id,
          to: id,
          input: 'attributes',
        },
      ],
    });
    setSelectedId(id);
  };
  const noiseBinding = (input: 'field' | 'density') => {
    const id = selected!.id;
    return (
      <Select
        size="sm"
        aria-label={input === 'field' ? 'Coast field' : 'Density field'}
        value={graph.edges.find((edge) => edge.to === id && edge.input === input)?.from ?? ''}
        onChange={(event) => {
          const from = event.target.value;
          const edges = graph.edges.filter((edge) => edge.to !== id || edge.input !== input);
          if (from) edges.push({ from, to: id, input });
          changeGraph({ ...graph, edges });
        }}
      >
        {input === 'density' && <option value="">No density field</option>}
        {noise.map((node, index) => (
          <option key={node.id} value={node.id}>
            Noise field {index + 1} · {node.scale} tiles
          </option>
        ))}
        {graph.nodes.flatMap((node) =>
          node.kind === 'texture'
            ? [
                <option key={node.id} value={node.id}>
                  {node.mask.name}
                </option>,
              ]
            : [],
        )}
      </Select>
    );
  };
  const showAttributes = !selected || selected.kind === 'inputs';
  function removeFeature() {
    if (landform) {
      updateIntent((intent) => ({
        ...intent,
        landforms: intent.landforms?.filter(({ id }) => id !== landform.id),
      }));
      setFeatureId(null);
      return;
    }
    if (!feature) return;
    updateIntent((intent) => {
      const positions = { ...intent.featurePositions };
      delete positions[feature.id];
      const requests = intent.requests
        .filter((request) => request.id !== feature.id)
        .map((request) => {
          const { placement, constraints } = request;
          return {
            ...request,
            placement:
              placement.kind === 'trail'
                ? removeTrailDestination(
                    { ...placement, from: placement.from === feature.id ? '' : placement.from },
                    feature.id,
                  )
                : placement,
            constraints: constraints?.filter(
              (rule) =>
                !('target' in rule) ||
                !('request' in rule.target) ||
                rule.target.request !== feature.id,
            ),
          };
        });
      const next = {
        ...intent,
        requests,
        featurePositions: positions,
      };
      if (intent.generationGraph) {
        const site = intent.generationGraph.nodes.find(
          (node) => node.kind === 'site' && node.request === feature.id,
        );
        if (site) next.generationGraph = removeIslandGenerationNode(intent.generationGraph, site);
      }
      if (
        feature.placement.kind === 'trail' &&
        !next.requests.some((request) => request.placement.kind === 'trail')
      ) {
        delete next.pathStyles;
        delete next.trailGraph;
      }
      return next;
    });
    setFeatureId(null);
  }
  const canRemove = selected && canRemoveIslandGenerationNode(graph, selected);
  function removeSelected() {
    if (!selected || !canRemove) return;
    changeGraph(removeIslandGenerationNode(graph, selected));
    setSelectedId(null);
  }
  return (
    <>
      <EditorHeaderActions>{actions}</EditorHeaderActions>
      <ResizableEditorLayout
        viewportBackground={false}
        rightPanelDefaultSize={32}
        rightPanelMinSize={22}
        content={
          <Flex h="full" minH={0} direction="column">
            <HStack
              role="toolbar"
              aria-label="Island graph tools"
              flexWrap="wrap"
              flexShrink={0}
              spacing={2}
              px={3}
              py={1}
              minH="32px"
              bg="editorSectionBg"
              borderBottomWidth="1px"
              borderColor="editorShellBorder"
            >
              {roadNetwork ? (
                <Button size="xs" variant="ghost" onClick={() => setEditingRoad(false)}>
                  Back to island composition
                </Button>
              ) : editingTrail ? (
                <Button size="xs" variant="ghost" onClick={() => setEditingTrail(false)}>
                  Back to archetype graph
                </Button>
              ) : (
                <>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setShowGeneration(false);
                      setFeatureId(null);
                    }}
                  >
                    Attributes
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setShowGeneration(!showGeneration)}
                  >
                    {showGeneration ? 'Back to island composition' : 'Generation settings'}
                  </Button>
                  {showGeneration && (
                    <Button
                      size="xs"
                      variant="ghost"
                      isDisabled={graph.nodes.length >= 32}
                      onClick={addNoise}
                    >
                      Add noise field
                    </Button>
                  )}
                </>
              )}
            </HStack>
            {roadNetwork && roadPlacement ? (
              <Box flex={1} minH={0}>
                <IslandRoadNetworkCanvas
                  network={roadNetwork}
                  placement={roadPlacement}
                  requests={specification.intent.requests}
                  definitions={definitions}
                  inspector={roadInspector}
                  onSelectRoad={setSelectedRoad}
                  onChange={(placement) =>
                    updateIntent((intent) => ({
                      ...intent,
                      requests: intent.requests.map((request) =>
                        request.id === featureId && request.placement.kind === 'trail'
                          ? { ...request, placement }
                          : request,
                      ),
                    }))
                  }
                />
              </Box>
            ) : editingTrail ? (
              <Box p={4} flex={1} overflowY="auto">
                <IslandTrailGraphEditor
                  graph={specification.intent.trailGraph}
                  onChange={(trailGraph) =>
                    updateIntent((intent) => {
                      const next = { ...intent };
                      if (trailGraph) next.trailGraph = trailGraph;
                      else delete next.trailGraph;
                      return next;
                    })
                  }
                />
              </Box>
            ) : showGeneration ? (
              <Box flex={1} minH={0}>
                <IslandGenerationCanvas
                  graph={graph}
                  siteRequests={siteRequests}
                  selected={selectedId}
                  onSelect={setSelectedId}
                  onChange={changeGraph}
                  onOpenTrail={openTrail}
                />
              </Box>
            ) : (
              <Box flex={1} minH={0}>
                <IslandCompositionCanvas
                  intent={specification.intent}
                  definitions={definitions}
                  selected={featureId}
                  onSelect={setFeatureId}
                  onRemoveFeature={removeFeature}
                  onOpenRoadNetwork={openRoadNetwork}
                  updateIntent={updateIntent}
                />
              </Box>
            )}
          </Flex>
        }
        rightPanel={
          <InspectorShell
            title={
              roadNetwork
                ? 'Road network'
                : editingTrail
                  ? 'Trail mask'
                  : showGeneration && selected
                    ? islandGenerationNodes[selected.kind].title
                    : feature && !showGeneration
                      ? islandFeatureTitle(feature, definition)
                      : (!showGeneration && landform?.name) || 'Archetype attributes'
            }
          >
            {saveError}
            {roadNetwork && <Box ref={roadInspector} />}
            <ArchetypeDraftPreview
              value={specification}
              landform={!showGeneration ? landform?.id : undefined}
              road={
                roadNetwork && featureId && selectedRoad
                  ? { request: featureId, key: selectedRoad }
                  : undefined
              }
            />
            {roadNetwork ? (
              <Text fontSize="sm" color="editorMutedText">
                Wire anchors to lay out roads. Select a connection to highlight it in the preview.
              </Text>
            ) : !showGeneration && landform ? (
              <IslandLandformForm
                key={landform.id}
                value={landform}
                context={context}
                onChange={(next) =>
                  updateIntent((intent) => ({
                    ...intent,
                    landforms: intent.landforms?.map((entry) => entry.id === landform.id ? next : entry),
                  }))
                }
              />
            ) : !showGeneration && feature ? (
              <>
                <IslandRequestForm
                  key={feature.id}
                  value={feature}
                  context={context}
                  onChange={(next) =>
                    updateIntent((intent) => ({
                      ...intent,
                      requests: intent.requests.map((request) =>
                        request.id === feature.id ? next : request,
                      ),
                    }))
                  }
                />
                {feature.placement.kind === 'trail' && !editingTrail && (
                  <>
                    {trailSettings}
                    <Button size="sm" onClick={() => openRoadNetwork(feature.id)}>
                      Edit road network
                    </Button>
                    <Button size="sm" onClick={() => setEditingTrail(true)}>
                      Edit trail mask
                    </Button>
                  </>
                )}
                {!editingTrail && (
                  <Button size="sm" variant="outline" alignSelf="start" onClick={removeFeature}>
                    {feature.placement.kind === 'trail' ? 'Remove trail' : 'Remove feature'}
                  </Button>
                )}
              </>
            ) : !showGeneration || showAttributes ? (
              attributes
            ) : (
              <>
                {selected.kind === 'noise' && (
                  <>
                    <Box as="label">
                      <Text fontSize="sm">Noise scale (tiles)</Text>
                      <Input
                        size="sm"
                        type="number"
                        min={1}
                        max={96}
                        value={Number.isFinite(selected.scale) ? selected.scale : ''}
                        onChange={(event) =>
                          changeGraph({
                            ...graph,
                            nodes: graph.nodes.map((node) =>
                              node.id === selected.id
                                ? { ...selected, scale: event.target.valueAsNumber }
                                : node,
                            ),
                          })
                        }
                      />
                    </Box>
                    <Box as="label">
                      <Text fontSize="sm">Seed offset</Text>
                      <Input
                        size="sm"
                        type="number"
                        min={0}
                        value={Number.isFinite(selected.offset) ? selected.offset : ''}
                        onChange={(event) =>
                          changeGraph({
                            ...graph,
                            nodes: graph.nodes.map((node) =>
                              node.id === selected.id
                                ? { ...selected, offset: event.target.valueAsNumber }
                                : node,
                            ),
                          })
                        }
                      />
                    </Box>
                  </>
                )}
                {selected.kind === 'geography' && noiseBinding('field')}
                {selected.kind === 'scatter' && noiseBinding('density')}
                {selected.kind === 'site' && (
                  <>
                    <FormControl>
                      <FieldLabel>Site request</FieldLabel>
                      <Select
                        size="sm"
                        aria-label="Site request"
                        value={selected.request}
                        onChange={(event) =>
                          changeGraph({
                            ...graph,
                            nodes: graph.nodes.map((node) =>
                              node.id === selected.id
                                ? { ...selected, request: event.target.value }
                                : node,
                            ),
                          })
                        }
                      >
                        <option value={selected.request}>{selected.request}</option>
                        {siteRequests
                          .filter(
                            ({ id }) =>
                              !graph.nodes.some(
                                (node) => node.kind === 'site' && node.request === id,
                              ),
                          )
                          .map(({ id, label }) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                      </Select>
                    </FormControl>
                    {noiseBinding('density')}
                  </>
                )}
                {selected.kind === 'texture' && <Text fontSize="sm">{selected.mask.name}</Text>}
                {canRemove && (
                  <Button size="sm" variant="outline" alignSelf="start" onClick={removeSelected}>
                    Remove node
                  </Button>
                )}
                {selected.kind === 'output' && trail && (
                  <Checkbox
                    isChecked={graph.edges.some(
                      ({ to, input }) => to === selected.id && input === 'surface',
                    )}
                    onChange={(event) => {
                      const edges = graph.edges.filter(
                        ({ to, input }) => to !== selected.id || input !== 'surface',
                      );
                      if (event.target.checked)
                        edges.push({
                          from: trail.id,
                          to: selected.id,
                          input: 'surface',
                        });
                      changeGraph({ ...graph, edges });
                    }}
                  >
                    Include Trail Surface layer
                  </Checkbox>
                )}
                {selected.kind === 'trail' && !editingTrail && (
                  <Button size="sm" onClick={openTrail}>
                    Edit subgraph
                  </Button>
                )}
              </>
            )}
          </InspectorShell>
        }
      />
    </>
  );
}

function ArchetypeDraftPreview({
  value,
  road,
  landform,
}: {
  value: Record<string, unknown>;
  road?: { request: string; key: string };
  landform?: string;
}) {
  const seedId = useId();
  const [seed, setSeed] = useState('42');
  const [stage, setStage] = useState<'map' | 'routes' | 'mask'>('map');
  const [preview, setPreview] = useState<{
    candidate: IslandCandidate;
    inputs: string;
    requestedSeed: number;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [quickTest, setQuickTest] = useState('');
  const { trailGraph, generationGraph, ...intent } = value.intent as IslandIntent;
  const definitions = useEditorStore((state) => state.islandElements);
  const styleIds = new Set(
    intent.requests.flatMap(({ placement }) =>
      placement.kind === 'trail'
        ? placement.roadNetwork?.connections.map(({ style }) => style) ?? []
        : [],
    ),
  );
  const inputs = JSON.stringify({
    ...intent,
    landforms: intent.landforms?.map(({ position: _position, ...landform }) => landform),
    roadStyles: definitions.filter(({ id }) => styleIds.has(id)),
    requests: intent.requests.map((request) => {
      const { placement } = request;
      return placement.kind === 'trail' && placement.roadNetwork
        ? {
            ...request,
            placement: {
              ...placement,
              roadNetwork: {
                ...placement.roadNetwork,
                anchors: placement.roadNetwork.anchors.map((anchor) => ({
                  ...anchor,
                  position: undefined,
                })),
                connections: placement.roadNetwork.connections.map((segment) => ({
                  ...segment,
                  position: undefined,
                })),
              },
            },
          }
        : request;
    }),
    featurePositions: undefined,
    trailGraph: trailGraph && {
      ...trailGraph,
      nodes: trailGraph.nodes.map((node) => ({ ...node, position: undefined })),
    },
    generationGraph: generationGraph && {
      ...generationGraph,
      nodes: generationGraph.nodes.map((node) => ({ ...node, position: undefined })),
    },
  });

  async function generate() {
    setBusy(true);
    setError('');
    try {
      const specification = resolveIslandBiome(
        islandSpecificationSchema.parse(value),
        useEditorStore.getState().biomes,
      );
      const [candidate] = await generateRuns(specification, [resolveSeed(seed)]);
      setPreview({ candidate, inputs, requestedSeed: Number(seed) });
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Bakes the preview into the project's Test Island map (test_island), using a base tileset that covers its surfaces.
   */
  async function bakeQuickTest() {
    if (!preview) return;
    setBusy(true);
    setError('');
    setQuickTest('');
    try {
      const state = useEditorStore.getState();
      if (!state.project) throw new Error('Open a project to bake a quick test.');
      const id = qualifyResourceId('test_island', state.project.idPrefix);
      const record = { id, name: 'Test Island', candidate: { ...preview.candidate, curated: true } };
      const { baseTileset, palette } = selectQuickTestIslandTileset(
        record,
        state.tilesets.values(),
        state.maps.find((map) => map.id === id)?.baseTilesetId,
      );
      const map = bakeIslandMap(record, {
        id,
        name: 'Test Island',
        baseTileset,
        palette,
        tileSize: state.project.tileSize,
        tilesets: state.tilesets,
        objects: state.objects,
        entityTypes: state.entityTypes,
        buildings: state.buildings,
        buildingExtents: await loadBakedExtents(state.buildings, state.project.idPrefix),
        terrainDefinition: state.layerDefinitions.find(({ type }) => type === 'terrain'),
      });
      await state.overwriteMap(map);
      setQuickTest(`Baked seed ${preview.candidate.provenance.seed} to Test Island (${id}).`);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  const candidate = preview?.candidate;
  const graph = candidate?.provenance.specification.intent.trailGraph;
  const previewStage = road || landform ? 'map' : stage;
  const stale =
    preview &&
    (preview.inputs !== inputs || seed.trim() === '' || preview.requestedSeed !== Number(seed));
  const selectedLine =
    !stale &&
    road &&
    candidate?.instances
      .find(({ request }) => request === road.request)
      ?.roadSegments?.find((segment) => roadConnectionKey(segment) === road.key);
  const roadDiagnostic =
    !stale &&
    road &&
    candidate?.diagnostics.find(
      ({ request, id }) => request === road.request && id === `road/${road.key}`,
    );
  const landformDiagnostic =
    landform &&
    !stale &&
    candidate?.diagnostics.find(
      ({ id }) =>
        id === `landform/${landform}/height` ||
        id === `landform/${landform}/rock` ||
        id === `landform/${landform}/pieces`,
    );
  return (
    <VStack align="stretch" spacing={2}>
      <HStack flexWrap="wrap" align="end">
        <FormControl w="110px">
          <FieldLabel htmlFor={seedId}>Preview seed</FieldLabel>
          <Input
            id={seedId}
            type="number"
            min={-1}
            size="sm"
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
          />
        </FormControl>
        <Button size="sm" type="button" isLoading={busy} onClick={() => void generate()}>
          {candidate ? 'Regenerate preview' : 'Generate preview'}
        </Button>
        {candidate && !stale && (
          <Button
            size="sm"
            type="button"
            colorScheme="teal"
            isDisabled={busy || candidate.status !== 'valid'}
            onClick={() => void bakeQuickTest()}
          >
            Quick test
          </Button>
        )}
      </HStack>
      {quickTest && (
        <Text fontSize="sm" role="status">
          {quickTest}
        </Text>
      )}
      {error && (
        <Text role="alert" whiteSpace="pre-wrap" color="red.300">
          {error}
        </Text>
      )}
      {candidate && (
        <>
          <Text fontSize="sm">Seed {candidate.provenance.seed}</Text>
          <Text fontSize="sm" role="status">
            {stale
              ? 'Preview is out of date. Regenerate to see your changes.'
              : `Planner ${candidate.status} · penalty ${candidate.penalty.toFixed(2)}`}
          </Text>
          {graph && !road && !landform && (
            <Select
              size="sm"
              aria-label="Graph preview output"
              value={stage}
              onChange={(event) => setStage(event.target.value as typeof stage)}
            >
              <option value="map">Island terrain</option>
              <option value="routes">Walking network</option>
              <option value="mask">Mask</option>
            </Select>
          )}
          {graph && previewStage === 'mask' ? (
            <TrailMaskPreview candidate={candidate} graph={graph} />
          ) : (
            <IslandCandidatePreview
              key={landform ? `landform-${landform}` : 'map'}
              candidate={candidate}
              initialView={landform && candidate.provenance.specification.intent.landforms?.find(({ id }) => id === landform)?.kind === 'ridge' ? 'elevation' : 'surface'}
              routes={Boolean(graph && previewStage === 'routes')}
              highlightedRoad={selectedLine ? selectedLine.centerline : undefined}
            />
          )}
          {landformDiagnostic && (
            <Text fontSize="sm" color={landformDiagnostic.outcome === 'relaxed' ? 'yellow.300' : 'editorText'}>
              {landformDiagnostic.message}
            </Text>
          )}
          {roadDiagnostic ? (
            <Text
              fontSize="sm"
              color={roadDiagnostic.outcome === 'violated' ? 'red.300' : 'purple.200'}
            >
              {roadDiagnostic.message}
            </Text>
          ) : (
            selectedLine && (
              <Text fontSize="sm" color="purple.200">
                Selected road · {selectedLine.centerline.length - 1} tiles
              </Text>
            )
          )}
          <CandidateDiagnostics candidate={candidate} />
        </>
      )}
    </VStack>
  );
}

function CandidateDiagnostics({
  candidate,
  expanded = false,
}: {
  candidate: IslandCandidate;
  expanded?: boolean;
}) {
  return (
    <Box as="details" open={expanded || undefined}>
      <Box as="summary" fontWeight="semibold">
        Planner diagnostics
      </Box>
      <VStack
        align="stretch"
        spacing={1}
        mt={2}
        maxH={expanded ? undefined : '180px'}
        overflowY="auto"
      >
        {candidate.diagnostics.map((entry, index) => (
          <Text
            key={index}
            fontSize="sm"
            color={
              entry.outcome === 'violated'
                ? 'red.300'
                : entry.outcome === 'satisfied'
                  ? 'editorMutedText'
                  : 'orange.200'
            }
          >
            {entry.request}/{entry.id} · {entry.outcome} · {entry.message}
            {entry.actual !== undefined && ` · actual ${Number(entry.actual.toFixed(4))}`}
            {entry.allowed && ` · permitted ${entry.allowed.min}–${entry.allowed.max}`}
            {entry.desired && ` · desired ${entry.desired.min}–${entry.desired.max}`}
          </Text>
        ))}
      </VStack>
    </Box>
  );
}

function CandidateEditor({
  runs,
  saved,
  namespace,
  onSave,
}: {
  runs: IslandCandidate[];
  saved: IslandCandidateResource[];
  namespace: string;
  onSave: (resource: IslandCandidateResource) => void;
}) {
  const [selection, setSelection] = useState('run:0');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [baking, setBaking] = useState<IslandCandidateResource>();
  const record = saved.find(({ id }) => selection === `saved:${id}`);
  const candidate =
    record?.candidate ??
    (selection.startsWith('run:') ? runs[Number(selection.slice(4))] : undefined);
  async function persist(curated: boolean) {
    if (!candidate) return;
    setBusy(true);
    setError('');
    try {
      const { seed, specification } = candidate.provenance;
      const id =
        record?.id ??
        `${namespace}:${specification.id.split(':')[1]}-seed-${seed}-${crypto.randomUUID().slice(0, 8)}`;
      if (saved.some((entry) => entry.id === id && entry !== record))
        throw new Error(`Candidate ${id} already exists.`);
      const checked = validateIslandCandidate(candidate, await assetCatalogs());
      if (curated && checked.status !== 'valid')
        throw new Error('The candidate must pass planner validation before curation.');
      const value = islandCandidateResourceSchema.parse({
        id,
        name: record?.name ?? `${specification.name} · Seed ${seed}`,
        candidate: { ...checked, curated },
      });
      const result = await saveResource('island-candidate', value);
      onSave(result);
      setSelection(`saved:${result.id}`);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <VStack align="stretch" spacing={4}>
      <FormControl>
        <FieldLabel>Candidate</FieldLabel>
        <Select
          value={candidate ? selection : ''}
          isDisabled={busy}
          onChange={(event) => {
            setSelection(event.target.value);
            setError('');
          }}
        >
          <option value="">Choose a candidate</option>
          {runs.map((run, index) => (
            <option key={index} value={`run:${index}`}>
              Seed {run.provenance.seed} · {run.status} · penalty {run.penalty.toFixed(2)}
            </option>
          ))}
          {saved.map(({ id, name, candidate }) => (
            <option key={id} value={`saved:${id}`}>
              {name} · {candidate.curated ? 'curated' : candidate.status}
            </option>
          ))}
        </Select>
      </FormControl>
      {candidate && (
        <>
          <HStack flexWrap="wrap">
            <Text fontSize="sm">
              Seed {candidate.provenance.seed} · Planner {candidate.status} · penalty{' '}
              {candidate.penalty.toFixed(2)}
            </Text>
            {!record && (
              <Button size="sm" isLoading={busy} onClick={() => void persist(false)}>
                Save candidate
              </Button>
            )}
            {record && (
              <Button
                size="sm"
                isLoading={busy}
                isDisabled={candidate.status !== 'valid'}
                onClick={() => void persist(!candidate.curated)}
              >
                {candidate.curated ? 'Remove curation' : 'Curate candidate'}
              </Button>
            )}
            {record?.candidate.curated && candidate.status === 'valid' && (
              <Button size="sm" colorScheme="teal" isDisabled={busy} onClick={() => setBaking(record)}>
                Bake to Map
              </Button>
            )}
          </HStack>
          <IslandCandidatePreview candidate={candidate} />
          <CandidateDiagnostics candidate={candidate} expanded />
          <Box as="details">
            <Box as="summary" fontWeight="semibold">
              Resolved layout and provenance
            </Box>
            <Textarea
              mt={2}
              aria-label="Resolved layout and provenance JSON"
              isReadOnly
              fontFamily="mono"
              minH="240px"
              value={pretty({
                provenance: candidate.provenance,
                attempt: candidate.attempt,
                instances: candidate.instances,
                requirements: candidate.requirements,
              })}
            />
          </Box>
        </>
      )}
      {error && (
        <Text role="alert" whiteSpace="pre-wrap" color="red.300">
          {error}
        </Text>
      )}
      {baking && <IslandBakeMapDialog candidate={baking} onClose={() => setBaking(undefined)} />}
    </VStack>
  );
}

function upsert<T extends { id: string }>(entries: T[], value: T): T[] {
  return [...entries.filter(({ id }) => id !== value.id), value];
}

export function IslandPlanningEditor() {
  const projectPath = useEditorStore((state) => state.projectPath);
  const namespace = useEditorStore((state) => state.project?.idPrefix ?? DEFAULT_ID_PREFIX);
  return <IslandPlanningWorkspace key={projectPath ?? namespace} namespace={namespace} />;
}

function IslandPlanningWorkspace({ namespace }: { namespace: string }) {
  const specifications = useEditorStore((state) => state.islandSpecifications);
  const definitions = useEditorStore((state) => state.islandElements);
  const addIslandConcept = useEditorStore((state) => state.addIslandConcept);
  const openDocument = useWorkspaceStore((state) => state.openDocument);
  const [saved, setSaved] = useState<IslandCandidateResource[]>([]);
  const [runs, setRuns] = useState<IslandCandidate[]>([]);
  const [selected, setSelected] = useState('');
  const [seed, setSeed] = useState('42');
  const [count, setCount] = useState('3');
  const [tab, setTab] = useState(0);
  const [creatingArchetype, setCreatingArchetype] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const example = wildernessExample(namespace);
  const specification = specifications.find(({ id }) => id === selected) ?? specifications[0];

  useEffect(() => {
    let active = true;
    void fileSystem
      .loadIslandPlanningResources('island-candidate')
      .then((nextCandidates) => {
        if (!active) return;
        setSaved(nextCandidates);
      })
      .catch((failure) => {
        if (active) setLoadError(message(failure));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function installExample() {
    setBusy(true);
    setError('');
    try {
      const projectPath = useEditorStore.getState().projectPath;
      for (const definition of example.definitions) {
        if (useEditorStore.getState().projectPath !== projectPath) return;
        if (definitions.some(({ id }) => id === definition.id)) continue;
        await addIslandConcept('island-element', definition);
      }
      if (useEditorStore.getState().projectPath !== projectPath) return;
      const entry =
        specifications.find(({ id }) => id === example.specification.id) ??
        (await addIslandConcept('island-specification', example.specification));
      if (useEditorStore.getState().projectPath === projectPath) openArchetype(entry);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  function openArchetype({ id, name }: IslandSpecification) {
    openDocument(createEditorResourceDocument({ type: 'island-specification', id, name }), {
      pin: true,
    });
  }

  async function generate() {
    if (!specification) return;
    setBusy(true);
    setError('');
    try {
      const size = Number(count);
      if (!Number.isInteger(size) || size < 1 || size > 8)
        throw new Error('Batch size must be 1–8.');
      const firstSeed = resolveSeed(seed, size);
      const seeds = Array.from({ length: size }, (_, index) => firstSeed + index);
      const candidates = await generateRuns(specification, seeds);
      setRuns(candidates);
      setTab(2);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Flex h="full" direction="column" overflowY="auto" p={4}>
      {loading ? (
        <Spinner aria-label="Loading island planning resources" />
      ) : loadError ? (
        <Text role="alert" whiteSpace="pre-wrap" color="red.300">
          {loadError}
        </Text>
      ) : (
        <Tabs index={tab} onChange={setTab} colorScheme="teal">
          <TabList>
            <Tab>Archetypes</Tab>
            <Tab>Element definitions</Tab>
            <Tab>Candidates</Tab>
          </TabList>
          {error && (
            <Text role="alert" whiteSpace="pre-wrap" color="red.300" px={4} pt={3}>
              {error}
            </Text>
          )}
          <TabPanels>
            <TabPanel>
              <VStack align="stretch" spacing={4}>
                {!specifications.some(({ id }) => id === example.specification.id) && (
                  <Button
                    alignSelf="start"
                    size="sm"
                    isDisabled={busy}
                    onClick={() => void installExample()}
                  >
                    Create wilderness example
                  </Button>
                )}
                {creatingArchetype ? (
                  <NewArchetypeEditor
                    namespace={namespace}
                    onCreate={(entry) => {
                      setCreatingArchetype(false);
                      openArchetype(entry);
                    }}
                  />
                ) : (
                  <Button size="sm" alignSelf="start" onClick={() => setCreatingArchetype(true)}>
                    New archetype
                  </Button>
                )}
                {specifications.map((entry) => (
                  <Button
                    key={entry.id}
                    variant="ghost"
                    alignSelf="start"
                    onClick={() => openArchetype(entry)}
                  >
                    {entry.name}
                  </Button>
                ))}
              </VStack>
            </TabPanel>
            <TabPanel>
              <VStack align="stretch" spacing={2}>
                {definitions.map(({ id, name }) => (
                  <Button
                    key={id}
                    variant="ghost"
                    justifyContent="space-between"
                    onClick={() =>
                      openDocument(
                        createEditorResourceDocument({ type: 'island-element', id, name }),
                        { pin: true },
                      )
                    }
                  >
                    {name}
                    <Text as="span" color="editorMutedText" fontSize="xs">
                      {id}
                    </Text>
                  </Button>
                ))}
              </VStack>
            </TabPanel>
            <TabPanel>
              <VStack align="stretch" spacing={4}>
                <HStack flexWrap="wrap" align="end">
                  <FormControl flex="2" minW="240px">
                    <FieldLabel>Archetype to generate</FieldLabel>
                    <Select
                      value={specification?.id ?? ''}
                      onChange={(event) => setSelected(event.target.value)}
                      isDisabled={busy}
                    >
                      <option value="">Choose an archetype</option>
                      {specifications.map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name} · {id}
                        </option>
                      ))}
                    </Select>
                  </FormControl>
                  <FormControl w="110px">
                    <FieldLabel htmlFor="planning-seed">First seed</FieldLabel>
                    <Input
                      id="planning-seed"
                      type="number"
                      min={-1}
                      value={seed}
                      onChange={(event) => setSeed(event.target.value)}
                    />
                  </FormControl>
                  <FormControl w="96px">
                    <FieldLabel htmlFor="planning-count">Batch size</FieldLabel>
                    <Input
                      id="planning-count"
                      type="number"
                      min={1}
                      max={8}
                      value={count}
                      onChange={(event) => setCount(event.target.value)}
                    />
                  </FormControl>
                  <Button
                    colorScheme="teal"
                    isLoading={busy}
                    isDisabled={!specification}
                    onClick={() => void generate()}
                  >
                    Generate
                  </Button>
                </HStack>
                <CandidateEditor
                  key={
                    runs[0]
                      ? `${runs[0].provenance.specification.id}:${runs.map((run) => run.provenance.seed).join(',')}`
                      : 'saved'
                  }
                  runs={runs}
                  saved={saved}
                  namespace={namespace}
                  onSave={(entry) => setSaved((entries) => upsert(entries, entry))}
                />
              </VStack>
            </TabPanel>
          </TabPanels>
        </Tabs>
      )}
    </Flex>
  );
}
