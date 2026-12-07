import { useState } from 'react';
import { Button, Checkbox, HStack, Text, VStack } from '@chakra-ui/react';
import type {
  Building,
  BuildingMassing,
  BuildingKit,
  BuildingOpening,
  BuildingRoofKind,
  BlockRoof,
  BuildingBlock,
  BuildingWing,
  CompassSide,
  WindowSize,
} from '../../../types/building';
import { floorName, floorPlan, southEntrance, wingWindowCell, withFloor } from '../../../lib/buildings/plan';
import { entranceColumn, exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import { exteriorTiles } from '../../../lib/buildings/exterior';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { PlanIssue } from '../../../lib/buildings/validate';
import { openingRefusal, resize } from '../../../lib/buildings/edit';
import { LOCAL_ID_PATTERN } from '../../../lib/resourceIds';
import { InspectorShell } from '../../common/InspectorShell';
import { CompactInput, CompactSelect, Field, ReadOnlyIdField } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import type { PlanSelection } from './PlanCanvas';

/** A text field that commits on blur, and only a valid value; an invalid one goes back to the current value. */
function CommitField({
  label,
  value,
  isValid,
  onCommit,
  type = 'text',
}: {
  label: string;
  value: string;
  isValid: (draft: string) => boolean;
  onCommit: (value: string) => void;
  type?: string;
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

const ROOF_KINDS: { kind: BuildingRoofKind; label: string }[] = [
  { kind: 'side-gable', label: 'Side gable' },
  { kind: 'front-gable', label: 'Front gable' },
  { kind: 'cross-gable', label: 'Cross gable (over the entrance room)' },
  { kind: 'flat', label: 'Flat with parapet' },
];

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
  const [windowId, selectWindow] = useState('');
  const plan = floorPlan(building, floor);
  const changePlan = (changes: Partial<typeof plan>) =>
    onChange(withFloor(building, floor, { ...plan, ...changes }));
  const room =
    selection?.kind === 'room' ? plan.rooms.find((r) => r.id === selection.id) : undefined;
  const opening =
    selection?.kind === 'opening' ? plan.openings.find((o) => o.id === selection.id) : undefined;
  const chimney = selection?.kind === 'chimney' ? building.chimney : undefined;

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
  const windows = massing?.windows ?? [];
  const selectedWindow = windows.find(({ id }) => id === windowId);
  const updateWindows = (windows: NonNullable<BuildingMassing['windows']>) => {
    onChange({ ...building, massing: { ...building.massing!, windows } });
  };
  const changeWindow = (changes: Partial<NonNullable<BuildingMassing['windows']>[number]>) => {
    updateWindows(windows.map((window) => window.id === windowId ? { ...window, ...changes } : window));
  };
  const startExterior = () => {
    const door = southEntrance(building)!;
    const bounds = exteriorFootprint(building);
    const roof: BlockRoof = building.roof.kind === 'flat' ? { kind: 'flat' } :
      { kind: 'gable', ridge: building.roof.kind === 'side-gable' ? 'x' : 'y', rise: 1 };
    onChange({ ...building, massing: {
      blocks: [{ id: 'main', x: 0, y: 0, ...bounds, storeys: building.floors.length, roof }],
      entrance: { id: door.id, x: entranceColumn(building)!, y: bounds.depth - 1, side: 'south' },
    }, floors: building.floors.map((level) => ({ ...level, footprint: [{ x: 0, y: 0, width: building.width, depth: building.depth }] })) });
  };
  const changeBlock = (id: string, changes: Partial<BuildingBlock>) => {
    if (!massing) return;
    onChange({ ...building, massing: { ...massing, blocks: massing.blocks.map((block) =>
      block.id === id ? { ...block, ...changes } : block) } });
  };
  const { wing } = building;
  const changeWing = (changes: Partial<BuildingWing>) => {
    if (!wing) return;
    const next = { ...wing, ...changes };
    const ground = floorPlan(building, 0);
    const openings = ground.openings.map((opening) =>
      wingWindowCell(ground, opening.x, opening.y) ? { ...opening, y: next.offset + next.span - 1 } : opening);
    if (openings.some((opening, index) =>
      wingWindowCell(ground, ground.openings[index].x, ground.openings[index].y) &&
      !wingWindowCell({ width: building.width, wing: next }, opening.x, opening.y))) return;
    onChange(withFloor({ ...building, wing: next }, 0, { ...ground, openings }));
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
                {kind}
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
        <Field label="Cell">
          <ReadOnlyIdField value={`(${opening.x}, ${opening.y})`} />
        </Field>
        {problems}
      </InspectorShell>
    );
  }

  if (chimney) {
    return (
      <InspectorShell
        title="Chimney"
        subtitle={`Column ${chimney.column}`}
        onDelete={() => {
          onChange({ ...building, chimney: undefined });
          onSelect(null);
        }}
        deleteLabel="Remove chimney"
      >
        <Text fontSize="sm" color="editorMutedText">
          Choose the Chimney tool and click another column to move it.
        </Text>
        {problems}
      </InspectorShell>
    );
  }

  return (
    <InspectorShell title="Building" subtitle={building.id}>
      <CommitField
        label="Name"
        value={building.name}
        isValid={(d) => !!d.trim()}
        onCommit={(name) => onChange({ ...building, name })}
      />
      <Field label="Kit">
        <CompactSelect
          aria-label="Kit"
          value={building.kit}
          onChange={(event) =>
            onChange({ ...building, kit: event.target.value, roof: { kind: building.roof.kind } })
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
        <SectionLabel>{floorName(floor)}</SectionLabel>
        <CommitField label="Wall height" type="number" value={String(plan.height ?? kit?.geometry.find(({ id }) => id === 'exterior_wall')?.sizeTiles[1] ?? '')}
          isValid={positive} onCommit={(height) => changePlan({ height: Number(height) })} />
        {plan.footprint?.map((area, index) => <CommitField key={`${area.x},${area.y},${index}`}
          label={`Height at (${area.x}, ${area.y}) · ${area.width} × ${area.depth}`} type="number"
          value={area.height?.toString() ?? ''} isValid={(draft) => !draft.trim() || positive(draft)}
          onCommit={(height) => changePlan({ footprint: plan.footprint!.map((area, i) => i === index
            ? { ...area, height: height.trim() ? Number(height) : undefined } : area) })} />)}
        <SectionLabel>Massing</SectionLabel>
        <HStack align="flex-start">
          {(['x', 'y'] as const).map((axis) => <CommitField key={axis} label={`Entrance ${axis.toUpperCase()}`}
            type="number" value={String(massing.entrance[axis])} isValid={size(0)}
            onCommit={(value) => onChange({ ...building, massing: { ...massing, entrance: { ...massing.entrance, [axis]: Number(value) } } })} />)}
          <Field label="Entrance side">
            <CompactSelect aria-label="Entrance side" value={massing.entrance.side} onChange={({ target }) =>
              onChange({ ...building, massing: { ...massing, entrance: { ...massing.entrance, side: target.value as CompassSide } } })}>
              {['north', 'south', 'east', 'west'].map((side) => <option key={side}>{side}</option>)}
            </CompactSelect>
          </Field>
        </HStack>
        {massing.blocks.map((block) => <VStack key={block.id} align="stretch" spacing={1}>
          <HStack justify="space-between">
            <Text fontSize="sm">{block.id}</Text>
            <Button size="xs" variant="ghost" isDisabled={massing.blocks.length === 1}
              aria-label={`Remove block ${block.id}`}
              onClick={() => onChange({ ...building, massing: { ...massing, blocks: massing.blocks.filter(({ id }) => id !== block.id) } })}>
              Remove
            </Button>
          </HStack>
          {([['x', 'y'], ['width', 'depth']] as const).map((pair) => <HStack key={pair[0]} align="flex-start">
            {pair.map((field) => <CommitField key={field}
              label={`${block.id} ${field}`} type="number" value={String(block[field])}
              isValid={size(field === 'x' || field === 'y' ? 0 : 1)}
              onCommit={(value) => changeBlock(block.id, { [field]: Number(value) })} />)}
          </HStack>)}
          <HStack align="flex-start">
            <CommitField label={`${block.id} storeys`} type="number" value={String(block.storeys)}
              isValid={size(1)} onCommit={(storeys) => changeBlock(block.id, { storeys: Number(storeys) })} />
            <CommitField label={`${block.id} height`} type="number" value={block.height?.toString() ?? ''}
              isValid={(draft) => !draft.trim() || positive(draft)}
              onCommit={(height) => changeBlock(block.id, { height: height.trim() ? Number(height) : undefined })} />
          </HStack>
          <Field label="Roof profile">
            <CompactSelect aria-label={`${block.id} roof profile`}
              value={block.roof.kind === 'gable' ? `gable-${block.roof.ridge}` : block.roof.kind} onChange={({ target }) => {
                const rise = block.roof.kind === 'flat' ? 1 : block.roof.rise;
                const roofs: Record<string, BlockRoof> = { flat: { kind: 'flat' }, hip: { kind: 'hip', rise },
                  'gable-x': { kind: 'gable', ridge: 'x', rise }, 'gable-y': { kind: 'gable', ridge: 'y', rise } };
                changeBlock(block.id, { roof: roofs[target.value] });
              }}>
              <option value="flat">Flat</option>
              <option value="gable-y">Gable running north–south</option>
              <option value="gable-x">Gable running east–west</option>
              <option value="hip">Hip</option>
            </CompactSelect>
          </Field>
          {block.roof.kind !== 'flat' && <CommitField label={`${block.id} roof rise`} type="number" value={String(block.roof.rise)}
            isValid={positive} onCommit={(rise) => changeBlock(block.id, { roof: { ...block.roof, rise: Number(rise) } as BlockRoof })} />}
          <CommitField label={`${block.id} archetype width range`} value={block.widthRange?.join('–') ?? ''}
            isValid={(draft) => {
              if (!draft.trim()) return true;
              const match = /^(\d+)\s*[-–]\s*(\d+)$/.exec(draft.trim());
              return !!match && Number(match[1]) > 0 && Number(match[1]) <= block.width &&
                Number(match[2]) >= block.width && block.x + Number(match[2]) <= building.width;
            }} onCommit={(draft) => {
              const [min, max] = draft.split(/[-–]/).map(Number);
              changeBlock(block.id, { widthRange: draft.trim() ? [min, max] : undefined });
            }} />
        </VStack>)}
        <Button size="xs" variant="outline" alignSelf="start" onClick={() => {
          const main = massing.blocks[0];
          let index = massing.blocks.length + 1;
          while (massing.blocks.some(({ id }) => id === `block-${index}`)) index++;
          onChange({ ...building, massing: { ...massing, blocks: [...massing.blocks, { ...main, id: `block-${index}` }] } });
        }}>Add block</Button>
        <Field label="Exterior windows">
          <CompactSelect aria-label="Exterior windows" value={windowId} onChange={({ target }) => selectWindow(target.value)}>
            <option value="">Select a window</option>
            {windows.map(({ id }) => <option key={id} value={id}>{id}</option>)}
          </CompactSelect>
        </Field>
        {selectedWindow && <>
          <HStack align="flex-start">
            {(['x', 'y'] as const).map((axis) => <CommitField key={axis} label={`Window ${axis.toUpperCase()}`}
              type="number" value={String(selectedWindow[axis])} isValid={size(0)}
              onCommit={(draft) => changeWindow({ [axis]: Number(draft) })} />)}
          </HStack>
          <HStack align="flex-start">
            <Field label="Side">
              <CompactSelect aria-label="Exterior window side" value={selectedWindow.side} onChange={({ target }) =>
                changeWindow({ side: target.value as typeof selectedWindow.side })}>
                {['north', 'south', 'east', 'west'].map((side) => <option key={side}>{side}</option>)}
              </CompactSelect>
            </Field>
            <Field label="Size">
              <CompactSelect aria-label="Exterior window size" value={selectedWindow.size} onChange={({ target }) =>
                changeWindow({ size: target.value as WindowSize })}>
                {['small', 'medium', 'large'].map((size) => <option key={size}>{size}</option>)}
              </CompactSelect>
            </Field>
          </HStack>
          <CommitField label="Window sill elevation" type="number" value={String(selectedWindow.bottom)}
            isValid={(draft) => draft.trim() !== '' && Number.isFinite(Number(draft)) && Number(draft) >= 0}
            onCommit={(bottom) => changeWindow({ bottom: Number(bottom) })} />
          <Button size="xs" variant="ghost" alignSelf="start" onClick={() => {
            updateWindows(windows.filter(({ id }) => id !== windowId));
            selectWindow('');
          }}>Remove exterior window</Button>
        </>}
        <Button size="xs" variant="outline" alignSelf="start" onClick={() => {
          const cells = exteriorTiles(massing);
          const cell = cells.find(({ x, y }) => !cells.some((other) => other.x === x && other.y === y + 1) &&
            (x !== massing.entrance.x || y !== massing.entrance.y) &&
            !windows.some((window) => window.x === x && window.y === y && window.side === 'south'));
          if (!cell) return;
          let index = windows.length + 1;
          while (windows.some(({ id }) => id === `window-${index}`)) index++;
          const id = `window-${index}`;
          updateWindows([...windows, { id, ...cell, side: 'south', size: 'medium', bottom: 1 }]);
          selectWindow(id);
        }}>Add exterior window</Button>
      </> : <>
      {kit?.geometry.some(({ id }) => id === 'exterior_wall') && southEntrance(building) &&
        !wing && !building.tower && !building.courtyards?.length && !building.chimney &&
        <Button size="xs" variant="outline" alignSelf="start" onClick={startExterior}>Author massing</Button>}
      <SectionLabel>East wing</SectionLabel>
      <Checkbox
        size="sm"
        isChecked={Boolean(wing)}
        isDisabled={!wing && !kit?.geometry.some(({ id }) => id === 'shed_roof')}
        onChange={({ target }) => {
          if (target.checked) {
            onChange({
              ...building,
              wing: { offset: 0, span: 3, projection: 4, passage: 1, room: 'Storage', floor: defaultFloor },
            });
          } else {
            const ground = floorPlan(building, 0);
            const openings = ground.openings.filter(({ x, y }) => !wingWindowCell(ground, x, y));
            if (openings.length < ground.openings.length && !confirm('Remove the wing and its windows?')) return;
            onChange(withFloor({ ...building, wing: undefined }, 0, { ...ground, openings }));
          }
        }}
      >
        Attach ground-floor wing
      </Checkbox>
      {wing && (
        <>
          <CommitField label="Wing room" value={wing.room} isValid={(draft) => !!draft.trim()}
            onCommit={(room) => changeWing({ room })} />
          <Field label="Wing floor">
            <CompactSelect aria-label="Wing floor" value={wing.floor}
              onChange={({ target }) => changeWing({ floor: target.value })}>
              {(kit?.floors.includes(wing.floor) ? kit.floors : [wing.floor, ...(kit?.floors ?? [])])
                .map((material) => <option key={material} value={material}>{material}</option>)}
            </CompactSelect>
          </Field>
          {([
            ['offset', 'Offset from north', 0], ['span', 'Length along wall', 3],
            ['projection', 'Projection from wall', 2], ['passage', 'Passage row from north', 1],
          ] as const).map(([field, label, min]) => (
            <CommitField key={field} label={label} type="number" value={String(wing[field])}
              isValid={size(min)} onCommit={(draft) => changeWing({ [field]: Number(draft) })} />
          ))}
        </>
      )}
      <Field label="Roof">
        <CompactSelect
          aria-label="Roof"
          value={building.roof.kind}
          onChange={(e) =>
            onChange({
              ...building,
              // A flat roof is finished in the wall material, so it drops any roof material.
              roof: e.target.value === 'flat'
                ? { kind: 'flat' }
                : { ...building.roof, kind: e.target.value as BuildingRoofKind },
            })
          }
        >
          {ROOF_KINDS.filter(
            // A 3D kit offers its own roof kinds; keep the current choice visible so its problem shows.
            ({ kind }) =>
              kind === building.roof.kind ||
              (kit ? (kit.appearance.roof.kinds as string[]).includes(kind) : kind !== 'flat'),
          ).map((entry) => (
            <option key={entry.kind} value={entry.kind}>
              {entry.label}
            </option>
          ))}
        </CompactSelect>
      </Field>
      <SectionLabel>Entrance tower</SectionLabel>
      <Checkbox size="sm" isChecked={!!building.tower}
        isDisabled={!building.tower && (building.roof.kind !== 'front-gable' || !kit?.geometry.some(({ id }) => id === 'hip_roof'))}
        onChange={({ target }) => onChange({
          ...building,
          tower: target.checked ? { width: 3, depth: 3, levels: 1 } : undefined,
        })}>
        Attach entrance tower
      </Checkbox>
      {building.tower && ([
        ['width', 'Tower width', 3], ['depth', 'Tower depth', 3], ['levels', 'Levels above nave', 1],
      ] as const).map(([field, label, min]) => (
        <CommitField key={field} label={label} type="number" value={String(building.tower![field])}
          isValid={(value) => size(min)(value) && (field !== 'levels' || Number(value) <= 3)}
          onCommit={(value) => onChange({ ...building, tower: { ...building.tower!, [field]: Number(value) } })} />
      ))}
      {kit && building.tower && (
        <>
          <Field label="Tower roof material">
            <CompactSelect aria-label="Tower roof material" value={building.tower.roofMaterial ?? ''}
              onChange={({ target }) => onChange({
                ...building, tower: { ...building.tower!, roofMaterial: target.value || undefined },
              })}>
              <option value="">Match nave</option>
              {kit.materials.filter(({ category }) => category === 'roof').map(({ id }) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </CompactSelect>
          </Field>
          <CommitField label="Tower roof pitch" type="number"
            value={building.tower.roofPitch?.toString() ?? ''}
            isValid={(value) => value.trim() === '' || Number(value) >= 0.25 && Number(value) <= 3}
            onCommit={(value) => onChange({
              ...building, tower: { ...building.tower!, roofPitch: value.trim() === '' ? undefined : Number(value) },
            })} />
        </>
      )}
      </>}
      {kit && (massing || building.roof.kind !== 'flat') && (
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
      {!massing && <Checkbox
        size="sm"
        isChecked={!!building.chimney}
        onChange={(e) =>
          onChange({
            ...building,
            chimney: e.target.checked ? { column: Math.floor(building.width / 2) } : undefined,
          })
        }
      >
        Chimney
      </Checkbox>}
      {problems}
    </InspectorShell>
  );
}
