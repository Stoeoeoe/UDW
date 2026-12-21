import { describe, expect, it } from 'vitest';
import type { DialogueDocument } from '../../../types/schema';
import {
  autoLayoutDialogue,
  buildDialogueGraphEdges,
  connectDialogueNodes,
  copyDialogueGraphSelection,
  deleteDialogueGraphSelection,
  dialogueEdgeId,
  disconnectDialogueEdges,
  insertDialogueGraphNode,
  optionPin,
  pasteDialogueGraphSelection,
} from './dialogueGraph';

function makeDialogue(): DialogueDocument {
  return {
    version: 1,
    id: 'base:greeting',
    name: 'Greeting',
    startNodeId: 'line_1',
    tags: [],
    createdAt: '2026-04-23T00:00:00.000Z',
    updatedAt: '2026-04-23T00:00:00.000Z',
    nodes: [
      { id: 'line_1', type: 'line', text: 'Hello!', msgKey: 'dlg.base:greeting.01', next: 'choice_1' },
      {
        id: 'choice_1',
        type: 'choice',
        options: [
          { id: 'o1', text: 'Shop', msgKey: 'dlg.base:greeting.02', targetNodeId: 'action_1' },
          { id: 'o2', text: 'Bye', msgKey: 'dlg.base:greeting.03', targetNodeId: 'line_2' },
        ],
      },
      { id: 'action_1', type: 'action', lua: "Shop.Open('base:seeds')", next: null },
      { id: 'line_2', type: 'line', text: 'Farewell!', msgKey: 'dlg.base:greeting.04', next: null },
    ],
  };
}

describe('dialogueGraph', () => {
  it('derives execution edges from line, choice, action, and local jump links', () => {
    const dialogue = makeDialogue();
    const edges = buildDialogueGraphEdges(dialogue);

    expect(edges.map((edge) => edge.id)).toEqual([
      dialogueEdgeId('line_1', 'next', 'choice_1'),
      dialogueEdgeId('choice_1', optionPin('o1'), 'action_1'),
      dialogueEdgeId('choice_1', optionPin('o2'), 'line_2'),
    ]);
  });

  it('connects and disconnects edges cleanly', () => {
    let dialogue = makeDialogue();
    dialogue = connectDialogueNodes(dialogue, 'action_1', 'next', 'line_2');
    expect(dialogue.nodes.find((n) => n.id === 'action_1')).toMatchObject({ next: 'line_2' });

    const wireId = dialogueEdgeId('action_1', 'next', 'line_2');
    dialogue = disconnectDialogueEdges(dialogue, new Set([wireId]));
    expect(dialogue.nodes.find((n) => n.id === 'action_1')).toMatchObject({ next: null });

    const choiceWireId = dialogueEdgeId('choice_1', optionPin('o1'), 'action_1');
    dialogue = disconnectDialogueEdges(dialogue, new Set([choiceWireId]));
    const choice = dialogue.nodes.find((n) => n.id === 'choice_1');
    expect(choice?.type === 'choice' && choice.options[0].targetNodeId).toBe('');
  });

  it('deletes selected wires and nodes without relinking unrelated branches', () => {
    const dialogue = makeDialogue();
    const updated = deleteDialogueGraphSelection(
      dialogue,
      new Set(['action_1']),
      new Set([dialogueEdgeId('line_1', 'next', 'choice_1')]),
    );

    expect(updated.nodes.map((n) => n.id)).toEqual(['line_1', 'choice_1', 'line_2']);
    expect(updated.nodes[0].type === 'line' && updated.nodes[0].next).toBeNull();
    expect(updated.nodes[1].type === 'choice' && updated.nodes[1].options[0].targetNodeId).toBe('');
    expect(updated.nodes[1].type === 'choice' && updated.nodes[1].options[1].targetNodeId).toBe('line_2');
  });

  it('inserts a node at a position and wires it when dropped from a source pin', () => {
    const dialogue = makeDialogue();
    const result = insertDialogueGraphNode(
      dialogue,
      'line',
      { x: 420, y: 180 },
      { nodeId: 'action_1', handleType: 'source', pin: 'next' },
    );

    const created = result.dialogue.nodes.find((n) => n.id === result.insertedNodeId);
    expect(created?.editor?.position).toEqual({ x: 420, y: 180 });
    expect(result.dialogue.nodes.find((n) => n.id === 'action_1')).toMatchObject({
      next: result.insertedNodeId,
    });
  });

  it('computes auto-layout positions and supports copy/paste', () => {
    const laidOut = autoLayoutDialogue(makeDialogue());
    for (const node of laidOut.nodes) {
      expect(node.editor?.position).toBeDefined();
    }

    const copied = copyDialogueGraphSelection(laidOut, new Set(['line_1', 'choice_1']));
    const pasted = pasteDialogueGraphSelection(laidOut, copied, 48);
    expect(pasted.pastedIds).toHaveLength(2);
    expect(pasted.dialogue.nodes).toHaveLength(6);
  });
});
