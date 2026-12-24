import React from 'react';
import { HStack } from '@chakra-ui/react';
import { FiArrowLeft, FiArrowRight } from 'react-icons/fi';
import { useResourceCatalog } from '../../hooks/ResourceCatalog';
import { getEditorResourceDocumentTabId } from '../../lib/editorResourceTypes';
import { kitPartName } from '../../lib/buildings/kitParts';
import { useEditorStore } from '../../store/useEditorStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { WorkspaceDocument } from '../../types/workspace';
import { GhostIconButton } from '../common/IconButtons';

/** Back and forward through the visited documents, also on Alt+Left/Right and the mouse's side buttons. */
export const NavigationButtons: React.FC = () => {
  const { resourceMap } = useResourceCatalog();
  const buildingKits = useEditorStore((state) => state.buildingKits);
  const history = useWorkspaceStore((state) => state.history);
  const historyIndex = useWorkspaceStore((state) => state.historyIndex);
  const nothingOpen = useWorkspaceStore((state) => state.activeTabId === null);
  const visitHistory = useWorkspaceStore((state) => state.visitHistory);

  // Documents deleted since they were visited are passed over.
  const exists = (document: WorkspaceDocument) => {
    if (document.kind === 'kit-part') {
      const kit = buildingKits.find(({ id }) => id === document.kitId);
      return kit !== undefined && kitPartName(kit, document.part) !== undefined;
    }
    const key = getEditorResourceDocumentTabId(document);
    return key === null || resourceMap.has(key);
  };
  const find = (step: -1 | 1) => {
    // With every tab closed, back returns to the last document.
    let index = nothingOpen && step === -1 ? historyIndex : historyIndex + step;
    while (history[index] && !exists(history[index])) index += step;
    return history[index] ? index : null;
  };
  const back = find(-1);
  const forward = find(1);

  const targets = React.useRef({ back, forward });
  targets.current = { back, forward };
  React.useEffect(() => {
    const go = (direction: 'back' | 'forward') => {
      const index = targets.current[direction];
      if (index !== null) visitHistory(index);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      go(event.key === 'ArrowLeft' ? 'back' : 'forward');
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      go(event.button === 3 ? 'back' : 'forward');
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('mouseup', onMouseUp, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('mouseup', onMouseUp, { capture: true });
    };
  }, [visitHistory]);

  const label = (index: number | null, name: string, keys: string) =>
    index === null ? `${name} (${keys})` : `${name} to ${history[index].label} (${keys})`;
  return (
    <HStack spacing={0} px={1} flexShrink={0}>
      <GhostIconButton
        aria-label="Back"
        tooltip={label(back, 'Back', 'Alt+Left')}
        color="editorMutedText"
        size="xs"
        icon={<FiArrowLeft />}
        isDisabled={back === null}
        onClick={() => back !== null && visitHistory(back)}
      />
      <GhostIconButton
        aria-label="Forward"
        tooltip={label(forward, 'Forward', 'Alt+Right')}
        color="editorMutedText"
        size="xs"
        icon={<FiArrowRight />}
        isDisabled={forward === null}
        onClick={() => forward !== null && visitHistory(forward)}
      />
    </HStack>
  );
};
