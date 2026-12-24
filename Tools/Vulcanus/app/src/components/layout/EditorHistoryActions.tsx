import { HStack, IconButton, Tooltip } from '@chakra-ui/react';
import { FiCornerUpLeft, FiCornerUpRight } from 'react-icons/fi';
import {
  runEditorHistoryCommand,
  useEditorHistory,
  useEditorStore,
  type EditorStore,
} from '../../store/useEditorStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useDocumentDraftHistory } from '../../store/useDocumentDraftHistory';
import { useTerrainStore } from '../../store/useTerrainStore';
import type { WorkspaceDocument } from '../../types/workspace';

function documentHistoryDepth(
  state: EditorStore,
  document: WorkspaceDocument | undefined,
  direction: 'past' | 'future',
): number {
  switch (document?.kind) {
    case 'object':
      return (
        (direction === 'past' ? state.objectPast : state.objectFuture)[document.objectId]?.length ??
        0
      );
    case 'quest':
      return (
        (direction === 'past' ? state.questPast : state.questFuture)[document.questId]?.length ?? 0
      );
    case 'shop':
      return (
        (direction === 'past' ? state.shopPast : state.shopFuture)[document.shopId]?.length ?? 0
      );
    case 'material':
      return (
        (direction === 'past' ? state.materialPast : state.materialFuture)[document.materialId]?.length ?? 0
      );
    case 'building-kit':
    case 'kit-part':
      return (
        (direction === 'past' ? state.buildingKitPast : state.buildingKitFuture)[document.kitId]
          ?.length ?? 0
      );
    case 'building':
      return (
        (direction === 'past' ? state.buildingPast : state.buildingFuture)[document.buildingId]
          ?.length ?? 0
      );
    case 'routine':
      return (
        (direction === 'past' ? state.routinePast : state.routineFuture)[document.routineId]
          ?.length ?? 0
      );
    case 'cutscene':
      return (
        (direction === 'past' ? state.cutscenePast : state.cutsceneFuture)[document.cutsceneId]
          ?.length ?? 0
      );
    case 'dialogue':
      return (
        (direction === 'past' ? state.dialoguePast : state.dialogueFuture)[document.dialogueId]
          ?.length ?? 0
      );
    case 'island-specification':
    case 'island-element': {
      const id =
        document.kind === 'island-specification' ? document.specificationId : document.elementId;
      return (
        (direction === 'past' ? state.islandConceptPast : state.islandConceptFuture)[
          `${document.kind}:${id}`
        ]?.length ?? 0
      );
    }
    case 'plant':
    case 'plant-element':
      return (direction === 'past' ? state.islandConceptPast : state.islandConceptFuture)[document.saveUnitId]?.length ?? 0;
    default:
      return 0;
  }
}

/** One command location for the active document; unsupported histories are visibly disabled. */
export function EditorHistoryActions() {
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const draft = useDocumentDraftHistory((s) => s.draft?.tabId === activeTabId ? s.draft : null);
  const document = useWorkspaceStore(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.document,
  );
  const past = useEditorStore((s) => documentHistoryDepth(s, document, 'past'));
  const future = useEditorStore((s) => documentHistoryDepth(s, document, 'future'));
  const mapUndo = useEditorHistory((s) => s.pastStates.length > 0);
  const mapRedo = useEditorHistory((s) => s.futureStates.length > 0);
  const terrainHistory = useTerrainStore((s) => document?.kind === 'terrain' ? s.histories[document.saveUnitId] : undefined);
  const canUndo = document?.kind === 'terrain' ? !!terrainHistory?.past.length : document?.kind === 'location' ? mapUndo : past > 0;
  const canRedo = document?.kind === 'terrain' ? !!terrainHistory?.future.length : document?.kind === 'location' ? mapRedo : future > 0;
  return (
    <HStack spacing={0} aria-label="Document history">
      <Tooltip label="Undo (Ctrl/Cmd+Z)">
        <IconButton
          aria-label="Undo"
          size="xs"
          variant="ghost"
          icon={<FiCornerUpLeft />}
          isDisabled={!draft?.canUndo && !canUndo}
          onClick={() => runEditorHistoryCommand('undo')}
        />
      </Tooltip>
      <Tooltip label="Redo (Ctrl/Cmd+Shift+Z)">
        <IconButton
          aria-label="Redo"
          size="xs"
          variant="ghost"
          icon={<FiCornerUpRight />}
          isDisabled={!(draft?.canRedo || (!draft?.canUndo && canRedo))}
          onClick={() => runEditorHistoryCommand('redo')}
        />
      </Tooltip>
    </HStack>
  );
}
