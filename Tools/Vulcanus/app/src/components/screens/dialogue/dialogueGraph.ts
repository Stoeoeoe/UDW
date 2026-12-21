import dagre from '@dagrejs/dagre';
import type {
  DialogueDocument,
  DialogueNode,
  DialogueNodeType,
} from '../../../types/schema';
import {
  createNodeByType,
  ensureValidStartNodeId,
  nextNodeId,
  removeNodesWithCleanup,
  suggestMsgKey,
} from './dialogueUtils';

export interface DialogueGraphEdge {
  id: string;
  kind: 'execution';
  source: string;
  sourcePin: string;
  target: string;
  targetPin: 'in';
}

export interface DialogueClipboard {
  nodes: DialogueNode[];
}

const DEFAULT_NODE_SIZE = { width: 300, height: 180 };

export function optionPin(optionId: string): string {
  return `opt:${optionId}`;
}

export function dialogueEdgeId(source: string, sourcePin: string, target: string): string {
  return `${source}:${sourcePin}->${target}`;
}

export function buildDialogueGraphEdges(dialogue: DialogueDocument): DialogueGraphEdge[] {
  const nodeIds = new Set(dialogue.nodes.map((node) => node.id));
  const edges: DialogueGraphEdge[] = [];

  for (const node of dialogue.nodes) {
    if ((node.type === 'line' || node.type === 'action') && node.next && nodeIds.has(node.next)) {
      edges.push({
        id: dialogueEdgeId(node.id, 'next', node.next),
        kind: 'execution',
        source: node.id,
        sourcePin: 'next',
        target: node.next,
        targetPin: 'in',
      });
    } else if (node.type === 'choice') {
      for (const option of node.options) {
        if (option.targetNodeId && nodeIds.has(option.targetNodeId)) {
          const pin = optionPin(option.id);
          edges.push({
            id: dialogueEdgeId(node.id, pin, option.targetNodeId),
            kind: 'execution',
            source: node.id,
            sourcePin: pin,
            target: option.targetNodeId,
            targetPin: 'in',
          });
        }
      }
    } else if (
      node.type === 'jump' &&
      !node.targetDialogueId &&
      node.targetNodeId &&
      nodeIds.has(node.targetNodeId)
    ) {
      edges.push({
        id: dialogueEdgeId(node.id, 'next', node.targetNodeId),
        kind: 'execution',
        source: node.id,
        sourcePin: 'next',
        target: node.targetNodeId,
        targetPin: 'in',
      });
    }
  }

  return edges;
}

export function computeDagrePositions(
  dialogue: DialogueDocument,
  sizes?: ReadonlyMap<string, { width: number; height: number }>,
): Map<string, { x: number; y: number }> {
  const layout = new dagre.graphlib.Graph({ multigraph: true });
  layout.setGraph({ rankdir: 'LR', nodesep: 70, ranksep: 110, marginx: 50, marginy: 60 });
  layout.setDefaultEdgeLabel(() => ({}));

  const edges = buildDialogueGraphEdges(dialogue);
  const navigable = dialogue.nodes.filter((node) => node.type !== 'comment');

  for (const node of navigable) {
    const fallbackHeight =
      node.type === 'choice' ? 140 + node.options.length * 36 : DEFAULT_NODE_SIZE.height;
    layout.setNode(
      node.id,
      sizes?.get(node.id) ?? { width: DEFAULT_NODE_SIZE.width, height: fallbackHeight },
    );
  }
  for (const edge of edges) {
    layout.setEdge(edge.source, edge.target, { weight: 4 }, edge.id);
  }

  if (navigable.length > 0) {
    dagre.layout(layout);
  }

  const positions = new Map<string, { x: number; y: number }>();
  let maxY = 60;
  for (const node of navigable) {
    const placed = layout.node(node.id);
    const pos = {
      x: Math.round(placed.x - placed.width / 2),
      y: Math.round(placed.y - placed.height / 2),
    };
    positions.set(node.id, pos);
    maxY = Math.max(maxY, pos.y + placed.height);
  }

  let commentX = 50;
  for (const node of dialogue.nodes) {
    if (node.type !== 'comment') continue;
    positions.set(node.id, node.editor?.position ?? { x: commentX, y: Math.round(maxY + 60) });
    commentX += 340;
  }

  return positions;
}

export function resolveDialogueNodePositions(
  dialogue: DialogueDocument,
): Map<string, { x: number; y: number }> {
  const needsFallback = dialogue.nodes.some((node) => !node.editor?.position);
  const fallback = needsFallback ? computeDagrePositions(dialogue) : null;
  const positions = new Map<string, { x: number; y: number }>();
  for (const node of dialogue.nodes) {
    positions.set(node.id, node.editor?.position ?? fallback!.get(node.id) ?? { x: 50, y: 60 });
  }
  return positions;
}

export function autoLayoutDialogue(
  dialogue: DialogueDocument,
  sizes?: ReadonlyMap<string, { width: number; height: number }>,
): DialogueDocument {
  const positions = computeDagrePositions(dialogue, sizes);
  return {
    ...dialogue,
    nodes: dialogue.nodes.map((node) => ({
      ...node,
      editor: {
        ...(node.editor ?? {}),
        position: positions.get(node.id) ?? node.editor?.position ?? { x: 50, y: 60 },
      },
    })),
  };
}

export function moveDialogueNodes(
  dialogue: DialogueDocument,
  moved: ReadonlyArray<{ id: string; position: { x: number; y: number } }>,
): DialogueDocument {
  if (moved.length === 0) return dialogue;
  const byId = new Map(moved.map((entry) => [entry.id, entry.position]));
  const resolved = resolveDialogueNodePositions(dialogue);
  return {
    ...dialogue,
    nodes: dialogue.nodes.map((node) => {
      const updated = byId.get(node.id);
      const pos = updated
        ? { x: Math.round(updated.x), y: Math.round(updated.y) }
        : (node.editor?.position ?? resolved.get(node.id));
      if (!updated && node.editor?.position) return node;
      return {
        ...node,
        editor: {
          ...(node.editor ?? {}),
          ...(pos ? { position: pos } : {}),
        },
      };
    }),
  };
}

export function connectDialogueNodes(
  dialogue: DialogueDocument,
  sourceId: string,
  sourcePin: string,
  targetId: string,
): DialogueDocument {
  if (sourceId === targetId) return dialogue;
  const source = dialogue.nodes.find((node) => node.id === sourceId);
  const target = dialogue.nodes.find((node) => node.id === targetId);
  if (!source || !target || source.type === 'comment' || target.type === 'comment') {
    return dialogue;
  }

  return {
    ...dialogue,
    nodes: dialogue.nodes.map((node) => {
      if (node.id !== sourceId) return node;
      if ((node.type === 'line' || node.type === 'action') && sourcePin === 'next') {
        return { ...node, next: targetId };
      }
      if (node.type === 'jump' && sourcePin === 'next') {
        return { ...node, targetDialogueId: null, targetNodeId: targetId };
      }
      if (node.type === 'choice' && sourcePin.startsWith('opt:')) {
        const optionId = sourcePin.slice(4);
        return {
          ...node,
          options: node.options.map((option) =>
            option.id === optionId ? { ...option, targetNodeId: targetId } : option,
          ),
        };
      }
      return node;
    }),
  };
}

export function disconnectDialogueEdges(
  dialogue: DialogueDocument,
  edgeIds: ReadonlySet<string>,
): DialogueDocument {
  if (edgeIds.size === 0) return dialogue;
  const edges = buildDialogueGraphEdges(dialogue).filter((edge) => edgeIds.has(edge.id));
  if (edges.length === 0) return dialogue;

  let nodes = dialogue.nodes;
  for (const edge of edges) {
    nodes = nodes.map((node) => {
      if (node.id !== edge.source) return node;
      if ((node.type === 'line' || node.type === 'action') && edge.sourcePin === 'next') {
        return node.next === edge.target ? { ...node, next: null } : node;
      }
      if (node.type === 'jump' && edge.sourcePin === 'next') {
        return !node.targetDialogueId && node.targetNodeId === edge.target
          ? { ...node, targetNodeId: '' }
          : node;
      }
      if (node.type === 'choice' && edge.sourcePin.startsWith('opt:')) {
        const optionId = edge.sourcePin.slice(4);
        return {
          ...node,
          options: node.options.map((option) =>
            option.id === optionId && option.targetNodeId === edge.target
              ? { ...option, targetNodeId: '' }
              : option,
          ),
        };
      }
      return node;
    });
  }

  return { ...dialogue, nodes };
}

export function deleteDialogueGraphSelection(
  dialogue: DialogueDocument,
  nodeIds: ReadonlySet<string>,
  edgeIds: ReadonlySet<string>,
): DialogueDocument {
  let next = disconnectDialogueEdges(dialogue, edgeIds);
  if (nodeIds.size > 0) {
    next = removeNodesWithCleanup(next, new Set(nodeIds));
  }
  return next;
}

export function insertDialogueGraphNode(
  dialogue: DialogueDocument,
  nodeType: DialogueNodeType,
  position: { x: number; y: number },
  connectFrom?: { nodeId: string; handleType: 'source' | 'target'; pin: string },
): { dialogue: DialogueDocument; insertedNodeId: string } {
  const created = createNodeByType(nodeType, dialogue, {
    position: { x: Math.round(position.x), y: Math.round(position.y) },
  });
  let next: DialogueDocument = {
    ...dialogue,
    startNodeId: ensureValidStartNodeId([...dialogue.nodes, created], dialogue.startNodeId || created.id),
    nodes: [...dialogue.nodes, created],
  };

  if (connectFrom && nodeType !== 'comment') {
    if (connectFrom.handleType === 'source') {
      next = connectDialogueNodes(next, connectFrom.nodeId, connectFrom.pin, created.id);
    } else if (created.type === 'line' || created.type === 'action' || created.type === 'jump') {
      next = connectDialogueNodes(next, created.id, 'next', connectFrom.nodeId);
    } else if (created.type === 'choice' && created.options.length > 0) {
      next = connectDialogueNodes(
        next,
        created.id,
        optionPin(created.options[0].id),
        connectFrom.nodeId,
      );
    }
  }

  return { dialogue: next, insertedNodeId: created.id };
}

export function insertNodeIntoDialogueEdge(
  dialogue: DialogueDocument,
  nodeId: string,
  edgeId: string,
): DialogueDocument {
  const node = dialogue.nodes.find((entry) => entry.id === nodeId);
  if (!node || (node.type !== 'line' && node.type !== 'action')) return dialogue;
  const edges = buildDialogueGraphEdges(dialogue);
  const edge = edges.find((entry) => entry.id === edgeId);
  if (!edge || edge.source === nodeId || edge.target === nodeId) return dialogue;

  // Close the dragged node's old linear gap if it had a single incoming and outgoing edge.
  const incoming = edges.filter((entry) => entry.target === nodeId);
  const outgoing = edges.filter((entry) => entry.source === nodeId);
  if (incoming.length > 1 || outgoing.length > 1) return dialogue;

  let next = dialogue;
  if (incoming.length === 1 && outgoing.length === 1) {
    next = connectDialogueNodes(next, incoming[0].source, incoming[0].sourcePin, outgoing[0].target);
  } else if (incoming.length === 1) {
    next = disconnectDialogueEdges(next, new Set([incoming[0].id]));
  }

  next = connectDialogueNodes(next, edge.source, edge.sourcePin, nodeId);
  next = connectDialogueNodes(next, nodeId, 'next', edge.target);
  return next;
}

export function copyDialogueGraphSelection(
  dialogue: DialogueDocument,
  selectedIds: ReadonlySet<string>,
): DialogueClipboard {
  const positions = resolveDialogueNodePositions(dialogue);
  const nodes = dialogue.nodes
    .filter((node) => selectedIds.has(node.id))
    .map((node) =>
      structuredClone({
        ...node,
        editor: {
          ...(node.editor ?? {}),
          position: positions.get(node.id) ?? { x: 50, y: 60 },
        },
      }),
    );
  return { nodes };
}

export function pasteDialogueGraphSelection(
  dialogue: DialogueDocument,
  clipboard: DialogueClipboard,
  offset = 48,
): { dialogue: DialogueDocument; pastedIds: string[] } {
  if (!clipboard.nodes.length) return { dialogue, pastedIds: [] };
  const workingNodes = [...dialogue.nodes];
  const idMap = new Map<string, string>();

  for (const original of clipboard.nodes) {
    const freshId = nextNodeId(workingNodes);
    idMap.set(original.id, freshId);
    workingNodes.push({ ...original, id: freshId });
  }

  const pastedNodes: DialogueNode[] = [];
  const allSoFar = [...dialogue.nodes];

  for (const original of clipboard.nodes) {
    const freshId = idMap.get(original.id)!;
    const basePos = original.editor?.position ?? { x: 50, y: 60 };
    const editor = {
      position: { x: Math.round(basePos.x + offset), y: Math.round(basePos.y + offset) },
    };

    let cloned: DialogueNode;
    if (original.type === 'line') {
      cloned = {
        ...original,
        id: freshId,
        msgKey: suggestMsgKey(dialogue.id, allSoFar),
        next: original.next ? (idMap.get(original.next) ?? null) : null,
        editor,
      };
    } else if (original.type === 'action') {
      cloned = {
        ...original,
        id: freshId,
        next: original.next ? (idMap.get(original.next) ?? null) : null,
        editor,
      };
    } else if (original.type === 'choice') {
      cloned = {
        ...original,
        id: freshId,
        options: original.options.map((option, idx) => ({
          ...option,
          msgKey: suggestMsgKey(dialogue.id, allSoFar, `c${idx + 1}`),
          targetNodeId: idMap.get(option.targetNodeId) ?? '',
        })),
        editor,
      };
    } else if (original.type === 'jump') {
      cloned = {
        ...original,
        id: freshId,
        targetNodeId: original.targetDialogueId
          ? original.targetNodeId
          : (idMap.get(original.targetNodeId) ?? ''),
        editor,
      };
    } else {
      cloned = { ...original, id: freshId, editor };
    }

    pastedNodes.push(cloned);
    allSoFar.push(cloned);
  }

  return {
    dialogue: {
      ...dialogue,
      nodes: [...dialogue.nodes, ...pastedNodes],
    },
    pastedIds: pastedNodes.map((node) => node.id),
  };
}
