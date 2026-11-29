import { useEffect, useId, useState } from 'react';
import { prettifyError, ZodError } from 'zod';
import { FiHexagon, FiSun } from 'react-icons/fi';
import {
  Box,
  Button,
  Flex,
  FormControl,
  Grid,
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
import { DEFAULT_ID_PREFIX } from '../../../lib/resourceIds';
import { wildernessExample } from '../../../lib/islandPlanningExample';
import {
  islandCandidateResourceSchema,
  islandSpecificationSchema,
  type IslandCandidate,
  type IslandCandidateResource,
  type IslandSpecification,
} from '../../../lib/islandPlanningModel';
import { generateIslandCandidates, validateIslandCandidate } from '../../../lib/islandPlanner';
import { providesPlannedLandAccess } from '../../../lib/islandFeatureRegistry';
import { useEditorStore } from '../../../store/useEditorStore';
import { IslandCandidatePreview } from './IslandCandidatePreview';
import { FieldLabel } from '../../common/Typography';
import type { IslandConceptKind } from '../../../store/slices/islandConceptSlice';
import { IslandSchemaForm, type IslandFormContext } from './IslandSchemaForm';
import { createEditorResourceDocument } from '../../../lib/editorResourceTypes';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { useSaveStore } from '../../../lib/saveManager';
import { EmptyScreen } from '../common/EmptyScreen';

const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const message = (error: unknown) =>
  error instanceof ZodError
    ? prettifyError(error)
    : error instanceof Error
      ? error.message
      : String(error);
const assetCatalogs = () => {
  const { objects, entityTypes } = useEditorStore.getState();
  return {
    objectIds: new Set(objects.map(({ id }) => id)),
    entityIds: new Set(entityTypes.map(({ id }) => id)),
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
  const resources = { definitions: useEditorStore.getState().islandElements, ...assetCatalogs() };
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
  const entities = useEditorStore((state) => state.entityTypes);
  const definitions = useEditorStore((state) => state.islandElements);
  const specifications = useEditorStore((state) => state.islandSpecifications);
  const requests =
    specification?.intent.requests ?? specifications.flatMap(({ intent }) => intent.requests);
  return {
    resourceIdLocked,
    tags: [...new Set(definitions.flatMap(({ tags }) => tags))],
    definitionKind: (id) => definitions.find((entry) => entry.id === id)?.placement.kind,
    options: (source, owner) => {
      if (source === 'definition')
        return definitions.map(({ id, name }) => ({ value: id, label: name }));
      if (source === 'asset')
        return owner.kind === 'object'
          ? objects.map(({ id, name }) => ({ value: id, label: name }))
          : entities.map(({ id, displayName }) => ({ value: id, label: displayName }));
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

  return (
    <Grid
      h="full"
      overflowY="auto"
      p={4}
      gap={4}
      alignItems="start"
      templateColumns={
        isArchetype
          ? { base: 'minmax(0, 1fr)', xl: 'minmax(0, 1fr) minmax(0, 408px)' }
          : 'minmax(0, 1fr)'
      }
    >
      {isArchetype && (
        <Box
          as="aside"
          gridColumn={{ xl: 2 }}
          gridRow={{ xl: 1 }}
          position={{ xl: 'sticky' }}
          top={0}
        >
          <ArchetypeDraftPreview value={value} />
        </Box>
      )}
      <VStack
        as="form"
        noValidate
        align="stretch"
        spacing={4}
        gridColumn={{ xl: 1 }}
        gridRow={isArchetype ? { xl: 1 } : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && draft)
            void save(kind, id).catch(() => {
              /* The save unit exposes the error. */
            });
        }}
      >
        <Box as="fieldset" minW={0} disabled={busy}>
          <IslandSchemaForm
            kind={kind}
            value={value}
            onChange={(next) => edit(kind, id, next)}
            context={context}
          />
        </Box>
        <HStack>
          <Button type="submit" size="sm" colorScheme="teal" isLoading={busy} isDisabled={!draft}>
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
        {saveUnit?.error && (
          <Text role="alert" whiteSpace="pre-wrap" color="red.300">
            {saveUnit.error}
          </Text>
        )}
      </VStack>
    </Grid>
  );
}

function ArchetypeDraftPreview({ value }: { value: Record<string, unknown> }) {
  const seedId = useId();
  const [seed, setSeed] = useState('42');
  const [preview, setPreview] = useState<{
    candidate: IslandCandidate;
    inputs: string;
    requestedSeed: number;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputs = JSON.stringify(value.intent);

  async function generate() {
    setBusy(true);
    setError('');
    try {
      const specification = islandSpecificationSchema.parse(value);
      const [candidate] = await generateRuns(specification, [resolveSeed(seed)]);
      setPreview({ candidate, inputs, requestedSeed: Number(seed) });
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  const candidate = preview?.candidate;
  const stale =
    preview &&
    (preview.inputs !== inputs || seed.trim() === '' || preview.requestedSeed !== Number(seed));
  return (
    <VStack
      align="stretch"
      spacing={3}
      borderWidth="1px"
      borderColor="editorShellBorder"
      borderRadius="md"
      p={3}
    >
      <Text as="h2" fontWeight="semibold">
        Draft preview
      </Text>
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
      </HStack>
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
          <IslandCandidatePreview candidate={candidate} />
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
      const checked = validateIslandCandidate(candidate, assetCatalogs());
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
