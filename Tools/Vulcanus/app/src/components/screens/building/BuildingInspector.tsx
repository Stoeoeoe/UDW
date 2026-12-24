import { useMemo, useState } from 'react';
import { FiExternalLink, FiMousePointer, FiRotateCw } from 'react-icons/fi';
import { Button, Checkbox, HStack, Text, VStack, useToast } from '@chakra-ui/react';
import type {
  Building,
  BuildingMassing,
  BuildingKit,
  BuildingOpening,
  BlockRoof,
  BuildingArea,
  BuildingBlock,
  CompassSide,
  WindowSize,
} from '../../../types/building';
import { floorName, floorPlan, planSize, southEntrance, withFloor } from '../../../lib/buildings/plan';
import { stampFeature, withFeature } from '../../../lib/buildings/features';
import { ROOF_CHOICES, roofChoice, roofFromChoice, withoutFeature, withoutMassingItem } from '../../../lib/buildings/massingEdit';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { PlanIssue } from '../../../lib/buildings/validate';
import { openingRefusal, resize, turnBuilding, turnRefusal } from '../../../lib/buildings/edit';
import { LOCAL_ID_PATTERN } from '../../../lib/resourceIds';
import { InspectorShell } from '../../common/InspectorShell';
import { AssetLibraryPicker } from '../../common/AssetLibraryPicker';
import { CompactInput, CompactSelect, DestructiveIconButton, Field } from '../../common/Fields';
import { ToolbarToggleButton } from '../../common/Toolbar';
import { CaptionText, SectionLabel } from '../../common/Typography';
import type { PlanSelection } from './PlanCanvas';
import { ResourceReferenceSelect } from '../../common/ResourceReferenceSelect';
import { TagsField } from '../../common/TagsField';
import { projectTags } from '../../../lib/objects';
import { useEditorStore } from '../../../store/useEditorStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { createEditorResourceDocument } from '../../../lib/editorResourceTypes';
import { compoundWallStyle, standsOnTiles } from '../../../lib/buildings/kitAppearance';
import { kitPartDocument } from '../../../lib/buildings/kitParts';
import { ArchitecturePreview } from './ArchitecturePreview';
import { useModuleLibrary } from './useModuleLibrary';
import { useWindowRuleFocus } from './KitBayControls';

function AddFeatureButton({ kit, massing, onAdd }: {
  kit: ArchitectureKit;
  massing: BuildingMassing;
  onAdd: (placement: ReturnType<typeof withFeature>) => void;
}) {
  const [open, setOpen] = useState(false);
  const { cards, loadThumbnail } = useModuleLibrary(kit);
  return <>
    <Button size="xs" variant="outline" alignSelf="start" onClick={() => setOpen(true)}>Add feature</Button>
    {open && <AssetLibraryPicker title="Building feature library" chooseLabel="Add feature" assets={cards}
      loadThumbnail={loadThumbnail} renderPreview={({ module }) => <ArchitecturePreview kit={kit} module={module} fitGameCamera />}
      onClose={() => setOpen(false)} onChoose={({ module }) => {
        onAdd(withFeature(massing, module));
        setOpen(false);
      }} />}
  </>;
}

/** A text field that commits on blur, and only a valid value; an invalid one goes back to the current value. */
function CommitField({
  label,
  value,
  isValid,
  onCommit,
  type = 'text',
  placeholder,
}: {
  label: string;
  value: string;
  isValid: (draft: string) => boolean;
  onCommit: (value: string) => void;
  type?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const commit = () => (isValid(draft) && draft !== value ? onCommit(draft) : setDraft(value));
  return (
    <Field label={label}>
      <CompactInput
        aria-label={label}
        type={type}
        placeholder={placeholder}
        value={draft}
        isInvalid={!isValid(draft)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </Field>
  );
}

const localId = (taken: string[], current: string) => (draft: string) =>
  LOCAL_ID_PATTERN.test(draft) && (draft === current || !taken.includes(draft));

export function BuildingInspector({
  building,
  floor,
  kits,
  kit,
  issues,
  selection,
  defaultFloor,
  onChange,
  onSelect,
}: {
  building: Building;
  floor: number;
  kits: readonly BuildingKit[];
  kit: ArchitectureKit | null;
  issues: PlanIssue[];
  selection: PlanSelection;
  defaultFloor: string;
  onChange: (building: Building) => void;
  onSelect: (selection: PlanSelection) => void;
}) {
  const plan = floorPlan(building, floor);
  const changePlan = (changes: Partial<typeof plan>) =>
    onChange(withFloor(building, floor, { ...plan, ...changes }));
  const room =
    selection?.kind === 'room' ? plan.rooms.find((r) => r.id === selection.id) : undefined;
  const opening =
    selection?.kind === 'opening' ? plan.openings.find((o) => o.id === selection.id) : undefined;
  const objects = useEditorStore((state) => state.objects);
  const tilesets = useEditorStore((state) => state.tilesets);
  const tagDefinitions = useEditorStore((state) => state.tagDefinitions);
  // Suggest the project's predefined tags, then the objects' tags, since furnishing steers towards objects with the
  // same tags.
  const tagSuggestions = useMemo(() => [...new Set([...tagDefinitions.map(({ id }) => id),
    ...projectTags(objects, tilesets.values())])], [tagDefinitions, objects, tilesets]);

  // Without massing the plan is a rectangle sized here; with massing it grows to the footprint painted on it.
  const resizeTo = (width: number, depth: number) => {
    const result = resize(building, width, depth, defaultFloor);
    if (
      result.removed.length &&
      !confirm(`Resizing removes ${result.removed.join(', ')}. Continue?`)
    )
      return;
    onChange(result.building);
    onSelect(null);
  };
  const size = (min: number) => (draft: string) =>
    draft.trim() !== '' && Number.isInteger(Number(draft)) && Number(draft) >= min;
  const positive = (draft: string) => Number.isFinite(Number(draft)) && Number(draft) > 0;
  const massing = building.massing;
  const toast = useToast();
  const turnRefused = turnRefusal(building);
  const turn = () => {
    const turned = turnBuilding(building, kit ?? undefined);
    if (typeof turned === 'string') toast({ title: 'Cannot turn the building', description: turned, status: 'error' });
    else onChange(turned);
  };
  const changeMassing = (changes: Partial<BuildingMassing>) => onChange({ ...building, massing: { ...massing!, ...changes } });
  const startExterior = () => {
    const door = southEntrance(building)!;
    const size = planSize(building);
    // Start from a block two-thirds as wide and half as deep as the plan.
    const width = Math.max(2, Math.floor(size.width * 2 / 3));
    const depth = Math.max(2, Math.floor(size.depth / 2));
    onChange({ ...building, massing: {
      blocks: [{ id: 'main', x: 0, y: 0, width, depth, storeys: building.floors.length,
        roof: { kind: 'gable', ridge: 'x', rise: depth / 4 } }],
      entrance: { id: door.id, x: Math.floor((door.x + 0.5) * width / size.width), y: depth - 1, side: 'south' },
    } });
  };
  const problems = issues.length ? (
    <VStack align="stretch" spacing={1}>
      <SectionLabel>Problems</SectionLabel>
      {issues.map((issue) => (
        <Text key={issue.message} role="alert" fontSize="xs" color="editorDangerText">
          {issue.message}
        </Text>
      ))}
    </VStack>
  ) : null;

  if (room) {
    const roomKinds = kits.find(({ id }) => id === building.kit)?.roomKinds ?? [];
    const floors = kit?.floors.includes(room.floor)
      ? kit.floors
      : [room.floor, ...(kit?.floors ?? [])];
    const setRoom = (changes: Partial<typeof room>) =>
      changePlan({
        rooms: plan.rooms.map((entry) => (entry.id === room.id ? { ...entry, ...changes } : entry)),
      });
    return (
      <InspectorShell title="Room" subtitle={`${floorName(floor)} · ${room.id}`}>
        <CommitField
          label="Name"
          value={room.name}
          isValid={(d) => !!d.trim()}
          onCommit={(name) => setRoom({ name })}
        />
        <CommitField
          label="Room ID"
          value={room.id}
          isValid={localId(
            plan.rooms.map((r) => r.id),
            room.id,
          )}
          onCommit={(id) => {
            setRoom({ id });
            onSelect({ kind: 'room', id });
          }}
        />
        <Field label="Kind">
          <CompactSelect aria-label="Kind" value={room.kind ?? ''}
            onChange={({ target }) => setRoom({ kind: target.value || undefined })}>
            <option value="">None, left bare</option>
            {roomKinds.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            {room.kind && !roomKinds.some(({ id }) => id === room.kind) && (
              <option value={room.kind}>{room.kind} (not in the kit)</option>
            )}
          </CompactSelect>
        </Field>
        <Field label="Furnishing tags">
          <TagsField label="Furnishing tags" value={room.tags ?? []} suggestions={tagSuggestions}
            onChange={(tags) => setRoom({ tags: tags.length ? tags : undefined })} />
        </Field>
        <Field label="Floor">
          <HStack>
            <CompactSelect
              aria-label="Floor"
              value={room.floor}
              onChange={(e) => setRoom({ floor: e.target.value })}
            >
              {floors.map((floor) => (
                <option key={floor} value={floor}>
                  {floor || 'Choose a floor material'}
                </option>
              ))}
            </CompactSelect>
          </HStack>
        </Field>
        <Field label="Inside wall">
          <CompactSelect aria-label="Inside wall" value={room.wall ?? ''}
            onChange={({ target }) => setRoom({ wall: target.value || undefined })}>
            <option value="">The kit's wall</option>
            {kit?.materials.map(({ id }) => <option key={id} value={id}>{id}</option>)}
            {room.wall && !kit?.materials.some(({ id }) => id === room.wall) && (
              <option value={room.wall}>{room.wall} (not in the kit)</option>
            )}
          </CompactSelect>
        </Field>
        {problems}
      </InspectorShell>
    );
  }

  if (opening) {
    const others = { ...plan, openings: plan.openings.filter((o) => o.id !== opening.id) };
    const replace = (next: BuildingOpening) =>
      changePlan({
        openings: plan.openings.map((entry) => (entry.id === opening.id ? next : entry)),
      });
    const { id, x, y } = opening;
    // A window becoming a door loses its size; a door becoming a window gets the medium one.
    const setKind = (kind: BuildingOpening['kind']) =>
      replace(kind === 'door' ? { id, kind, x, y } : { id, kind, size: 'medium', x, y });
    return (
      <InspectorShell
        title={opening.kind === 'door' ? 'Door' : 'Window'}
        subtitle={opening.id}
        onDelete={() => {
          changePlan({ openings: others.openings });
          onSelect(null);
        }}
        deleteLabel={`Delete ${opening.kind}`}
      >
        <Field label="Kind">
          <CompactSelect
            aria-label="Kind"
            value={opening.kind}
            onChange={(e) => setKind(e.target.value as BuildingOpening['kind'])}
          >
            {(['door', 'window'] as const).map((kind) => (
              <option
                key={kind}
                value={kind}
                disabled={!!openingRefusal(others, kind, opening.x, opening.y, floor === 0)}
              >
                {kind === 'door' ? 'Door' : 'Window'}
              </option>
            ))}
          </CompactSelect>
        </Field>
        {opening.kind === 'window' && (
          <Field label="Size">
            <CompactSelect
              aria-label="Size"
              value={opening.size}
              onChange={(e) => replace({ ...opening, size: e.target.value as WindowSize })}
            >
              <option value="small">Small (a slit)</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </CompactSelect>
          </Field>
        )}
        <CommitField
          label="Opening ID"
          value={opening.id}
          isValid={localId(
            plan.openings.map((o) => o.id),
            opening.id,
          )}
          onCommit={(next) => {
            replace({ ...opening, id: next });
            onSelect({ kind: 'opening', id: next });
          }}
        />
        {problems}
      </InspectorShell>
    );
  }

  const selectedId = selection && 'id' in selection ? selection.id : undefined;
  const removeSelected = () => {
    const next = withoutMassingItem(building, selection!.kind, selectedId!);
    if (!next) return;
    onChange(next);
    onSelect(null);
  };
  const area = <T extends BuildingArea>(item: T, change: (changes: Partial<T>) => void) =>
    ([['x', 'y'], ['width', 'depth']] as const).map((pair) => <HStack key={pair[0]} align="flex-start">
      {pair.map((field) => <CommitField key={field} label={field === 'x' ? 'X' : field === 'y' ? 'Y' : field === 'width' ? 'Width' : 'Depth'}
        type="number" value={String(item[field])} isValid={size(field === 'x' || field === 'y' ? 0 : 1)}
        onCommit={(value) => change({ [field]: Number(value) } as Partial<T>)} />)}
    </HStack>);
  const taggedArea = selection?.kind === 'area' ? plan.areas?.find(({ id }) => id === selectedId) : undefined;
  if (taggedArea) {
    const changeArea = (changes: Partial<typeof taggedArea>) =>
      changePlan({ areas: plan.areas!.map((entry) => (entry.id === taggedArea.id ? { ...entry, ...changes } : entry)) });
    return (
      <InspectorShell title="Tagged area" subtitle={`${floorName(floor)} · ${taggedArea.id}`}
        onDelete={() => {
          changePlan({ areas: plan.areas!.filter(({ id }) => id !== taggedArea.id) });
          onSelect(null);
        }}
        deleteLabel="Delete area">
        <Field label="Furnishing tags">
          <TagsField label="Furnishing tags" value={taggedArea.tags} suggestions={tagSuggestions}
            onChange={(tags) => changeArea({ tags })} />
        </Field>
        {area(taggedArea, changeArea)}
        {problems}
      </InspectorShell>
    );
  }
  if (selection?.kind === 'stairs' && plan.stairsUp)
    return (
      <InspectorShell title="Stairs up" subtitle={`${floorName(floor)} · ${plan.stairsUp.x}, ${plan.stairsUp.y}`}>
        <CaptionText>
          They lead to {floorName(floor + 1)}. Place them elsewhere with the Stairs up tool (S); they go with the floor
          above.
        </CaptionText>
        {problems}
      </InspectorShell>
    );
  const sideField = (label: string, side: CompassSide, change: (side: CompassSide) => void) => (
    <Field label={label}>
      <CompactSelect aria-label={label} value={side} onChange={({ target }) => change(target.value as CompassSide)}>
        {['north', 'south', 'east', 'west'].map((side) => <option key={side}>{side}</option>)}
      </CompactSelect>
    </Field>
  );

  const block = selection?.kind === 'block' ? massing?.blocks.find(({ id }) => id === selectedId) : undefined;
  if (massing && block) {
    const changeBlock = (changes: Partial<BuildingBlock>) =>
      changeMassing({ blocks: massing.blocks.map((entry) => entry === block ? { ...block, ...changes } : entry) });
    const { roof } = block;
    return (
      <InspectorShell title="Block" subtitle={block.id} deleteLabel="Delete block"
        onDelete={massing.blocks.length > 1 ? removeSelected : undefined}>
        {block.feature ? (
          <CaptionText>
            This block belongs to the feature {block.feature}. Move it by dragging, or with its X and Y under Features
            in the Building inspector; its shape comes from the kit's module.
          </CaptionText>
        ) : <>
        {area(block, changeBlock)}
        <HStack align="flex-start">
          <CommitField label="Storeys" type="number" value={String(block.storeys)}
            isValid={size(1)} onCommit={(storeys) => changeBlock({ storeys: Number(storeys) })} />
          <CommitField label="Wall height" type="number" value={block.height?.toString() ?? ''}
            isValid={(draft) => !draft.trim() || positive(draft)}
            onCommit={(height) => changeBlock({ height: height.trim() ? Number(height) : undefined })} />
        </HStack>
        <Field label="Roof">
          <CompactSelect aria-label="Roof" value={roofChoice(roof)}
            onChange={({ target }) => changeBlock({ roof: roofFromChoice(roof, target.value) })}>
            {ROOF_CHOICES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </CompactSelect>
        </Field>
        {roof.kind !== 'flat' && <CommitField label="Roof rise" type="number" value={String(roof.rise)}
          isValid={positive} onCommit={(rise) => changeBlock({ roof: { ...roof, rise: Number(rise) } as BlockRoof })} />}
        <CommitField label="Archetype width range" value={block.widthRange?.join('–') ?? ''}
          isValid={(draft) => {
            if (!draft.trim()) return true;
            const match = /^(\d+)\s*[-–]\s*(\d+)$/.exec(draft.trim());
            return !!match && Number(match[1]) > 0 && Number(match[1]) <= block.width &&
              Number(match[2]) >= block.width;
          }} onCommit={(draft) => {
            const [min, max] = draft.split(/[-–]/).map(Number);
            changeBlock({ widthRange: draft.trim() ? [min, max] : undefined });
          }} />
        </>}
        {problems}
      </InspectorShell>
    );
  }

  const hole = selection?.kind === 'hole' ? massing?.holes?.find(({ id }) => id === selectedId) : undefined;
  if (massing && hole)
    return (
      <InspectorShell title="Hole" subtitle={hole.id} deleteLabel="Delete hole" onDelete={removeSelected}>
        {area(hole, (changes) => changeMassing({ holes: massing.holes!.map((entry) => entry === hole ? { ...hole, ...changes } : entry) }))}
        {problems}
      </InspectorShell>
    );

  const compoundWall = selection?.kind === 'wall' ? massing?.walls?.find(({ id }) => id === selectedId) : undefined;
  if (massing && compoundWall) {
    const changeWall = (changes: Partial<typeof compoundWall>) =>
      changeMassing({ walls: massing.walls!.map((entry) => entry === compoundWall ? { ...compoundWall, ...changes } : entry) });
    const gates = compoundWall.gates?.length ?? 0;
    const style = kit && compoundWallStyle(kit.appearance, compoundWall.fence);
    return (
      <InspectorShell title="Compound wall" subtitle={compoundWall.id} deleteLabel="Delete wall" onDelete={removeSelected}>
        {kit && (kit.appearance.fences.length > 0 || compoundWall.fence) && <Field label="Fence style">
          <CompactSelect aria-label="Fence style" value={compoundWall.fence ?? ''}
            onChange={({ target }) => changeWall({ fence: target.value || undefined })}>
            <option value="">Solid compound wall</option>
            {compoundWall.fence && !style && <option value={compoundWall.fence}>{compoundWall.fence} (missing)</option>}
            {kit.appearance.fences.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </CompactSelect>
        </Field>}
        <CommitField label="Height (tiles, empty for the kit's)" type="number" value={String(compoundWall.height ?? '')}
          placeholder={style?.height.toString()}
          isValid={(draft) => draft.trim() === '' || (Number.isFinite(Number(draft)) && Number(draft) > 0)}
          onCommit={(draft) => changeWall({ height: draft.trim() === '' ? undefined : Number(draft) })} />
        <Checkbox size="sm" isChecked={!!compoundWall.closed} isDisabled={compoundWall.points.length < 3}
          onChange={({ target }) => changeWall({ closed: target.checked || undefined })}>Closed round a yard</Checkbox>
        <Text fontSize="xs" color="editorMutedText">
          {compoundWall.points.length} corners, {gates} {gates === 1 ? 'gate' : 'gates'}. Drag a corner or a side to
          reshape the wall, and Shift-drag to move it. Double-click a side to add a corner, or a corner to take it away.
          Drag its top in the elevation to set its height.
        </Text>
        {problems}
      </InspectorShell>
    );
  }

  if (selection?.kind === 'facade-window-rule' && kit) {
    const index = kit.appearance.bays.windows.findIndex(({ id }) => id === selection.id);
    const document = kits.find(({ id }) => id === building.kit)!;
    if (index >= 0) return <InspectorShell title="Generated windows" subtitle={`Window rule ${index + 1}`}>
      <CaptionText>These windows come from the kit’s Bays and windows settings.</CaptionText>
      <Button size="xs" variant="outline" alignSelf="start" onClick={() => {
        useWindowRuleFocus.setState({ target: { kitId: document.id, ruleId: selection.id } });
        useWorkspaceStore.getState().openLink(
          createEditorResourceDocument({ type: 'building-kit', id: document.id, name: document.name }));
      }}>
        Open window rule
      </Button>
    </InspectorShell>;
  }

  const exteriorWindow = selection?.kind === 'window' ? massing?.windows?.find(({ id }) => id === selectedId) : undefined;
  if (massing && exteriorWindow) {
    const changeWindow = (changes: Partial<typeof exteriorWindow>) =>
      changeMassing({ windows: massing.windows!.map((entry) => entry === exteriorWindow ? { ...exteriorWindow, ...changes } : entry) });
    return (
      <InspectorShell title="Exterior window" subtitle={exteriorWindow.id} deleteLabel="Delete window" onDelete={removeSelected}>
        <HStack align="flex-start">
          {(['x', 'y'] as const).map((axis) => <CommitField key={axis} label={axis.toUpperCase()}
            type="number" value={String(exteriorWindow[axis])} isValid={size(0)}
            onCommit={(draft) => changeWindow({ [axis]: Number(draft) })} />)}
        </HStack>
        <HStack align="flex-start">
          {sideField('Wall', exteriorWindow.side, (side) => changeWindow({ side }))}
          <Field label="Size">
            <CompactSelect aria-label="Size" value={exteriorWindow.size} onChange={({ target }) =>
              changeWindow({ size: target.value as WindowSize })}>
              {['small', 'medium', 'large'].map((size) => <option key={size}>{size}</option>)}
            </CompactSelect>
          </Field>
        </HStack>
        <CommitField label="Sill height" type="number" value={String(exteriorWindow.bottom)}
          isValid={(draft) => draft.trim() !== '' && Number.isFinite(Number(draft)) && Number(draft) >= 0}
          onCommit={(bottom) => changeWindow({ bottom: Number(bottom) })} />
        {problems}
      </InspectorShell>
    );
  }

  const exteriorDoor = selection?.kind === 'door' ? massing?.doors?.find(({ id }) => id === selectedId) : undefined;
  if (massing && exteriorDoor) {
    const changeDoor = (changes: Partial<typeof exteriorDoor>) =>
      changeMassing({ doors: massing.doors!.map((entry) => entry === exteriorDoor ? { ...exteriorDoor, ...changes } : entry) });
    return (
      <InspectorShell title="Exterior door" subtitle={`Door ${exteriorDoor.id}`} deleteLabel="Delete door" onDelete={removeSelected}>
        <HStack align="flex-start">
          {(['x', 'y'] as const).map((axis) => <CommitField key={axis} label={axis.toUpperCase()}
            type="number" value={String(exteriorDoor[axis])} isValid={size(0)}
            onCommit={(value) => changeDoor({ [axis]: Number(value) })} />)}
        </HStack>
        {sideField('Wall', exteriorDoor.side, (side) => changeDoor({ side }))}
        {problems}
      </InspectorShell>
    );
  }

  if (massing && selection?.kind === 'entrance') {
    const { entrance } = massing;
    const changeEntrance = (changes: Partial<typeof entrance>) => changeMassing({ entrance: { ...entrance, ...changes } });
    return (
      <InspectorShell title="Entrance" subtitle={`Door ${entrance.id}`}>
        <HStack align="flex-start">
          {(['x', 'y'] as const).map((axis) => <CommitField key={axis} label={axis.toUpperCase()}
            type="number" value={String(entrance[axis])} isValid={size(0)}
            onCommit={(value) => changeEntrance({ [axis]: Number(value) })} />)}
        </HStack>
        {sideField('Wall', entrance.side, (side) => changeEntrance({ side }))}
        {problems}
      </InspectorShell>
    );
  }

  const stockWallHeight = kit?.geometry.find(({ id }) => id === 'exterior_wall')?.sizeTiles[1];
  return (
    <InspectorShell title="Building" subtitle={building.id} footerActions={
      <Button size="xs" variant="outline" leftIcon={<FiRotateCw />} isDisabled={!!turnRefused} onClick={turn}
        title={turnRefused ?? 'Turn the building a quarter clockwise; the entrance moves to the middle of the south wall'}>
        Turn 90°
      </Button>
    }>
      <CommitField
        label="Name"
        value={building.name}
        isValid={(d) => !!d.trim()}
        onCommit={(name) => onChange({ ...building, name })}
      />
      <HStack align="flex-start">
        <Field label="Kit">
          <ResourceReferenceSelect
            type="building-kit"
            aria-label="Kit"
            value={building.kit}
            emptyLabel="Choose a kit…"
            onChange={(id) => onChange({ ...building, kit: id, roof: {} })}
          />
        </Field>
        {kit && (
          <Field label="Roof material">
            <CompactSelect
              aria-label="Roof material"
              value={building.roof.material ?? ''}
              onChange={(event) =>
                onChange({
                  ...building,
                  roof: { ...building.roof, material: event.target.value || undefined },
                })
              }
            >
              <option value="">Kit default</option>
              {kit.materials
                .filter(({ category }) => category === 'roof')
                .map(({ id }) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
            </CompactSelect>
          </Field>
        )}
      </HStack>
      <Field label="Tags">
        <TagsField label="Tags" value={building.tags ?? []} suggestions={tagSuggestions}
          onChange={(tags) => onChange({ ...building, tags: tags.length ? tags : undefined })} />
      </Field>
      {!massing && (
        <HStack align="flex-start">
          <CommitField
            label="Width"
            type="number"
            value={String(plan.width)}
            isValid={size(3)}
            onCommit={(width) => resizeTo(Number(width), plan.depth)}
          />
          <CommitField
            label="Depth"
            type="number"
            value={String(plan.depth)}
            isValid={size(5)}
            onCommit={(depth) => resizeTo(plan.width, Number(depth))}
          />
        </HStack>
      )}
      {massing ? <>
        <SectionLabel>{floorName(floor)} wall heights</SectionLabel>
        <CommitField label="Walls" type="number" value={String(plan.height ?? stockWallHeight ?? '')}
          isValid={positive} onCommit={(height) => changePlan({ height: Number(height) })} />
        {kit && <>
          <SectionLabel>Features</SectionLabel>
          {(massing.features ?? []).map((feature) => {
            const module = kit.appearance.modules.find(({ id }) => id === feature.module);
            const selected = selection?.kind === 'feature' && selection.id === feature.id;
            const kitDocument = kits.find(({ id }) => id === building.kit);
            return (
              <VStack key={feature.id} align="stretch" spacing={1} aria-label={`Feature ${feature.id}`}>
                <HStack justify="space-between" spacing={1}>
                  {module && kitDocument ? (
                    <Button
                      size="xs"
                      variant="link"
                      color="editorText"
                      rightIcon={<FiExternalLink />}
                      minW={0}
                      title={`Open ${module.name} in ${kitDocument.name}`}
                      onClick={() => useWorkspaceStore.getState().openLink(
                        kitPartDocument(kitDocument, { view: 'module', module: module.id }),
                      )}
                    >
                      <Text as="span" isTruncated>{module.name}</Text>
                    </Button>
                  ) : (
                    <Text fontSize="xs" color="editorMutedText" isTruncated>
                      {`${feature.module} (not in the kit)`}
                    </Text>
                  )}
                  <HStack spacing={1} flexShrink={0}>
                    <ToolbarToggleButton
                      label={`Select feature ${feature.id}`}
                      icon={<FiMousePointer />}
                      isActive={selected}
                      aria-pressed={selected}
                      onClick={() => onSelect({ kind: 'feature', id: feature.id })}
                    />
                    <DestructiveIconButton
                      label={`Remove feature ${feature.id}`}
                      onClick={() => {
                        changeMassing(withoutFeature(massing, feature.id));
                        if (selected) onSelect(null);
                      }}
                    />
                  </HStack>
                </HStack>
                <HStack align="flex-start">
                  {(['x', 'y'] as const).map((axis) => (
                    <CommitField
                      key={axis}
                      label={`${feature.id} ${axis.toUpperCase()}`}
                      type="number"
                      value={String(feature[axis])}
                      isValid={module && !standsOnTiles(module) ? (draft) => draft.trim() !== '' && Number(draft) >= 0 : size(0)}
                      onCommit={(value) => module && changeMassing(stampFeature(massing, module, { ...feature, [axis]: Number(value) }))}
                    />
                  ))}
                </HStack>
              </VStack>
            );
          })}
          {kit.appearance.modules.length > 0 && (
            <AddFeatureButton kit={kit} massing={massing} onAdd={({ id, massing: placed }) => {
              changeMassing(placed);
              onSelect({ kind: 'feature', id });
            }} />
          )}
        </>}
        {/* A floor made of one area has nothing to set apart from the walls above. */}
        {plan.footprint && plan.footprint.length > 1 && plan.footprint.map((area, index) => <CommitField
          key={`${area.x},${area.y},${index}`}
          label={`${area.width} × ${area.depth} at ${area.x}, ${area.y}`} type="number"
          placeholder={String(plan.height ?? stockWallHeight ?? '')} value={area.height?.toString() ?? ''} isValid={(draft) => !draft.trim() || positive(draft)}
          onCommit={(height) => changePlan({ footprint: plan.footprint!.map((area, i) => i === index
            ? { ...area, height: height.trim() ? Number(height) : undefined } : area) })} />)}
      </> : kit?.geometry.some(({ id }) => id === 'exterior_wall') && southEntrance(building) &&
        <Button size="xs" variant="outline" alignSelf="start" onClick={startExterior}>Add exterior massing</Button>}
      {problems}
    </InspectorShell>
  );
}
