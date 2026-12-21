import { useState } from 'react';
import { Button, Checkbox, HStack, Text, VStack } from '@chakra-ui/react';
import { appearanceProblems, appearanceSchema, initialKitAppearance, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { freeId, kitPartDocument, type KitPart } from '../../../lib/buildings/kitParts';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type { BuildingKit } from '../../../types/building';
import { DetailPanel } from '../../common/DetailPanel';
import { CompactInput, CompactSelect, Field, InspectorSection } from '../../common/Fields';

type Module = KitAppearance['modules'][number];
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
  const appearance = kit.appearance ? appearanceSchema.parse(kit.appearance) : initialKitAppearance(assets);
  const [error, setError] = useState('');
  const write = (modules: Module[]) => {
    const result = appearanceSchema.safeParse({ ...appearance, modules });
    const problems = result.success ? appearanceProblems(result.data, assets) :
      result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
    setError(problems.join(' '));
    if (!result.success || problems.length) return false;
    useEditorStore.getState().updateBuildingKit(kit.id, { appearance: result.data });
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
    <VStack align="start" spacing={3}>
      <Button size="sm" onClick={add}>Add module</Button>
      {appearance.modules.map(({ id, name }) => (
        <Button key={id} variant="link" onClick={() => open({ view: 'module', module: id })}>{name}</Button>
      ))}
      {error && <Text role="alert">{error}</Text>}
    </VStack>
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
  return <ModuleForm key={JSON.stringify(module)} module={module} assets={assets} error={error} remove={remove}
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

function ModuleForm({ module, assets, error, apply, remove }: {
  module: Module; assets: ArchitectureKit; error: string;
  apply: (module: Module) => boolean; remove: () => void;
}) {
  const [draft, setDraft] = useState(module);
  const edit = (changes: Partial<Module>) => setDraft({ ...draft, ...changes });
  const { roof } = draft;
  const changeRoof = (kind: Module['roof']['kind']) => {
    const rise = roof.kind === 'flat' ? 1 : roof.rise;
    switch (kind) {
      case 'flat': edit({ roof: { kind } }); break;
      case 'hip': edit({ roof: { kind, rise } }); break;
      case 'gable': edit({ roof: { kind, rise, ridge: 'y' } }); break;
      case 'shed': edit({ roof: { kind, rise, side: 'south' } }); break;
    }
  };
  const changeWindow = (id: string, change: Partial<Module['windows'][number]>) =>
    edit({ windows: draft.windows.map((entry) => entry.id === id ? { ...entry, ...change } : entry) });
  const changePiece = (id: string, change: Partial<Module['pieces'][number]>) =>
    edit({ pieces: draft.pieces.map((entry) => entry.id === id ? { ...entry, ...change } : entry) });

  return (
    <VStack as="form" align="stretch" spacing={4} maxW="3xl" onSubmit={(event) => {
      event.preventDefault();
      apply(draft.open ? { ...draft, windows: [] } : draft);
    }}>
      <Field label="Module name"><CompactInput aria-label="Module name" value={draft.name}
        onChange={({ target }) => edit({ name: target.value })} /></Field>
      <Text fontSize="xs">Move a placed feature in the Building Editor to stamp its updated block and windows.</Text>
      <HStack>
        <NumberField label="Width (tiles)" value={draft.width} change={(width) => edit({ width: width ?? NaN })} />
        <NumberField label="Depth (tiles)" value={draft.depth} change={(depth) => edit({ depth: depth ?? NaN })} />
      </HStack>
      <Checkbox isChecked={draft.open === true} onChange={({ target }) =>
        edit({ open: target.checked ? true : undefined })}>Open module (pieces only)</Checkbox>
      {!draft.open && <>
        <HStack>
          <NumberField label="Storeys" value={draft.storeys} change={(storeys) => edit({ storeys: storeys ?? NaN })} />
          <NumberField label="Wall height override (tiles)" value={draft.height} change={(height) => edit({ height })} />
          <Choice label="Module roof" value={roof.kind} options={roofs} change={changeRoof} />
          {roof.kind !== 'flat' && <NumberField label="Rise (tiles)" value={roof.rise}
            change={(rise) => edit({ roof: { ...roof, rise: rise ?? NaN } })} />}
          {roof.kind === 'gable' && <Choice label="Ridge axis" value={roof.ridge} options={['x', 'y'] as const}
            change={(ridge) => edit({ roof: { ...roof, ridge } })} />}
          {roof.kind === 'shed' && <Choice label="High side" value={roof.side} options={sides}
            change={(side) => edit({ roof: { ...roof, side } })} />}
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
              <Button size="xs" onClick={() => edit({ windows: draft.windows.filter(({ id }) => id !== window.id) })}>
                Remove window
              </Button>
            </HStack>
          </VStack>)}
          <Button size="xs" onClick={() => edit({ windows: [...draft.windows, {
            id: freeId('window', draft.windows.map(({ id }) => id)), x: 0, y: draft.depth - 1,
            side: 'south', size: 'medium', bottom: 1,
          }] })}>Add window</Button>
        </InspectorSection>
      </>}
      <InspectorSection title="Placed kit pieces">
        <Text fontSize="xs">Positions are in tiles from the module’s north-west corner.</Text>
        {draft.pieces.map((entry) => <HStack key={entry.id} align="end">
          <Choice label="Kit piece" value={entry.piece} options={assets.geometry.map(({ id }) => id)}
            change={(piece) => changePiece(entry.id, { piece })} />
          <NumberField label="Piece X" value={entry.x} change={(x) => changePiece(entry.id, { x: x ?? NaN })} />
          <NumberField label="Piece Y" value={entry.y} change={(y) => changePiece(entry.id, { y: y ?? NaN })} />
          <NumberField label="Height above ground" value={entry.up} change={(up) => changePiece(entry.id, { up })} />
          <NumberField label="Quarter turns" value={entry.turn} change={(turn) => changePiece(entry.id, { turn })} />
          <Button size="xs" onClick={() => edit({ pieces: draft.pieces.filter(({ id }) => id !== entry.id) })}>Remove piece</Button>
        </HStack>)}
        {assets.geometry[0] && <Button size="xs" onClick={() => edit({ pieces: [...draft.pieces, {
          id: freeId('piece', draft.pieces.map(({ id }) => id)), piece: assets.geometry[0].id, x: 0, y: 0,
        }] })}>Add piece</Button>}
      </InspectorSection>
      {error && <Text role="alert" color="editorDangerText">{error}</Text>}
      <HStack><Button size="sm" type="submit">Apply module</Button>
        <Button size="sm" colorScheme="red" variant="ghost" onClick={remove}>Remove module</Button></HStack>
    </VStack>
  );
}
