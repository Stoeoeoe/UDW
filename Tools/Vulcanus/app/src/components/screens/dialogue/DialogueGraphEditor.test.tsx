import React from 'react';
import { enableMapSet } from 'immer';
import { ChakraProvider } from '@chakra-ui/react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

enableMapSet();
import { theme } from '../../../theme';
import { useEditorStore, runEditorHistoryCommand } from '../../../store/useEditorStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { useSaveStore } from '../../../lib/saveManager';
import type { DialogueDocument } from '../../../types/schema';
import { DialogueEditor } from './DialogueEditor';
import { dialogueEdgeId } from './dialogueGraph';

const mocks = vi.hoisted(() => ({
  nodes: [] as any[],
  edges: [] as any[],
  props: {} as any,
}));

vi.mock('@xyflow/react', () => ({
  ReactFlowProvider: ({ children }: any) => children,
  ReactFlow: ({ nodes, edges, nodeTypes, ...props }: any) => {
    mocks.props = props;
    mocks.nodes = nodes;
    mocks.edges = edges;
    const NodeComponent = nodeTypes.dialogue;
    return (
      <div aria-label="Dialogue graph">
        {nodes.map((node: any) => (
          <div key={node.id} onClick={(event) => props.onNodeClick?.(event, node)}>
            <NodeComponent {...node} />
          </div>
        ))}
      </div>
    );
  },
  applyNodeChanges: (_changes: any, nodes: any) => nodes,
  useReactFlow: () => ({
    getNodes: () => mocks.nodes.map((node) => ({ ...node, measured: { width: 300, height: 180 } })),
    fitView: vi.fn(),
    getZoom: () => 1,
    screenToFlowPosition: (point: unknown) => point,
  }),
  Handle: () => null,
  Background: () => null,
  Controls: () => null,
  Position: { Left: 'left', Right: 'right' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
}));

vi.mock('../../../lib/fileSystem', () => ({
  fileSystem: {
    saveJson: vi.fn(async () => undefined),
    readJson: vi.fn(async () => null),
    loadAllDialogues: vi.fn(async () => []),
  },
}));

function makeDialogue(): DialogueDocument {
  return {
    version: 1,
    id: 'base:fabia_test',
    name: 'Fabia Test',
    startNodeId: 'step_1',
    tags: [],
    createdAt: '2026-04-23T00:00:00.000Z',
    updatedAt: '2026-04-23T00:00:00.000Z',
    nodes: [
      { id: 'step_1', type: 'line', text: 'Salve!', msgKey: 'dlg.base:fabia_test.01', next: 'step_2' },
      { id: 'step_2', type: 'line', text: 'Fresh seeds today.', msgKey: 'dlg.base:fabia_test.02', next: null },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  const dialogue = makeDialogue();
  useSaveStore.getState().reset();
  useEditorStore.setState({
    project: { id: 'test', name: 'Test', idPrefix: 'base', tileSize: 16, defaultMapWidth: 16, defaultMapHeight: 16 } as any,
    projectPath: '/test',
    characters: [],
    dialogues: new Map([[dialogue.id, dialogue]]),
    dialoguePast: {},
    dialogueFuture: {},
    selectedDialogueId: dialogue.id,
    selectedDialogueNodeId: null,
  });
  useWorkspaceStore.setState({
    tabs: [
      {
        id: `dialogue:${dialogue.id}`,
        document: {
          kind: 'dialogue',
          dialogueId: dialogue.id,
          label: dialogue.name,
          saveUnitId: `dialogue:${dialogue.id}`,
        },
      },
    ],
    activeTabId: `dialogue:${dialogue.id}`,
  });
});

afterEach(() => {
  cleanup();
});

const renderEditor = () =>
  render(
    <ChakraProvider theme={theme}>
      <DialogueEditor />
    </ChakraProvider>,
  );

describe('DialogueEditor', () => {
  it('defaults to Node view and toggles cleanly to Timeline view and back', () => {
    renderEditor();

    expect(screen.getByLabelText('Dialogue graph')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Node' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }));
    expect(screen.queryByLabelText('Dialogue graph')).toBeNull();
    expect(screen.getByText('+ append node')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Node' }));
    expect(screen.getByLabelText('Dialogue graph')).toBeTruthy();
  });

  it('selects and deletes wires and nodes, then undoes and redoes through document history', () => {
    renderEditor();

    const edgeId = dialogueEdgeId('step_1', 'next', 'step_2');
    expect(mocks.edges.map((e) => e.id)).toEqual([edgeId]);

    // Select and delete the wire
    act(() => {
      mocks.props.onEdgesChange([{ type: 'select', id: edgeId, selected: true }]);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete selection' }));

    expect(useEditorStore.getState().dialogues.get('base:fabia_test')?.nodes[0]).toMatchObject({
      id: 'step_1',
      next: null,
    });
    expect(mocks.edges).toHaveLength(0);

    // Undo wire deletion via shared document history
    act(() => {
      expect(runEditorHistoryCommand('undo')).toBe(true);
    });
    expect(useEditorStore.getState().dialogues.get('base:fabia_test')?.nodes[0]).toMatchObject({
      id: 'step_1',
      next: 'step_2',
    });

    // Redo wire deletion
    act(() => {
      expect(runEditorHistoryCommand('redo')).toBe(true);
    });
    expect(useEditorStore.getState().dialogues.get('base:fabia_test')?.nodes[0]).toMatchObject({
      id: 'step_1',
      next: null,
    });

    // Select and delete a node, then undo and redo
    act(() => {
      mocks.props.onNodesChange([{ type: 'select', id: 'step_2', selected: true }]);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete selection' }));
    expect(useEditorStore.getState().dialogues.get('base:fabia_test')?.nodes.map((n) => n.id)).toEqual(['step_1']);

    act(() => {
      expect(runEditorHistoryCommand('undo')).toBe(true);
    });
    expect(useEditorStore.getState().dialogues.get('base:fabia_test')?.nodes.map((n) => n.id)).toEqual(['step_1', 'step_2']);

    act(() => {
      expect(runEditorHistoryCommand('redo')).toBe(true);
    });
    expect(useEditorStore.getState().dialogues.get('base:fabia_test')?.nodes.map((n) => n.id)).toEqual(['step_1']);
  });
});
