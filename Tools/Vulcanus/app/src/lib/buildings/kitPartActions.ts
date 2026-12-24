import { useEditorStore } from '../../store/useEditorStore';
import type { WorkspaceDocument } from '../../types/workspace';
import { kitPartDocument, ruleLabel, withoutRoomKind, withoutRoomRule, withRoomKind, withRoomRule } from './kitParts';

/** What the row of a kit part can do: add a child part, returned to open, or remove the part. */
export interface KitPartActions {
  add?: { label: string; run: () => WorkspaceDocument };
  remove?: { label: string; run: () => void };
}

/** The row actions of a kit part; none for a document of another kind. Each edit is one step of the kit's history. */
export function kitPartActions(document: WorkspaceDocument | undefined): KitPartActions {
  if (document?.kind !== 'kit-part') return {};
  const { kitId, part } = document;
  const store = () => useEditorStore.getState();
  const kit = () => store().buildingKits.find(({ id }) => id === kitId)!;
  const write = (roomKinds: NonNullable<ReturnType<typeof kit>['roomKinds']>) => store().updateBuildingKit(kitId, { roomKinds });
  const kinds = () => kit().roomKinds ?? [];
  const firstTag = () => store().objects.flatMap(({ tags }) => tags ?? []).sort()[0] ?? 'furniture';
  switch (part.view) {
    case 'pieces':
    case 'piece':
    case 'modules':
    case 'module':
      return {};
    case 'interior-settings':
      return {};
    case 'rooms':
      return { add: { label: 'Add room kind', run: () => {
        const { kinds: next, room } = withRoomKind(kinds());
        write(next);
        return kitPartDocument(kit(), { view: 'room', room: room.id });
      } } };
    case 'room': {
      const name = kinds().find(({ id }) => id === part.room)?.name ?? part.room;
      return {
        add: { label: `Add rule to ${name}`, run: () => {
          const { kinds: next, rule } = withRoomRule(kinds(), part.room, firstTag());
          write(next);
          return kitPartDocument(kit(), { view: 'room-rule', room: part.room, rule: rule.id });
        } },
        remove: { label: `Remove ${name}`, run: () => write(withoutRoomKind(kinds(), part.room)) },
      };
    }
    case 'room-rule': {
      const rule = kinds().find(({ id }) => id === part.room)?.rules.find(({ id }) => id === part.rule);
      return { remove: { label: `Remove ${rule ? ruleLabel(rule) : part.rule}`,
        run: () => write(withoutRoomRule(kinds(), part.room, part.rule)) } };
    }
  }
}
