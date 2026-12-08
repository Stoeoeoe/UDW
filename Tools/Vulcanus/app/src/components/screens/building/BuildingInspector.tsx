import { useState } from 'react';
import { FiRotateCw } from 'react-icons/fi';
import { Button, HStack, Text, VStack, useToast } from '@chakra-ui/react';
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
import { floorName, floorPlan, southEntrance, withFloor } from '../../../lib/buildings/plan';
import { ROOF_CHOICES, roofChoice, roofFromChoice, withoutMassingItem } from '../../../lib/buildings/massingEdit';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { PlanIssue } from '../../../lib/buildings/validate';
import { openingRefusal, resize, turnBuilding, turnRefusal } from '../../../lib/buildings/edit';
import { LOCAL_ID_PATTERN } from '../../../lib/resourceIds';
import { InspectorShell } from '../../common/InspectorShell';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import type { PlanSelection } from './PlanCanvas';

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

  const resizeTo = (width: number, depth: number) => {
    if (building.massing) {
      onChange({ ...building, width, depth });
      return;
    }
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
    // Start from a block two-thirds as wide and half as deep as the plan.
    const width = Math.max(2, Math.floor(building.width * 2 / 3));
    const depth = Math.max(2, Math.floor(building.depth / 2));
    onChange({ ...building, massing: {
      blocks: [{ id: 'main', x: 0, y: 0, width, depth, storeys: building.floors.length,
        roof: { kind: 'gable', ridge: 'x', rise: 1 } }],
      entrance: { id: door.id, x: Math.floor((door.x + 0.5) * width / building.width), y: depth - 1, side: 'south' },
    }, floors: building.floors.map((level) => ({ ...level, footprint: [{ x: 0, y: 0, width: building.width, depth: building.depth }] })) });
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
              Number(match[2]) >= block.width && block.x + Number(match[2]) <= building.width;
          }} onCommit={(draft) => {
            const [min, max] = draft.split(/[-–]/).map(Number);
            changeBlock({ widthRange: draft.trim() ? [min, max] : undefined });
          }} />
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
          <CompactSelect
            aria-label="Kit"
            value={building.kit}
            onChange={(event) =>
              onChange({ ...building, kit: event.target.value, roof: {} })
            }
          >
            <option value="">Choose a kit…</option>
            {kits.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </CompactSelect>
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
      <HStack align="flex-start">
        <CommitField
          label="Width"
          type="number"
          value={String(building.width)}
          isValid={size(3)}
          onCommit={(width) => resizeTo(Number(width), building.depth)}
        />
        <CommitField
          label="Depth"
          type="number"
          value={String(building.depth)}
          isValid={size(5)}
          onCommit={(depth) => resizeTo(building.width, Number(depth))}
        />
      </HStack>
      {massing ? <>
        <SectionLabel>{floorName(floor)} wall heights</SectionLabel>
        <CommitField label="Walls" type="number" value={String(plan.height ?? stockWallHeight ?? '')}
          isValid={positive} onCommit={(height) => changePlan({ height: Number(height) })} />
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
