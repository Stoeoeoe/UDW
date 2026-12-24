import { useMemo, type ReactNode } from 'react';
import { Box, Button, HStack, Table, Tbody, Td, Text, Th, Thead, Tr, VStack, Wrap, WrapItem } from '@chakra-ui/react';
import type { ObjectDefinition } from '../../../types/object';
import { createEditorResourceDocument } from '../../../lib/editorResourceTypes';
import { ResourceThumbnail } from '../../thumbnails/ResourceThumbnail';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type { BuildingKit, FurnishingRule, RoomKind } from '../../../types/building';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { appearanceSchema, initialKitAppearance, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import {
  kitPartDocument, kitPartName, ruleLabel, withoutRoomKind, withoutRoomRule, withRoomKind, withRoomRule, type KitPart,
} from '../../../lib/buildings/kitParts';
import { DetailPanel } from '../../common/DetailPanel';
import { DestructiveIconButton, InspectorSection } from '../../common/Fields';
import { EmptyScreen } from '../common/EmptyScreen';
import { KitGroupControls } from './KitGroupControls';
import { useAppearanceEditing } from './kitAppearanceEditing';
import { RoomRuleFields, TextField } from './KitRoomFields';
import { KitModulesEditor } from './KitModulesEditor';
import { KitPiecesEditor } from './KitPiecesEditor';

/** One part of a kit on the whole screen: pieces, modules, interior settings, room kinds or rules. */
export function KitPartEditor({ kitId, part }: { kitId: string; part: KitPart }) {
  const kit = useEditorStore((state) => state.buildingKits.find(({ id }) => id === kitId));
  if (!kit) return <Text p={6}>Kit not found.</Text>;
  if (!kitPartName(kit, part))
    return <EmptyScreen icon="🗂️" title="Removed from the kit" description="Undo brings it back." />;
  switch (part.view) {
    case 'pieces':
    case 'piece':
      return <KitPiecesEditor kit={kit} part={part} />;
    case 'modules':
    case 'module':
      return <KitModulesEditor kit={kit} part={part} />;
    case 'interior-settings':
      return <InteriorSettings kit={kit} />;
    case 'rooms':
      return <RoomKinds kit={kit} />;
    case 'room':
      return <RoomKindPart kit={kit} room={kit.roomKinds!.find(({ id }) => id === part.room)!} />;
    case 'room-rule': {
      const room = kit.roomKinds!.find(({ id }) => id === part.room)!;
      return <RoomRulePart kit={kit} room={room} rule={room.rules.find(({ id }) => id === part.rule)!} />;
    }
  }
}

/** Opens the part in its tab, named from the kit as it is now, after any edit just made. */
const open = (kit: BuildingKit, part: KitPart) => useWorkspaceStore.getState().openLink(
  kitPartDocument(useEditorStore.getState().buildingKits.find(({ id }) => id === kit.id)!, part));

/** Writes the kit's room kinds; every change is one step of the kit's history. */
function useRoomKinds(kit: BuildingKit) {
  const update = useEditorStore((state) => state.updateBuildingKit);
  return (roomKinds: RoomKind[]) => update(kit.id, { roomKinds });
}

function useObjectTags() {
  const objects = useEditorStore((state) => state.objects);
  return useMemo(() => [...new Set(objects.flatMap(({ tags }) => tags ?? []))].sort(), [objects]);
}

function InteriorSettings({ kit }: { kit: BuildingKit }) {
  const resolved = useResolvedKitsStore((state) => state.kits[kit.id]);
  const assets = resolved?.status === 'ready' ? resolved.kit : undefined;
  const appearance = useMemo(
    () => assets && (kit.appearance ? appearanceSchema.parse(kit.appearance) : initialKitAppearance(assets)),
    [assets, kit.appearance],
  );
  return (
    <DetailPanel>
      {resolved?.status === 'error' ? (
        <Text role="alert" color="editorDangerText">{resolved.error}</Text>
      ) : assets && appearance ? (
        <InteriorSettingsForm kit={kit} assets={assets} appearance={appearance} />
      ) : (
        <Text fontSize="xs" color="editorMutedText">Reading the kit…</Text>
      )}
    </DetailPanel>
  );
}

function InteriorSettingsForm({ kit, assets, appearance }: {
  kit: BuildingKit; assets: ArchitectureKit; appearance: KitAppearance;
}) {
  const update = useEditorStore((state) => state.updateBuildingKit);
  const { error, change } = useAppearanceEditing(appearance, (next) => update(kit.id, { appearance: next }));
  return (
    <VStack align="stretch" spacing={4} maxW="2xl">
      {error && <Text role="alert" color="editorDangerText" fontSize="xs">{error}</Text>}
      <KitGroupControls kit={assets} appearance={appearance} change={change} groups={['interior']} />
    </VStack>
  );
}

/** The project's objects carrying the tag, the ones a rule chooses from. */
function useTaggedObjects(tag: string) {
  const objects = useEditorStore((state) => state.objects);
  return useMemo(() => objects.filter(({ tags }) => tags?.includes(tag)).sort((a, b) => a.name.localeCompare(b.name)),
    [objects, tag]);
}

const openObject = (object: ObjectDefinition) => useWorkspaceStore.getState().openLink(
  createEditorResourceDocument({ type: 'object', id: object.id, name: object.name }));

/** Every object a rule may place, each opening its object resource. */
function TaggedObjects({ tag }: { tag: string }) {
  const objects = useTaggedObjects(tag);
  if (!objects.length) return <Text color="editorDangerText" fontSize="sm">No object is tagged {tag}, so the rule places nothing.</Text>;
  return (
    <Wrap spacing={2.5}>
      {objects.map((object) => (
        <WrapItem key={object.id}>
          <Button variant="outline" h="auto" p={2} onClick={() => openObject(object)} title={`Open ${object.name}`}>
            <VStack spacing={1}>
              <ResourceThumbnail type="object" id={object.id} size={96} />
              <Text fontSize="xs" fontWeight="semibold">{object.name}</Text>
            </VStack>
          </Button>
        </WrapItem>
      ))}
    </Wrap>
  );
}

/** A few of the objects a rule may place, small, with how many more there are. */
function ObjectStrip({ tag }: { tag: string }) {
  const objects = useTaggedObjects(tag);
  if (!objects.length) return <Text as="span" color="editorDangerText">none</Text>;
  return (
    <HStack spacing={1}>
      {objects.slice(0, 4).map((object) => <Box key={object.id} title={object.name}><ResourceThumbnail type="object" id={object.id} size={32} /></Box>)}
      {objects.length > 4 && <Text as="span" fontSize="xs">+{objects.length - 4}</Text>}
    </HStack>
  );
}

/** A table whose rows open the part they show. */
function PartTable({ columns, rows }: {
  columns: string[];
  rows: { key: string; label: string; cells: ReactNode[]; onOpen: () => void; onRemove: () => void; removeLabel: string }[];
}) {
  return (
    <Table size="sm" variant="simple">
      <Thead>
        <Tr>
          {columns.map((column) => <Th key={column}>{column}</Th>)}
          <Th w="1%" />
        </Tr>
      </Thead>
      <Tbody>
        {rows.map((row) => (
          <Tr key={row.key} cursor="pointer" _hover={{ bg: 'editorHoverBg' }} onClick={row.onOpen}>
            <Td>
              <Button variant="link" size="sm" color="editorText" onClick={(event) => {
                event.stopPropagation();
                row.onOpen();
              }}>{row.label}</Button>
            </Td>
            {row.cells.map((cell, index) => <Td key={index} color="editorMutedText">{cell}</Td>)}
            <Td>
              <DestructiveIconButton label={row.removeLabel} onClick={(event) => {
                event.stopPropagation();
                row.onRemove();
              }} />
            </Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}

function RoomKinds({ kit }: { kit: BuildingKit }) {
  const kinds = kit.roomKinds ?? [];
  const write = useRoomKinds(kit);
  const add = () => {
    const { kinds: next, room } = withRoomKind(kinds);
    write(next);
    open(kit, { view: 'room', room: room.id });
  };
  return (
    <DetailPanel>
      <VStack align="stretch" spacing={4}>
        <HStack justify="space-between">
          <Text color="editorMutedText" fontSize="sm">
            {kinds.length ? `${kinds.length} room kind${kinds.length === 1 ? '' : 's'}` : 'No room kinds yet.'}
          </Text>
          <Button size="sm" onClick={add}>Add room kind</Button>
        </HStack>
        {kinds.length > 0 && (
          <PartTable columns={['Room kind', 'Rules', 'Furnished with']} rows={kinds.map((room) => ({
            key: room.id,
            label: room.name,
            cells: [room.rules.length, room.rules.map(ruleLabel).join(', ') || '—'],
            onOpen: () => open(kit, { view: 'room', room: room.id }),
            onRemove: () => write(withoutRoomKind(kinds, room.id)),
            removeLabel: `Remove ${room.name}`,
          }))} />
        )}
      </VStack>
    </DetailPanel>
  );
}

function RoomKindPart({ kit, room }: { kit: BuildingKit; room: RoomKind }) {
  const kinds = kit.roomKinds!;
  const write = useRoomKinds(kit);
  const tags = useObjectTags();
  const change = (updates: Partial<RoomKind>) => write(kinds.map((kind) => kind.id === room.id ? { ...kind, ...updates } : kind));
  const add = () => {
    const { kinds: next, rule } = withRoomRule(kinds, room.id, tags[0] ?? 'furniture');
    write(next);
    open(kit, { view: 'room-rule', room: room.id, rule: rule.id });
  };
  return (
    <DetailPanel>
      <VStack align="stretch" spacing={6}>
        <HStack align="end" maxW="md">
          <TextField label="Name" value={room.name} onCommit={(name) => change({ name })} />
          <Text fontSize="xs" color="editorMutedText" pb={2}>{room.id}</Text>
        </HStack>
        <InspectorSection title="Furnishing rules">
          <Text color="editorMutedText" fontSize="xs">Applied in order; earlier rules take their places first.</Text>
          {room.rules.length > 0 && (
            <PartTable columns={['Places', 'Objects', 'Per tiles', 'Per wall tiles', 'Max per floor', 'Max per building', 'Only in', 'Near', 'Spread']}
              rows={room.rules.map((rule) => ({
                key: rule.id,
                label: ruleLabel(rule),
                cells: [<ObjectStrip key="objects" tag={rule.tag} />, rule.perTiles ?? '—', rule.perWall ?? '—',
                  rule.maxPerFloor ?? '—', rule.maxPerBuilding ?? '—', rule.onlyIn ?? '—', rule.near ?? '—', rule.spread ? 'Yes' : '—'],
                onOpen: () => open(kit, { view: 'room-rule', room: room.id, rule: rule.id }),
                onRemove: () => write(withoutRoomRule(kinds, room.id, rule.id)),
                removeLabel: `Remove ${ruleLabel(rule)}`,
              }))} />
          )}
          <Button size="sm" alignSelf="start" onClick={add}>Add rule</Button>
        </InspectorSection>
        <Button size="sm" variant="ghost" colorScheme="red" alignSelf="start"
          onClick={() => write(withoutRoomKind(kinds, room.id))}>
          Remove room kind
        </Button>
      </VStack>
    </DetailPanel>
  );
}

function RoomRulePart({ kit, room, rule }: { kit: BuildingKit; room: RoomKind; rule: FurnishingRule }) {
  const kinds = kit.roomKinds!;
  const write = useRoomKinds(kit);
  const change = (updates: Partial<FurnishingRule>) => write(kinds.map((kind) => kind.id !== room.id ? kind
    : { ...kind, rules: kind.rules.map((entry) => entry.id === rule.id ? { ...entry, ...updates } : entry) }));
  return (
    <DetailPanel>
      <VStack align="stretch" spacing={6} maxW="2xl">
        <Button variant="link" size="sm" alignSelf="start" onClick={() => open(kit, { view: 'room', room: room.id })}>
          {room.name}
        </Button>
        <RoomRuleFields kitId={kit.id} rule={rule} onChange={change} />
        <InspectorSection title={`Objects tagged ${rule.tag}`}>
          <TaggedObjects tag={rule.tag} />
        </InspectorSection>
        <Button size="sm" variant="ghost" colorScheme="red" alignSelf="start"
          onClick={() => write(withoutRoomRule(kinds, room.id, rule.id))}>
          Remove rule
        </Button>
      </VStack>
    </DetailPanel>
  );
}
