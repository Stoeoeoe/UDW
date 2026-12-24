import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import {
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
} from '@xyflow/react';
import { GraphCanvas } from '../../common/graph/GraphCanvas';
import { GraphEditorShell } from '../../common/graph/GraphEditorShell';
import type { GraphCommand } from '../../common/graph/GraphEditorToolbar';
import { typedGraphEdge } from '../../common/graph/typedGraphEdge';
import { useGraphEditor } from '../../common/graph/useGraphEditor';
import { useEditorStore } from '../../../store/useEditorStore';
import type { Character, DialogueDocument, DialogueNodeType } from '../../../types/schema';
import { DialogueGraphNode, type DialogueViewNode } from './DialogueGraphNode';
import {
  autoLayoutDialogue,
  buildDialogueGraphEdges,
  connectDialogueNodes,
  copyDialogueGraphSelection,
  deleteDialogueGraphSelection,
  disconnectDialogueEdges,
  insertDialogueGraphNode,
  insertNodeIntoDialogueEdge,
  moveDialogueNodes,
  pasteDialogueGraphSelection,
  resolveDialogueNodePositions,
  type DialogueClipboard,
} from './dialogueGraph';
import '@xyflow/react/dist/style.css';
import '../cutscene/CutsceneGraph.css';

const nodeTypes = { dialogue: DialogueGraphNode };

interface DialoguePickerChoice {
  id: DialogueNodeType;
  label: string;
  category: string;
}

const NODE_PICKER_CHOICES: DialoguePickerChoice[] = [
  { id: 'line', label: 'Dialogue Line', category: 'Dialogue' },
  { id: 'choice', label: 'Player Choice', category: 'Dialogue' },
  { id: 'action', label: 'Lua Action', category: 'Scripting' },
  { id: 'jump', label: 'Jump', category: 'Flow' },
  { id: 'comment', label: 'Comment', category: 'Notes' },
];

interface DialogueGraphEditorProps {
  dialogue: DialogueDocument | null;
  characters: Character[];
  selectedNodeId: string | null;
  setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>;
  brokenReferenceNodeIds: Set<string>;
  duplicateMsgKeys: Set<string>;
  applyDialogueMutation: (
    updater: (dialogue: DialogueDocument) => DialogueDocument,
    options?: { selectNodeId?: string | null; coalesce?: boolean },
  ) => void;
}

const DialogueGraphWorkspace: React.FC<DialogueGraphEditorProps> = ({
  dialogue,
  characters,
  selectedNodeId,
  setSelectedNodeId,
  brokenReferenceNodeIds,
  duplicateMsgKeys,
  applyDialogueMutation,
}) => {
  const flow = useReactFlow<DialogueViewNode>();
  const [clipboard, setClipboard] = useState<DialogueClipboard>();
  const pasteOffset = useRef(48);

  const characterNames = useMemo(
    () => new Map(characters.map((character) => [character.id, character.name])),
    [characters],
  );

  const edges = useMemo(
    () => (dialogue ? buildDialogueGraphEdges(dialogue) : []),
    [dialogue],
  );

  const positions = useMemo(
    () => (dialogue ? resolveDialogueNodePositions(dialogue) : new Map()),
    [dialogue],
  );

  const handleCommentTextChange = useCallback(
    (nodeId: string, text: string) => {
      applyDialogueMutation(
        (current) => ({
          ...current,
          nodes: current.nodes.map((node) =>
            node.id === nodeId && node.type === 'comment' ? { ...node, text } : node,
          ),
        }),
        { coalesce: true },
      );
    },
    [applyDialogueMutation],
  );

  const viewNodes = useMemo<DialogueViewNode[]>(() => {
    if (!dialogue) return [];
    return dialogue.nodes.map((node) => {
      const missingMsgKey =
        (node.type === 'line' && (!node.msgKey.trim() || duplicateMsgKeys.has(node.msgKey))) ||
        (node.type === 'choice' && node.options.some((option) => !option.msgKey.trim()));
      return {
        id: node.id,
        type: 'dialogue',
        position: positions.get(node.id) ?? { x: 50, y: 60 },
        style: { width: 300 },
        data: {
          node,
          isStart: dialogue.startNodeId === node.id,
          speakerName: node.type === 'line' && node.speaker ? characterNames.get(node.speaker) : undefined,
          brokenRef: brokenReferenceNodeIds.has(node.id),
          missingMsgKey,
          onCommentTextChange: handleCommentTextChange,
        },
      };
    });
  }, [
    dialogue,
    positions,
    characterNames,
    brokenReferenceNodeIds,
    duplicateMsgKeys,
    handleCommentTextChange,
  ]);

  const viewEdges = useMemo<Edge[]>(
    () => edges.map((edge) => typedGraphEdge(edge, '')),
    [edges],
  );

  const move = useCallback(
    (moved: { id: string; position: { x: number; y: number } }[], edge?: string) => {
      applyDialogueMutation((current) => {
        let next = moveDialogueNodes(current, moved);
        if (edge && moved.length === 1) {
          next = insertNodeIntoDialogueEdge(next, moved[0].id, edge);
        }
        return next;
      });
    },
    [applyDialogueMutation],
  );

  const editor = useGraphEditor<DialogueViewNode>({
    nodes: dialogue?.nodes ?? [],
    edges,
    disabled: !dialogue,
    initialNode: selectedNodeId,
    inspectNode: (id) => setSelectedNodeId(id),
    canDeleteSelection: (nodes, selectedEdgeIds) => nodes.size > 0 || selectedEdgeIds.size > 0,
    history: (command) => {
      if (!dialogue) return;
      if (command === 'undo') useEditorStore.getState().undoDialogue(dialogue.id);
      else useEditorStore.getState().redoDialogue(dialogue.id);
    },
    run,
    move,
    insertable: (node) => node.data.node.type === 'line' || node.data.node.type === 'action',
  });

  const { selected, setSelected, selectedEdges, setSelectedEdges, picker, setPicker } = editor;

  function pasteSelection(copied = clipboard, offset = pasteOffset.current) {
    if (!dialogue || !copied?.nodes.length) return;
    let pastedIds: string[] = [];
    applyDialogueMutation((current) => {
      const result = pasteDialogueGraphSelection(current, copied, offset);
      pastedIds = result.pastedIds;
      return result.dialogue;
    });
    if (pastedIds.length) {
      setSelected(new Set(pastedIds));
      setSelectedNodeId(pastedIds[0]);
      setSelectedEdges(new Set());
      pasteOffset.current += 48;
    }
  }

  function run(command: GraphCommand) {
    if (!dialogue) return;
    if (command === 'delete') {
      const removedSelected = selectedNodeId !== null && selected.has(selectedNodeId);
      applyDialogueMutation(
        (current) => deleteDialogueGraphSelection(current, selected, selectedEdges),
        removedSelected ? { selectNodeId: null } : undefined,
      );
      setSelected(new Set());
      setSelectedEdges(new Set());
    } else if (command === 'copy') {
      setClipboard(copyDialogueGraphSelection(dialogue, selected));
      pasteOffset.current = 48;
    } else if (command === 'duplicate') {
      pasteSelection(copyDialogueGraphSelection(dialogue, selected), 48);
    } else if (command === 'paste') {
      pasteSelection();
    } else if (command === 'layout') {
      const sizes = new Map(
        flow.getNodes().map((node) => [
          node.id,
          { width: node.measured?.width ?? 300, height: node.measured?.height ?? 180 },
        ]),
      );
      applyDialogueMutation((current) => autoLayoutDialogue(current, sizes));
      requestAnimationFrame(() => {
        void flow.fitView({ padding: 0.15, duration: 200 });
      });
    }
  }

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (!connection.sourceHandle?.startsWith('exec:') || connection.targetHandle !== 'exec:in') {
        return;
      }
      const sourcePin = connection.sourceHandle.slice('exec:'.length);
      applyDialogueMutation((current) =>
        connectDialogueNodes(current, connection.source!, sourcePin, connection.target!),
      );
    },
    [applyDialogueMutation],
  );

  const handleInsert = useCallback(
    (choice: DialoguePickerChoice) => {
      if (!picker || !dialogue) return;
      const connectFrom =
        picker.from?.nodeId && picker.from.handleId?.startsWith('exec:')
          ? {
              nodeId: picker.from.nodeId,
              handleType: picker.from.handleType === 'target' ? ('target' as const) : ('source' as const),
              pin: picker.from.handleId.slice('exec:'.length),
            }
          : undefined;

      let insertedId: string | null = null;
      applyDialogueMutation((current) => {
        const result = insertDialogueGraphNode(current, choice.id, picker.position, connectFrom);
        insertedId = result.insertedNodeId;
        return result.dialogue;
      });
      if (insertedId) {
        setSelected(new Set([insertedId]));
        setSelectedNodeId(insertedId);
      }
      setPicker(undefined);
    },
    [applyDialogueMutation, dialogue, picker, setPicker, setSelected, setSelectedNodeId],
  );

  const pickerChoices = useMemo(() => {
    if (!picker) return [];
    if (picker.from) return NODE_PICKER_CHOICES.filter((choice) => choice.id !== 'comment');
    return NODE_PICKER_CHOICES;
  }, [picker]);

  if (!dialogue) {
    return (
      <Box p={5}>
        <Text color="gray.400">Create a dialogue to start authoring its node graph.</Text>
      </Box>
    );
  }

  return (
    <GraphEditorShell
      editor={editor}
      choices={pickerChoices}
      onInsert={handleInsert}
      canPaste={Boolean(clipboard?.nodes.length)}
    >
      <GraphCanvas<DialogueViewNode>
        editor={editor}
        nodes={viewNodes}
        edges={viewEdges}
        nodeTypes={nodeTypes}
        onConnect={handleConnect}
        onEdgeDoubleClick={(_, edge) =>
          applyDialogueMutation((current) => disconnectDialogueEdges(current, new Set([edge.id])))
        }
        defaultViewport={{ x: 50, y: 110, zoom: 0.85 }}
        gridGap={24}
      />
    </GraphEditorShell>
  );
};

export const DialogueGraphEditor: React.FC<DialogueGraphEditorProps> = (props) => (
  <ReactFlowProvider>
    <DialogueGraphWorkspace {...props} />
  </ReactFlowProvider>
);
