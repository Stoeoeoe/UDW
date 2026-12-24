import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  useReactFlow,
  type Node,
  type NodeChange,
  type EdgeChange,
  type OnConnectStartParams,
  type OnConnectEnd,
} from '@xyflow/react';
import type { GraphCommand } from './GraphEditorToolbar';
import { focusGraphOnPointerDown, isGraphDeleteKey } from './graphKeyboard';

/** Shared canvas gestures and commands. Editors supply authored mutations and compatible node types. */
export function useGraphEditor<N extends Node>({
  nodes,
  edges,
  disabled = false,
  supportsCommand,
  canOpenPicker,
  singleSelection,
  inspectNode,
  canDeleteSelection,
  history,
  run,
  move,
  insertable,
  initialNode,
}: {
  nodes: readonly { id: string }[];
  edges: readonly { id: string; source: string; target: string; kind?: string }[];
  disabled?: boolean;
  supportsCommand?: (command: GraphCommand) => boolean;
  canOpenPicker?: (from?: OnConnectStartParams) => boolean;
  singleSelection?: {
    id: string | null;
    onChange: (id: string | null) => void;
    inspectEdgeTarget?: boolean;
  };
  inspectNode?: (id: string) => void;
  canDeleteSelection?: (nodes: ReadonlySet<string>, edges: ReadonlySet<string>) => boolean;
  history?: (command: 'undo' | 'redo') => void;
  run?: (command: GraphCommand) => void;
  move: (nodes: { id: string; position: { x: number; y: number } }[], edge?: string) => void;
  insertable?: (node: N) => boolean;
  /** Selected when the editor opens. */
  initialNode?: string | null;
}) {
  const flow = useReactFlow<N>();
  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialNode ? [initialNode] : []),
  );
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const [picker, setPicker] = useState<{
    x: number;
    y: number;
    position: { x: number; y: number };
    from?: OnConnectStartParams;
  }>();
  const connecting = useRef<OnConnectStartParams>();
  const droppingPin = useRef(false);
  const dragging = useRef(false);
  const wires = useRef<{ id: string; points: { x: number; y: number }[] }[]>([]);
  const insertionTarget = useRef<string>();
  const [insertionEdge, setInsertionEdge] = useState<string>();
  const hasEditableSelection = canDeleteSelection?.(selected, selectedEdges) ?? false;
  const showPicker = (clientX: number, clientY: number, from?: OnConnectStartParams) => {
    if (disabled || canOpenPicker?.(from) === false) return false;
    const rect = root.current!.getBoundingClientRect();
    setPicker({
      x: Math.max(0, Math.min(rect.width - 320, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height - 410, clientY - rect.top)),
      position: flow.screenToFlowPosition({ x: clientX, y: clientY }),
      from,
    });
    return true;
  };
  const clear = () => {
    setPicker(undefined);
    setSelected(new Set());
    setSelectedEdges(new Set());
    singleSelection?.onChange(null);
  };
  const command = (cmd: GraphCommand) => {
    if (supportsCommand?.(cmd) === false || (disabled && cmd !== 'fit')) return;
    if (cmd === 'delete' && !hasEditableSelection) return;
    if (cmd === 'add') {
      const rect = root.current!.getBoundingClientRect();
      showPicker(rect.left + rect.width / 2, rect.top + 70);
    } else if (cmd === 'fit') void flow.fitView({ padding: 0.15, duration: 200 });
    else if (history && (cmd === 'undo' || cmd === 'redo')) history(cmd);
    else run?.(cmd);
  };
  const onConnectEnd: OnConnectEnd = (event, state) => {
    const from = connecting.current;
    connecting.current = undefined;
    if (disabled || state.isValid || state.toNode || !from) return;
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!showPicker(point.clientX, point.clientY, from)) return;
    droppingPin.current = true;
    setTimeout(() => {
      droppingPin.current = false;
    }, 0);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'Escape') {
      clear();
      root.current?.focus();
      return;
    }
    if (
      (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]') ||
      e.altKey
    )
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (mod && key === 'a') {
      if (singleSelection) return;
      setSelected(new Set(nodes.map((n) => n.id)));
      setSelectedEdges(new Set(edges.map((e) => e.id)));
    } else {
      const cmd: GraphCommand | undefined = mod
        ? (
            {
              c: 'copy',
              v: 'paste',
              d: 'duplicate',
              z: e.shiftKey ? 'redo' : 'undo',
              y: 'redo',
            } as const
          )[key]
        : isGraphDeleteKey(e)
          ? 'delete'
          : key === 'f'
            ? 'fit'
            : e.shiftKey && key === 'l'
              ? 'layout'
              : undefined;
      if (!cmd || supportsCommand?.(cmd) === false) return;
      command(cmd);
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const onPointerDownCapture = (e: PointerEvent) => focusGraphOnPointerDown(e, root);
  const canvasProps = {
    ...(singleSelection && { multiSelectionKeyCode: null, selectionKeyCode: null }),
    onNodeClick: (event: React.MouseEvent, node: N) => {
      if (singleSelection) {
        setPicker(undefined);
        setSelectedEdges(new Set());
        singleSelection.onChange(node.id);
      } else if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
        setSelected(new Set([node.id]));
      }
      inspectNode?.(node.id);
    },
    onEdgeClick: singleSelection?.inspectEdgeTarget
      ? (_: React.MouseEvent, edge: { target: string }) => singleSelection.onChange(edge.target)
      : undefined,
    onConnectStart: (_: unknown, params: OnConnectStartParams) => {
      setPicker(undefined);
      connecting.current = params;
    },
    onConnectEnd,
    onPaneClick: () => {
      if (!droppingPin.current) clear();
    },
    onPaneContextMenu: (e: MouseEvent | React.MouseEvent) => {
      e.preventDefault();
      showPicker(e.clientX, e.clientY);
    },
    onNodesChange: (changes: NodeChange<N>[]) => {
      const finished = changes.flatMap((c) =>
        c.type === 'position' && c.position && c.dragging === false
          ? [{ id: c.id, position: c.position }]
          : [],
      );
      if (finished.length && !dragging.current) move(finished);
      if (singleSelection) {
        const selection = changes.find((c) => c.type === 'select' && c.selected);
        if (selection?.type === 'select') singleSelection.onChange(selection.id);
      } else if (changes.some((c) => c.type === 'select'))
        setSelected((previous) => {
          const next = new Set(previous);
          for (const c of changes)
            if (c.type === 'select') {
              if (c.selected) next.add(c.id);
              else next.delete(c.id);
            }
          return next;
        });
    },
    onEdgesChange: (changes: EdgeChange[]) => {
      if (changes.some((c) => c.type === 'select'))
        setSelectedEdges((previous) => {
          const next = new Set(previous);
          for (const c of changes)
            if (c.type === 'select') {
              if (c.selected) next.add(c.id);
              else next.delete(c.id);
            }
          return next;
        });
    },
    onNodeDragStart: (_: unknown, node: N, moved: N[]) => {
      dragging.current = true;
      wires.current =
        moved.length === 1 && insertable?.(node)
          ? edges.flatMap((edge) => {
              if (edge.kind !== 'execution' || edge.source === node.id || edge.target === node.id)
                return [];
              const element = [
                ...root.current!.querySelectorAll<SVGGElement>('.react-flow__edge'),
              ].find((el) => el.dataset.id === edge.id);
              const path = element?.querySelector<SVGPathElement>('.react-flow__edge-path');
              if (!path) return [];
              const points = [];
              const total = path.getTotalLength();
              for (let length = 0; length <= total; length += 10) {
                const point = path.getPointAtLength(length);
                points.push({ x: point.x, y: point.y });
              }
              return [{ id: edge.id, points }];
            })
          : [];
    },
    onNodeDrag: (event: MouseEvent | TouchEvent, node: N, moved: N[]) => {
      let nearest: string | undefined;
      if (moved.length === 1 && insertable?.(node)) {
        const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
        const point = flow.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY });
        let distance = 28 / flow.getZoom();
        for (const edge of wires.current)
          for (const sample of edge.points) {
            const next = Math.hypot(sample.x - point.x, sample.y - point.y);
            if (next < distance) {
              distance = next;
              nearest = edge.id;
            }
          }
      }
      insertionTarget.current = nearest;
      setInsertionEdge(nearest);
    },
    onNodeDragStop: (_: unknown, __: N, moved: N[]) => {
      dragging.current = false;
      move(moved, insertionTarget.current);
      wires.current = [];
      insertionTarget.current = undefined;
      setInsertionEdge(undefined);
    },
    deleteKeyCode: null,
    nodesDraggable: !disabled,
    nodesConnectable: !disabled,
    edgesReconnectable: false,
    minZoom: 0.2,
    maxZoom: 1.8,
  };
  return {
    root,
    selected,
    setSelected,
    selectedEdges,
    setSelectedEdges,
    picker,
    setPicker,
    clear,
    insertionEdge,
    singleSelection,
    canvasProps,
    rootProps: { tabIndex: 0, onKeyDown, onPointerDownCapture },
    command,
    supportsCommand,
    disabled,
    hasEditableSelection,
  };
}
