import type { BuildingKit, FurnishingRule, RoomKind } from '../../types/building';
import type { WorkspaceDocument } from '../../types/workspace';
import { getEditorResourceSaveUnitId } from '../editorResourceTypes';
import type { BuildingKitSlice } from '../../store/slices/buildingKitSlice';
import { useResolvedKitsStore, type ResolvedKitState } from '../../store/useResolvedKitsStore';
import { appearanceSchema, defaultKitAppearance, initialKitAppearance } from './kitAppearance';

/**
 * A part of a kit that opens in its own tab: pieces, modules, interior settings, room kinds, or furnishing rules.
 * Kit-owned parts are saved, undone and redone with the kit; pieces come from the kit's shared manifest.
 */
export type KitPart =
  | { view: 'pieces' }
  | { view: 'piece'; piece: string }
  | { view: 'modules' }
  | { view: 'module'; module: string }
  | { view: 'interior-settings' }
  | { view: 'rooms' }
  | { view: 'room'; room: string }
  | { view: 'room-rule'; room: string; rule: string };

type KitPartDocument = Extract<WorkspaceDocument, { kind: 'kit-part' }>;

export function kitDocumentChanged(
  document: Extract<WorkspaceDocument, { kind: 'building-kit' | 'kit-part' }>,
  { buildingKits, savedBuildingKits }: Pick<BuildingKitSlice, 'buildingKits' | 'savedBuildingKits'>,
): boolean {
  const current = buildingKits.find(({ id }) => id === document.kitId);
  const saved = savedBuildingKits[document.kitId];
  if (current === saved) return false;
  const appearanceChanged = current?.appearance !== saved?.appearance;

  function appearance(kit: BuildingKit) {
    if (kit.appearance) return appearanceSchema.parse(kit.appearance);
    const { kits, sources } = useResolvedKitsStore.getState();
    const resolved = kits[kit.id];
    return resolved?.status === 'ready' && sources[kit.id] === kit.source
      ? initialKitAppearance(resolved.kit)
      : defaultKitAppearance;
  }

  function content(kit: BuildingKit | undefined) {
    if (!kit) return undefined;
    if (document.kind === 'building-kit') {
      const { appearance: authored, roomKinds, ...fields } = kit;
      if (!appearanceChanged) return fields;
      const { interior, modules, ...exterior } = appearance(kit);
      return { ...fields, exterior };
    }
    const { part } = document;
    if (part.view === 'pieces' || part.view === 'piece') return undefined;
    if (part.view === 'modules') return kit.appearance?.modules ?? [];
    if (part.view === 'module') return kit.appearance?.modules?.find(({ id }) => id === part.module);
    if (part.view === 'interior-settings') return appearanceChanged ? appearance(kit).interior : undefined;
    if (part.view === 'rooms') return kit.roomKinds ?? [];
    const room = kit.roomKinds?.find(({ id }) => id === part.room);
    return part.view === 'room' ? room : room?.rules.find(({ id }) => id === part.rule);
  }

  return JSON.stringify(content(current)) !== JSON.stringify(content(saved));
}

/** A key naming the part within its kit, unique among the kit's parts. */
export function kitPartKey(part: KitPart): string {
  switch (part.view) {
    case 'pieces':
      return part.view;
    case 'piece':
      return `piece:${part.piece}`;
    case 'modules':
      return part.view;
    case 'module':
      return `module:${part.module}`;
    case 'interior-settings':
    case 'rooms':
      return part.view;
    case 'room':
      return `room:${part.room}`;
    case 'room-rule':
      return `room:${part.room}:${part.rule}`;
  }
}

/** The part a key names; undefined for a key no part has. */
export function parseKitPartKey(key: string): KitPart | undefined {
  if (key === 'pieces') return { view: 'pieces' };
  const piece = /^piece:([a-z0-9_]+)$/.exec(key);
  if (piece) return { view: 'piece', piece: piece[1] };
  if (key === 'modules') return { view: 'modules' };
  const module = /^module:([a-z0-9_-]+)$/.exec(key);
  if (module) return { view: 'module', module: module[1] };
  if (key === 'interior-settings' || key === 'rooms') return { view: key };
  const [prefix, room, rule, ...rest] = key.split(':');
  if (prefix !== 'room' || !room || rest.length) return undefined;
  return rule ? { view: 'room-rule', room, rule } : { view: 'room', room };
}

export const kitPartTabId = (kitId: string, part: KitPart) => `kit-part:${kitId}:${kitPartKey(part)}`;

/** What a rule places, as a short name: its tag and how many. */
export function ruleLabel(rule: FurnishingRule): string {
  const [fewest, most] = rule.count;
  return `${rule.tag} ×${fewest === most ? fewest : `${fewest}–${most}`}`;
}

/** The part's name on its own, live from the kit; undefined when the part is gone. */
export function kitPartName(kit: BuildingKit, part: KitPart): string | undefined {
  if (part.view === 'pieces') return 'Pieces';
  if (part.view === 'piece') {
    const resolved = useResolvedKitsStore.getState().kits[kit.id];
    if (resolved?.status === 'ready') {
      return resolved.kit.geometry.some(({ id }) => id === part.piece) ? part.piece : undefined;
    }
    return part.piece;
  }
  if (part.view === 'modules') return 'Modules';
  if (part.view === 'module') return kit.appearance?.modules?.find(({ id }) => id === part.module)?.name;
  if (part.view === 'interior-settings') return 'Interior settings';
  if (part.view === 'rooms') return 'Rooms';
  const room = kit.roomKinds?.find(({ id }) => id === part.room);
  if (!room) return undefined;
  if (part.view === 'room') return room.name;
  const rule = room.rules.find(({ id }) => id === part.rule);
  return rule && `${room.name} › ${ruleLabel(rule)}`;
}

export function kitPartDocument(kit: BuildingKit, part: KitPart): KitPartDocument {
  const name = kitPartName(kit, part) ?? kitPartKey(part);
  return { kind: 'kit-part', kitId: kit.id, part, label: `${kit.name} › ${name}`,
    saveUnitId: getEditorResourceSaveUnitId('building-kit', kit.id) };
}

/** A kit part and the parts below it; without a document it only groups them. */
export interface KitPartNode {
  id: string;
  label: string;
  document?: KitPartDocument;
  children?: KitPartNode[];
}

/** The kit's parts for the content browser: Interior, holding its settings and the room kinds with their rules. */
export function kitPartNodes(kit: BuildingKit, resolved?: ResolvedKitState): KitPartNode[] {
  const node = (part: KitPart, label: string, children?: KitPartNode[]): KitPartNode => ({
    id: kitPartTabId(kit.id, part), label, document: kitPartDocument(kit, part),
    ...(children?.length ? { children } : {}),
  });
  const rooms = (kit.roomKinds ?? []).map((room) => node({ view: 'room', room: room.id }, room.name,
    room.rules.map((rule) => node({ view: 'room-rule', room: room.id, rule: rule.id }, ruleLabel(rule)))));
  const geometry = resolved?.status === 'ready' ? resolved.kit.geometry : [];
  return [
    {
      id: `kit-part:${kit.id}:interior`, label: 'Interior',
      children: [node({ view: 'interior-settings' }, 'Settings'), node({ view: 'rooms' }, 'Rooms', rooms)],
    },
    node({ view: 'modules' }, 'Modules', (kit.appearance?.modules ?? []).map(({ id, name }) =>
      node({ view: 'module', module: id }, name))),
    node({ view: 'pieces' }, 'Pieces', geometry.map(({ id }) => node({ view: 'piece', piece: id }, id))),
  ];
}

/** The first of `base`, `base-2`, `base-3`… not in `taken`. */
export function freeId(base: string, taken: string[]) {
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

/** The kit's room kinds with a new, empty one added last, and that room kind. */
export function withRoomKind(kinds: RoomKind[]): { kinds: RoomKind[]; room: RoomKind } {
  const room: RoomKind = { id: freeId('room', kinds.map(({ id }) => id)), name: 'Room', rules: [] };
  return { kinds: [...kinds, room], room };
}

/** The kit's room kinds with a new rule added to the room kind, and that rule. */
export function withRoomRule(kinds: RoomKind[], roomId: string, tag: string): { kinds: RoomKind[]; rule: FurnishingRule } {
  const room = kinds.find(({ id }) => id === roomId);
  if (!room) throw new Error(`The kit has no room kind ${roomId}.`);
  const rule: FurnishingRule = { id: freeId('rule', room.rules.map(({ id }) => id)), tag, count: [1, 1] };
  return { kinds: kinds.map((kind) => kind === room ? { ...room, rules: [...room.rules, rule] } : kind), rule };
}

export function withoutRoomKind(kinds: RoomKind[], roomId: string): RoomKind[] {
  return kinds.filter(({ id }) => id !== roomId);
}

export function withoutRoomRule(kinds: RoomKind[], roomId: string, ruleId: string): RoomKind[] {
  return kinds.map((kind) => kind.id === roomId ? { ...kind, rules: kind.rules.filter(({ id }) => id !== ruleId) } : kind);
}
