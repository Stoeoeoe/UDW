import { useCallback, useDeferredValue, useLayoutEffect, useMemo, useState } from 'react';
import { Box, Button, Checkbox, Grid, HStack, Text, VStack } from '@chakra-ui/react';
import { FiExternalLink } from 'react-icons/fi';
import { appearanceProblems, appearanceSchema, initialKitAppearance, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { freeId, kitPartDocument, kitPartTabId, type KitPart } from '../../../lib/buildings/kitParts';
import { useDocumentDraftHistory } from '../../../store/useDocumentDraftHistory';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type { BuildingKit } from '../../../types/building';
import { DetailPanel } from '../../common/DetailPanel';
import { CompactInput, CompactSelect, DestructiveIconButton, Field, InspectorSection } from '../../common/Fields';
import { GhostIconButton } from '../../common/IconButtons';
import { ArchitecturePreview } from './ArchitecturePreview';
import { ModulePiecePlan } from './ModulePiecePlan';
import { AssetLibraryPicker, type LibraryAsset } from '../../common/AssetLibraryPicker';
import { renderKitPieceThumbnail } from './kitThumbnails';
import { KitModulesOverview } from './KitModulesOverview';

type Module = KitAppearance['modules'][number];
type Piece = Module['pieces'][number];
type Placement = Pick<Piece, 'x' | 'y'>;
type DraftHistory = { past: Module[]; present: Module; future: Module[] };
const sides = ['north', 'south', 'east', 'west'] as const;
const sizes = ['small', 'medium', 'large'] as const;
const roofs = ['flat', 'gable', 'hip', 'shed'] as const;

export function KitModulesEditor({ kit, part }: {
  kit: BuildingKit;
  part: Extract<KitPart, { view: 'modules' | 'module' }>;
}) {
  const resolved = useResolvedKitsStore((state) => state.kits[kit.id]);
  return (
    <DetailPanel>
      {resolved?.status === 'ready' ? (
        <ModuleControls key={part.view === 'module' ? part.module : 'list'}
          kit={kit} assets={resolved.kit} part={part} />
      ) : <Text role={resolved?.status === 'error' ? 'alert' : undefined}>
        {resolved?.status === 'error' ? resolved.error : 'Choose and load a kit manifest to edit modules.'}
      </Text>}
    </DetailPanel>
  );
}

function ModuleControls({ kit, assets, part }: {
  kit: BuildingKit; assets: ArchitectureKit; part: Extract<KitPart, { view: 'modules' | 'module' }>;
}) {
  const appearance = useMemo(() => kit.appearance ? appearanceSchema.parse(kit.appearance) : initialKitAppearance(assets),
    [kit.appearance, assets]);
  const resolvedKit = useMemo(() => ({ ...assets, appearance }), [assets, appearance]);
  const [error, setError] = useState('');
  const [lastPickedPiece, setLastPickedPiece] = useState<string>();
  const write = (modules: Module[]) => {
    const result = appearanceSchema.safeParse({ ...appearance, modules });
    const problems = result.success ? appearanceProblems(result.data, assets) :
      result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
    setError(problems.join(' '));
    if (!result.success || problems.length) return false;
    useEditorStore.getState().updateBuildingKit(kit.id, { appearance: result.data }, { separateUndoStep: true });
    return true;
  };
  const open = (target: KitPart) => {
    const current = useEditorStore.getState().buildingKits.find(({ id }) => id === kit.id)!;
    useWorkspaceStore.getState().openDocument(kitPartDocument(current, target), { pin: true });
  };
  const add = () => {
    const id = freeId('module', appearance.modules.map((entry) => entry.id));
    const module: Module = { id, name: 'New module', width: 1, depth: 1, storeys: 1,
      roof: { kind: 'flat' }, windows: [], pieces: [] };
    if (write([...appearance.modules, module])) open({ view: 'module', module: id });
  };
  if (part.view === 'modules') return (
    <>
      <KitModulesOverview kit={resolvedKit} onAdd={add} onOpen={(id) => open({ view: 'module', module: id })} />
      {error && <Text role="alert">{error}</Text>}
    </>
  );
  const module = appearance.modules.find(({ id }) => id === part.module)!;
  const remove = () => {
    const { buildings, savedBuildings } = useEditorStore.getState();
    const users = new Set([...buildings, ...Object.values(savedBuildings)].filter((building) =>
      building.kit === kit.id && building.massing?.features?.some((feature) => feature.module === module.id),
    ).map(({ name }) => name));
    if (users.size) {
      setError(`Remove this feature from ${[...users].join(', ')} and save those buildings first.`);
      return;
    }
    if (write(appearance.modules.filter(({ id }) => id !== module.id))) open({ view: 'modules' });
  };
  const tabId = kitPartTabId(kit.id, part);
  return <ModuleForm key={JSON.stringify([tabId, module])} tabId={tabId} kit={kit} module={module} assets={assets} appearance={appearance}
    lastPickedPiece={lastPickedPiece} rememberPiece={setLastPickedPiece}
    error={error} remove={remove}
    apply={(next) => write(appearance.modules.map((entry) => entry.id === module.id ? next : entry))} />;
}

function NumberField({ label, value, change }: {
  label: string; value: number | undefined; change: (value: number | undefined) => void;
}) {
  return <Field label={label}><CompactInput type="number" step="any" aria-label={label} value={Number.isNaN(value) ? '' : value ?? ''}
    onChange={({ target }) => change(target.value === '' ? undefined : target.valueAsNumber)} /></Field>;
}

function Choice<T extends string>({ label, value, options, change }: {
  label: string; value: T; options: readonly T[]; change: (value: T) => void;
}) {
  return <Field label={label}><CompactSelect aria-label={label} value={value}
    onChange={({ target }) => change(target.value as T)}>
    {options.map((option) => <option key={option} value={option}>{option}</option>)}
  </CompactSelect></Field>;
}

function ModuleForm({ tabId, kit, module, assets, appearance, lastPickedPiece, rememberPiece, error, apply, remove }: {
  tabId: string; kit: BuildingKit; module: Module; assets: ArchitectureKit; appearance: KitAppearance; error: string;
  lastPickedPiece?: string;
  rememberPiece: (id: string) => void;
  apply: (module: Module) => boolean; remove: () => void;
}) {
  const [history, setHistory] = useState<DraftHistory>({ past: [], present: module, future: [] });
  const [placement, setPlacement] = useState<{ id: string; to: Placement } | null>(null);
  const draft = useMemo(() => placement ? {
    ...history.present,
    pieces: history.present.pieces.map((piece) => piece.id === placement.id ? { ...piece, ...placement.to } : piece),
  } : history.present, [history.present, placement]);
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  useLayoutEffect(() => {
    const draft = {
      tabId, canUndo, canRedo,
      run: (command: 'undo' | 'redo') => {
        setPlacement(null);
        setHistory((current) => {
          const { past, present, future } = current;
          if (command === 'undo' && past.length)
            return { past: past.slice(0, -1), present: past.at(-1)!, future: [...future, present] };
          if (command === 'redo' && future.length)
            return { past: [...past, present], present: future.at(-1)!, future: future.slice(0, -1) };
          return current;
        });
      },
    };
    useDocumentDraftHistory.setState({ draft });
    return () => {
      if (useDocumentDraftHistory.getState().draft === draft) useDocumentDraftHistory.setState({ draft: null });
    };
  }, [tabId, canUndo, canRedo]);
  const [selectedPiece, setSelectedPiece] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ kind: 'add' } | { kind: 'replace'; id: string } | null>(null);
  const deferredDraft = useDeferredValue(draft);
  const preview = useMemo(() => {
    const result = appearanceSchema.shape.modules.safeParse([
      deferredDraft.open ? { ...deferredDraft, windows: [] } : deferredDraft,
    ]);
    if (!result.success) return { problem: result.error.issues[0].message };
    const [current] = result.data;
    if (current.open && !current.pieces.length) return { problem: 'Add a kit piece to preview this open module.' };
    return {
      module: current,
      kit: { ...assets, appearance: {
        ...appearance,
        modules: appearance.modules.map((entry) => entry.id === current.id ? current : entry),
      } },
    };
  }, [appearance, assets, deferredDraft]);
  const edit = (change: (current: Module) => Module) => setHistory(({ past, present }) => ({
    past: [...past.slice(-49), present], present: change(present), future: [],
  }));
  const update = (changes: Partial<Module>) => edit((current) => ({ ...current, ...changes }));
  const { roof } = draft;
  const library = useMemo(() => assets.geometry.map(({ id, category }) => ({ id, category, name: id })),
    [assets.geometry]);
  const pickerKit = useMemo(() => ({ ...assets, appearance }), [assets, appearance]);
  const loadThumbnail = useCallback(({ id }: LibraryAsset, signal: AbortSignal) =>
    renderKitPieceThumbnail(pickerKit, id, signal), [pickerKit]);
  const recentPiece = [lastPickedPiece, draft.pieces.at(-1)?.piece]
    .find((id) => library.some((asset) => asset.id === id));
  const canAddPiece = library.length > 0 && Number.isInteger(draft.width) && draft.width >= 1 &&
    Number.isInteger(draft.depth) && draft.depth >= 1;
  const changeRoof = (kind: Module['roof']['kind']) => {
    const rise = roof.kind === 'flat' ? 1 : roof.rise;
    switch (kind) {
      case 'flat': update({ roof: { kind } }); break;
      case 'hip': update({ roof: { kind, rise } }); break;
      case 'gable': update({ roof: { kind, rise, ridge: 'y' } }); break;
      case 'shed': update({ roof: { kind, rise, side: 'south' } }); break;
    }
  };
  const changeWindow = (id: string, change: Partial<Module['windows'][number]>) =>
    update({ windows: draft.windows.map((entry) => entry.id === id ? { ...entry, ...change } : entry) });
  const changePiece = (id: string, change: Partial<Piece>) =>
    edit((current) => ({
      ...current,
      pieces: current.pieces.map((entry) => entry.id === id ? { ...entry, ...change } : entry),
    }));
  const addPiece = (piece: string) => {
    const id = freeId('piece', draft.pieces.map((piece) => piece.id));
    setSelectedPiece(id);
    rememberPiece(piece);
    update({ pieces: [...draft.pieces, {
      id, piece, x: draft.width / 2, y: draft.depth / 2,
    }] });
  };
  const rotatePiece = (id: string) => {
    const piece = draft.pieces.find((entry) => entry.id === id)!;
    changePiece(id, { turn: ((piece.turn ?? 0) + 1) % 4 });
  };
  const selected = draft.pieces.find(({ id }) => id === selectedPiece);
  const pieceEditing = {
    onSelect: (id: string | undefined) => setSelectedPiece(id?.startsWith('piece:') ? id.slice(6) : null),
    selected: selected && {
      id: `piece:${selected.id}`,
      handles: [{
        kind: 'move' as const, name: `Move ${selected.piece} (${selected.id})`,
        at: { x: selected.x, y: selected.y - (selected.up ?? 0) }, step: 0.25,
        edit: ({ x, y }: { x: number; y: number }) => {
          const to = { x: selected.x + Math.round(x * 4) / 4, y: selected.y + Math.round(y * 4) / 4 };
          const offset = { x: to.x - selected.x, y: to.y - selected.y };
          return { offset, commit: () => { if (offset.x || offset.y) changePiece(selected.id, to); } };
        },
      }],
    },
  };

  const form = (
    <VStack as="form" align="stretch" spacing={4} minW={0} onSubmit={(event) => {
      event.preventDefault();
      const current = history.present;
      if (apply(current.open ? { ...current, windows: [] } : current)) {
        setHistory({ past: [], present: current, future: [] });
      }
    }}>
      <Field label="Module name"><CompactInput aria-label="Module name" value={draft.name}
        onChange={({ target }) => update({ name: target.value })} /></Field>
      <Text fontSize="xs">Move a placed feature in the Building Editor to stamp its updated block and windows.</Text>
      <HStack>
        <NumberField label="Width (tiles)" value={draft.width} change={(width) => update({ width: width ?? NaN })} />
        <NumberField label="Depth (tiles)" value={draft.depth} change={(depth) => update({ depth: depth ?? NaN })} />
      </HStack>
      <Checkbox isChecked={draft.open === true} onChange={({ target }) =>
        update({ open: target.checked ? true : undefined })}>Open module (pieces only)</Checkbox>
      {!draft.open && <>
        <HStack>
          <NumberField label="Storeys" value={draft.storeys} change={(storeys) => update({ storeys: storeys ?? NaN })} />
          <NumberField label="Wall height override (tiles)" value={draft.height} change={(height) => update({ height })} />
          <Choice label="Module roof" value={roof.kind} options={roofs} change={changeRoof} />
          {roof.kind !== 'flat' && <NumberField label="Rise (tiles)" value={roof.rise}
            change={(rise) => update({ roof: { ...roof, rise: rise ?? NaN } })} />}
          {roof.kind === 'gable' && <Choice label="Ridge axis" value={roof.ridge} options={['x', 'y'] as const}
            change={(ridge) => update({ roof: { ...roof, ridge } })} />}
          {roof.kind === 'shed' && <Choice label="High side" value={roof.side} options={sides}
            change={(side) => update({ roof: { ...roof, side } })} />}
        </HStack>
        <InspectorSection title="Windows">
          {draft.windows.map((window) => <VStack key={window.id} align="stretch">
            <HStack>
              <NumberField label="Window X" value={window.x} change={(x) => changeWindow(window.id, { x: x ?? NaN })} />
              <NumberField label="Window Y" value={window.y} change={(y) => changeWindow(window.id, { y: y ?? NaN })} />
              <NumberField label="Window bottom" value={window.bottom}
                change={(bottom) => changeWindow(window.id, { bottom: bottom ?? NaN })} />
              <Choice label="Window wall" value={window.side} options={sides}
                change={(side) => changeWindow(window.id, { side })} />
              <Choice label="Window size" value={window.size} options={sizes}
                change={(size) => changeWindow(window.id, { size })} />
            </HStack>
            <HStack>
              <Checkbox isChecked={window.halfStep} onChange={({ target }) =>
                changeWindow(window.id, { halfStep: target.checked })}>Between tiles</Checkbox>
              <Button size="xs" onClick={() => update({ windows: draft.windows.filter(({ id }) => id !== window.id) })}>
                Remove window
              </Button>
            </HStack>
          </VStack>)}
          <Button size="xs" onClick={() => update({ windows: [...draft.windows, {
            id: freeId('window', draft.windows.map(({ id }) => id)), x: 0, y: draft.depth - 1,
            side: 'south', size: 'medium', bottom: 1,
          }] })}>Add window</Button>
        </InspectorSection>
      </>}
      <InspectorSection title="Placed kit pieces">
        <Text fontSize="xs">Positions are in tiles from the module’s north-west corner.</Text>
        {draft.pieces.map((entry) => {
          const exists = assets.geometry.some(({ id }) => id === entry.piece);
          return <HStack key={entry.id} align="end"
            onFocus={() => setSelectedPiece(entry.id)}
            borderLeftWidth="2px" borderLeftColor={selectedPiece === entry.id ? 'teal.300' : 'transparent'} pl={2}>
            <Field label={`Kit piece (${entry.id})`} minW={0}>
              <HStack spacing={1}>
                <Button size="xs" variant="outline" aria-label={`Browse kit pieces for ${entry.id}`}
                  title={entry.piece} flex={1} minW={0} onClick={() => setPicker({ kind: 'replace', id: entry.id })}>
                  <Text as="span" noOfLines={1}>{entry.piece}</Text>
                </Button>
                <GhostIconButton
                  tooltip={`Open ${entry.piece} in ${kit.name}`}
                  aria-label={`Open piece ${entry.piece} in kit`}
                  icon={<FiExternalLink />}
                  flexShrink={0}
                  isDisabled={!exists}
                  onClick={() => {
                    const current = useEditorStore.getState().buildingKits.find(({ id }) => id === kit.id) ?? kit;
                    useWorkspaceStore.getState().openLink(
                      kitPartDocument(current, { view: 'piece', piece: entry.piece }),
                    );
                  }}
                />
              </HStack>
            </Field>
            <NumberField label="Piece X" value={entry.x} change={(x) => changePiece(entry.id, { x: x ?? NaN })} />
            <NumberField label="Piece Y" value={entry.y} change={(y) => changePiece(entry.id, { y: y ?? NaN })} />
            <NumberField label="Height above ground" value={entry.up} change={(up) => changePiece(entry.id, { up })} />
            <NumberField label="Quarter turns" value={entry.turn} change={(turn) => changePiece(entry.id, { turn })} />
            <DestructiveIconButton label={`Remove piece ${entry.id}`} onClick={() => {
              if (selectedPiece === entry.id) setSelectedPiece(null);
              update({ pieces: draft.pieces.filter(({ id }) => id !== entry.id) });
            }} />
          </HStack>;
        })}
      </InspectorSection>
      {error && <Text role="alert" color="editorDangerText">{error}</Text>}
      <HStack><Button size="sm" type="submit">Apply module</Button>
        <Button size="sm" colorScheme="red" variant="ghost" onClick={remove}>Remove module</Button></HStack>
    </VStack>
  );
  return (
    <Grid templateColumns={{ base: 'minmax(0, 1fr)', xl: 'minmax(0, 2fr) minmax(0, 1fr)' }} gap={5} alignItems="start">
      <VStack order={{ base: 0, xl: 1 }} align="stretch" spacing={3} minW={0}>
        <HStack justify="space-between">
          <Text fontSize="sm" fontWeight="semibold">Piece placement</Text>
          {library.length > 0 && <HStack spacing={1}>
            {recentPiece && <Button size="xs" variant="outline" isDisabled={!canAddPiece}
              onClick={() => setPicker({ kind: 'add' })}>Browse pieces</Button>}
            <Button size="xs" title={recentPiece ? `Add another ${recentPiece}` : 'Choose a piece'}
              onClick={() => recentPiece ? addPiece(recentPiece) : setPicker({ kind: 'add' })}
              isDisabled={!canAddPiece}>Add piece</Button>
          </HStack>}
        </HStack>
        <ModulePiecePlan module={draft} assets={assets} selected={selectedPiece} onSelect={setSelectedPiece}
          onPreviewMove={setPlacement} onMove={changePiece} onRotate={rotatePiece} />
        <Box as="section" aria-label="Module preview" borderWidth="1px"
          borderColor="editorShellBorder" borderRadius="md" h="360px">
          {preview.module
            ? <ArchitecturePreview kit={preview.kit} module={preview.module} exteriorEditing={pieceEditing} />
            : <Text p={3} fontSize="sm" color="editorMutedText">{preview.problem}</Text>}
        </Box>
      </VStack>
      {form}
      {picker && <AssetLibraryPicker title="Kit piece library" assets={library}
        currentId={picker.kind === 'replace' ? draft.pieces.find(({ id }) => id === picker.id)?.piece : recentPiece}
        loadThumbnail={loadThumbnail}
        renderPreview={({ id }) => <ArchitecturePreview kit={pickerKit} pieceId={id} fitGameCamera />}
        onClose={() => setPicker(null)}
        onChoose={({ id }) => {
          if (picker.kind === 'replace') {
            rememberPiece(id);
            changePiece(picker.id, { piece: id });
          } else {
            addPiece(id);
          }
          setPicker(null);
        }} />}
    </Grid>
  );
}
