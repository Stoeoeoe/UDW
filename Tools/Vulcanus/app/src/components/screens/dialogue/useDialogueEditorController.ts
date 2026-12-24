import { PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRememberedState } from '../../../hooks/useRememberedState';
import { validateLuaChunk } from '../../../lib/luaRunner';
import { cancelPendingSaveUnit, useSaveStore } from '../../../lib/saveManager';
import { registerWorkspaceTabSaveOverride } from '../../../lib/workspaceSaveActions';
import { useEditorStore } from '../../../store/useEditorStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import {
  DialogueChoiceNode,
  DialogueChoiceOption,
  DialogueDocument,
  DialogueNode,
  DialogueNodeType,
} from '../../../types/schema';
import { saveDialogue } from './dialoguePersistence';
import {
  ActionLuaValidation,
  ensureValidStartNodeId,
  getBrokenReferenceNodeIds,
  getDuplicateMsgKeys,
} from './dialogueUtils';
import {
  addChoiceOptionToDialogue,
  appendNodeToChoiceBranch,
  appendTopLevelNode,
  assignChoiceOptionTarget,
  insertNodeAtIndex,
  moveChoiceOptionInDialogue,
  removeChoiceOptionFromDialogue,
  removeNodeFromDialogue,
  renameNodeInDialogue,
  reorderDialogueNodes,
  updateChoiceOptionInDialogue,
  updateNodeById,
} from './dialogueMutations';

export type DialogueViewMode = 'node' | 'timeline';

export interface DialogueEditorController {
  characters: ReturnType<typeof useEditorStore.getState>['characters'];
  dialogues: Map<string, DialogueDocument>;
  selectedDialogueId: string | null;
  selectedNodeId: string | null;
  setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>;
  selectedDialogue: DialogueDocument | null;
  selectedNode: DialogueNode | null;
  viewMode: DialogueViewMode;
  setViewMode: React.Dispatch<React.SetStateAction<DialogueViewMode>>;
  expandedActionNodeIds: Set<string>;
  setExpandedActionNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  isTimelineHeaderCollapsed: boolean;
  setIsTimelineHeaderCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  actionLuaValidation: ActionLuaValidation | null;
  duplicateMsgKeys: Set<string>;
  brokenReferenceNodeIds: Set<string>;
  dialogueNodeTargets: string[];
  sensors: ReturnType<typeof useSensors>;
  applyDialogueMutation: (
    updater: (dialogue: DialogueDocument) => DialogueDocument,
    options?: { selectNodeId?: string | null; coalesce?: boolean },
  ) => void;
  setStartNode: (nodeId: string) => void;
  renameNode: (oldId: string, newId: string) => void;
  insertNode: (nodeType: DialogueNodeType, index: number) => void;
  appendTopLevelNode: (nodeType: DialogueNodeType) => void;
  appendNodeToBranch: (
    nodeType: DialogueNodeType,
    choiceNodeId: string,
    optionId: string,
    branchOrder: number,
  ) => void;
  updateSelectedNode: (updater: (node: DialogueNode) => DialogueNode) => void;
  removeSelectedNode: () => void;
  removeNode: (nodeId: string) => void;
  updateChoiceOption: (
    choiceNodeId: string,
    optionId: string,
    updater: (option: DialogueChoiceOption) => DialogueChoiceOption,
  ) => void;
  moveChoiceOption: (choiceNode: DialogueChoiceNode, from: number, direction: -1 | 1) => void;
  removeChoiceOption: (choiceNodeId: string, optionId: string) => void;
  addChoiceOption: (choiceNodeId: string) => void;
  setChoiceOptionTarget: (
    choiceNodeId: string,
    optionId: string,
    targetNodeId: string,
    branchOrder: number,
  ) => void;
  handleDragEnd: (event: DragEndEvent) => void;
}

export function useDialogueEditorController(): DialogueEditorController {
  const project = useEditorStore((state) => state.project);
  const characters = useEditorStore((state) => state.characters);
  const dialogues = useEditorStore((state) => state.dialogues);
  const storedSelectedDialogueId = useEditorStore((state) => state.selectedDialogueId);
  const editDialogue = useEditorStore((state) => state.editDialogue);
  const workspaceTabs = useWorkspaceStore((state) => state.tabs);
  const activeTabId = useWorkspaceStore((state) => state.activeTabId);

  const [viewMode, setViewMode] = useState<DialogueViewMode>('node');
  const [expandedActionNodeIds, setExpandedActionNodeIds] = useState<Set<string>>(new Set());
  const [isTimelineHeaderCollapsed, setIsTimelineHeaderCollapsed] = useState(false);
  const [actionLuaValidation, setActionLuaValidation] = useState<ActionLuaValidation | null>(null);

  const activeDocument = useMemo(
    () => workspaceTabs.find((tab) => tab.id === activeTabId)?.document ?? null,
    [activeTabId, workspaceTabs],
  );

  const selectedDialogueId = useMemo(() => {
    if (activeDocument?.kind === 'dialogue' && dialogues.has(activeDocument.dialogueId)) {
      return activeDocument.dialogueId;
    }
    if (storedSelectedDialogueId && dialogues.has(storedSelectedDialogueId)) {
      return storedSelectedDialogueId;
    }
    return dialogues.keys().next().value ?? null;
  }, [activeDocument, dialogues, storedSelectedDialogueId]);
  const [selectedNodeId, setSelectedNodeId] = useRememberedState<string | null>(
    `dialogue:${selectedDialogueId}:node`,
    () => null,
  );

  useEffect(() => {
    useEditorStore.setState((state) => {
      if (state.selectedDialogueId !== selectedDialogueId) {
        state.selectedDialogueId = selectedDialogueId;
      }
      if (state.selectedDialogueNodeId !== selectedNodeId) {
        state.selectedDialogueNodeId = selectedNodeId;
      }
    });
  }, [selectedDialogueId, selectedNodeId]);

  const selectedDialogue = selectedDialogueId ? (dialogues.get(selectedDialogueId) ?? null) : null;
  const selectedNode = selectedDialogue?.nodes.find((node) => node.id === selectedNodeId) ?? null;

  const duplicateMsgKeys = useMemo(
    () => (selectedDialogue ? getDuplicateMsgKeys(selectedDialogue) : new Set<string>()),
    [selectedDialogue],
  );

  const brokenReferenceNodeIds = useMemo(
    () =>
      selectedDialogue ? getBrokenReferenceNodeIds(selectedDialogue, dialogues) : new Set<string>(),
    [dialogues, selectedDialogue],
  );

  const flushDirtyDialogues = useCallback(async () => {
    if (!project) return;
    const { saveUnits } = useSaveStore.getState();
    const currentDialogues = useEditorStore.getState().dialogues;

    for (const [unitId, unit] of Object.entries(saveUnits)) {
      if (!unitId.startsWith('dialogue:') || !unit.dirty) continue;
      const dialogueId = unitId.slice('dialogue:'.length);
      const dialogue = currentDialogues.get(dialogueId);
      if (!dialogue) continue;
      cancelPendingSaveUnit(unitId);
      await saveDialogue(dialogue);
    }
  }, [project]);

  useEffect(() => {
    const onWindowBlur = () => {
      flushDirtyDialogues().catch((error) => {
        console.error('Failed to flush dialogue saves on blur:', error);
      });
    };

    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [flushDirtyDialogues]);

  useEffect(() => {
    const overrides = {
      saveTab: async () => {
        if (!selectedDialogueId) return;
        const unit = `dialogue:${selectedDialogueId}`;
        if (!useSaveStore.getState().saveUnits[unit]?.dirty) return;
        const latest = useEditorStore.getState().dialogues.get(selectedDialogueId);
        if (!latest) return;
        cancelPendingSaveUnit(unit);
        await saveDialogue(latest);
      },
      saveAll: async () => {
        await flushDirtyDialogues();
      },
    };
    const unregisterCollection = registerWorkspaceTabSaveOverride('dialogues', overrides);
    const unregisterDocument = registerWorkspaceTabSaveOverride('dialogue', overrides);
    return () => {
      unregisterCollection();
      unregisterDocument();
    };
  }, [flushDirtyDialogues, selectedDialogueId]);

  useEffect(() => {
    if (!selectedDialogue || !selectedNode || selectedNode.type !== 'action') {
      setActionLuaValidation(null);
      return;
    }

    const timeout = setTimeout(() => {
      setActionLuaValidation(validateLuaChunk(selectedNode.lua));
    }, 800);

    return () => {
      clearTimeout(timeout);
    };
  }, [selectedDialogue, selectedNode]);

  useEffect(() => {
    if (!selectedDialogue) {
      setSelectedNodeId(null);
      return;
    }

    if (selectedNodeId && !selectedDialogue.nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [selectedDialogue, selectedNodeId, setSelectedNodeId]);

  const applyDialogueMutation = useCallback(
    (
      updater: (dialogue: DialogueDocument) => DialogueDocument,
      options?: { selectNodeId?: string | null; coalesce?: boolean },
    ) => {
      if (!selectedDialogueId) return;
      editDialogue(selectedDialogueId, updater, { coalesce: options?.coalesce });
      if (options && 'selectNodeId' in options) {
        setSelectedNodeId(options.selectNodeId ?? null);
      }
    },
    [editDialogue, selectedDialogueId, setSelectedNodeId],
  );

  const setStartNode = useCallback(
    (nodeId: string) => {
      applyDialogueMutation((current) => ({
        ...current,
        startNodeId: ensureValidStartNodeId(current.nodes, nodeId),
      }));
    },
    [applyDialogueMutation],
  );

  const renameNode = useCallback(
    (oldId: string, newId: string) => {
      if (!selectedDialogue) return;
      const trimmed = newId.trim();
      if (!trimmed || trimmed === oldId) return;
      applyDialogueMutation((current) => renameNodeInDialogue(current, oldId, trimmed));
      if (selectedNodeId === oldId) {
        setSelectedNodeId(trimmed);
      }
    },
    [applyDialogueMutation, selectedDialogue, selectedNodeId, setSelectedNodeId],
  );

  const insertNode = useCallback(
    (nodeType: DialogueNodeType, index: number) => {
      let insertedId: string | null = null;
      applyDialogueMutation((current) => {
        const result = insertNodeAtIndex(current, nodeType, index);
        insertedId = result.insertedNodeId;
        return result.dialogue;
      });
      if (insertedId) setSelectedNodeId(insertedId);
    },
    [applyDialogueMutation, setSelectedNodeId],
  );

  const appendTopLevelNodeToDialogue = useCallback(
    (nodeType: DialogueNodeType) => {
      let insertedId: string | null = null;
      applyDialogueMutation((current) => {
        const result = appendTopLevelNode(current, nodeType);
        insertedId = result.insertedNodeId;
        return result.dialogue;
      });
      if (insertedId) setSelectedNodeId(insertedId);
    },
    [applyDialogueMutation, setSelectedNodeId],
  );

  const appendNodeToBranch = useCallback(
    (nodeType: DialogueNodeType, choiceNodeId: string, optionId: string, branchOrder: number) => {
      let insertedId: string | null = null;
      applyDialogueMutation((current) => {
        const result = appendNodeToChoiceBranch(
          current,
          nodeType,
          choiceNodeId,
          optionId,
          branchOrder,
        );
        insertedId = result.insertedNodeId;
        return result.dialogue;
      });
      if (insertedId) setSelectedNodeId(insertedId);
    },
    [applyDialogueMutation, setSelectedNodeId],
  );

  const updateSelectedNode = useCallback(
    (updater: (node: DialogueNode) => DialogueNode) => {
      if (!selectedNodeId) return;
      applyDialogueMutation((current) => updateNodeById(current, selectedNodeId, updater), {
        coalesce: true,
      });
    },
    [applyDialogueMutation, selectedNodeId],
  );

  const removeNode = useCallback(
    (nodeId: string) => {
      applyDialogueMutation((current) => removeNodeFromDialogue(current, nodeId), {
        ...(selectedNodeId === nodeId ? { selectNodeId: null } : {}),
      });
    },
    [applyDialogueMutation, selectedNodeId],
  );

  const removeSelectedNode = useCallback(() => {
    if (!selectedNodeId) return;
    removeNode(selectedNodeId);
  }, [removeNode, selectedNodeId]);

  const updateChoiceOption = useCallback(
    (
      choiceNodeId: string,
      optionId: string,
      updater: (option: DialogueChoiceOption) => DialogueChoiceOption,
    ) => {
      applyDialogueMutation(
        (current) => updateChoiceOptionInDialogue(current, choiceNodeId, optionId, updater),
        { coalesce: true },
      );
    },
    [applyDialogueMutation],
  );

  const moveChoiceOption = useCallback(
    (choiceNode: DialogueChoiceNode, from: number, direction: -1 | 1) => {
      applyDialogueMutation((current) =>
        moveChoiceOptionInDialogue(current, choiceNode.id, from, direction),
      );
    },
    [applyDialogueMutation],
  );

  const removeChoiceOption = useCallback(
    (choiceNodeId: string, optionId: string) => {
      applyDialogueMutation((current) =>
        removeChoiceOptionFromDialogue(current, choiceNodeId, optionId),
      );
    },
    [applyDialogueMutation],
  );

  const addChoiceOption = useCallback(
    (choiceNodeId: string) => {
      applyDialogueMutation((current) => addChoiceOptionToDialogue(current, choiceNodeId));
    },
    [applyDialogueMutation],
  );

  const setChoiceOptionTarget = useCallback(
    (choiceNodeId: string, optionId: string, targetNodeId: string, branchOrder: number) => {
      applyDialogueMutation((current) =>
        assignChoiceOptionTarget(current, choiceNodeId, optionId, targetNodeId, branchOrder),
      );
    },
    [applyDialogueMutation],
  );

  // Timeline view owns Delete/Backspace on window; Node view handles node & wire deletion via useGraphEditor.
  useEffect(() => {
    if (viewMode !== 'timeline') return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      const target = event.target as HTMLElement;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      if (!selectedNodeId) return;
      removeNode(selectedNodeId);
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [removeNode, selectedNodeId, viewMode]);

  const dialogueNodeTargets = useMemo(
    () =>
      selectedDialogue
        ? selectedDialogue.nodes.filter((node) => node.type !== 'comment').map((node) => node.id)
        : [],
    [selectedDialogue],
  );

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      applyDialogueMutation((current) =>
        reorderDialogueNodes(current, String(active.id), String(over.id)),
      );
    },
    [applyDialogueMutation],
  );

  return {
    characters,
    dialogues,
    selectedDialogueId,
    selectedNodeId,
    setSelectedNodeId,
    selectedDialogue,
    selectedNode,
    viewMode,
    setViewMode,
    expandedActionNodeIds,
    setExpandedActionNodeIds,
    isTimelineHeaderCollapsed,
    setIsTimelineHeaderCollapsed,
    actionLuaValidation,
    duplicateMsgKeys,
    brokenReferenceNodeIds,
    dialogueNodeTargets,
    sensors,
    applyDialogueMutation,
    setStartNode,
    renameNode,
    insertNode,
    appendTopLevelNode: appendTopLevelNodeToDialogue,
    appendNodeToBranch,
    updateSelectedNode,
    removeSelectedNode,
    removeNode,
    updateChoiceOption,
    moveChoiceOption,
    removeChoiceOption,
    addChoiceOption,
    setChoiceOptionTarget,
    handleDragEnd,
  };
}
