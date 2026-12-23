import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  Controls,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeChange,
  type ReactFlowProps,
} from '@xyflow/react';
import type { useGraphEditor } from './useGraphEditor';

/** Fit after the first node measurements and when the containing panel has a real size. */
export function FitGraphOnOpen() {
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  const initialized = useNodesInitialized();
  const { fitView } = useReactFlow();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !initialized || width <= 1 || height <= 1) return;
    const frame = requestAnimationFrame(() => {
      fitted.current = true;
      void fitView({ padding: 0.12 });
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, height, initialized, width]);
  return null;
}

/** Keep measurements and live drag positions local; authored edits are committed by the workspace. */
export function GraphCanvas<N extends Node, E extends Edge = Edge>({
  nodes = [],
  edges,
  editor,
  gridGap,
  children,
  onNodesChange,
  ...props
}: ReactFlowProps<N, E> & { editor?: ReturnType<typeof useGraphEditor<N>>; gridGap?: number }) {
  const { selected, selectedEdges, insertionEdge } = editor ?? {};
  const singleId = editor?.singleSelection?.id;
  const displayNodes = useMemo(() => nodes.map((node) => {
    const active = singleId !== undefined ? node.id === singleId : selected?.has(node.id);
    return active === undefined ? node : { ...node, selected: active };
  }), [nodes, selected, singleId]);
  const displayEdges = useMemo(() => selectedEdges ? edges?.map((edge) => ({
    ...edge,
    selected: selectedEdges.has(edge.id),
    className: edge.id === insertionEdge
      ? `${edge.className ?? ''} insertion-target`
      : edge.className,
  })) : edges, [edges, selectedEdges, insertionEdge]);
  const [liveNodes, setLiveNodes] = useState(displayNodes);
  useLayoutEffect(() => {
    setLiveNodes((previous) => {
      const byId = new Map(previous.map((node) => [node.id, node]));
      return displayNodes.map((node) => {
        const current = byId.get(node.id);
        return current
          ? {
              ...node,
              measured: current.measured,
              dragging: current.dragging,
              position: current.dragging ? current.position : node.position,
            }
          : node;
      });
    });
  }, [displayNodes]);
  const notifyNodesChanged = editor?.canvasProps.onNodesChange ?? onNodesChange;
  const changeNodes = useCallback(
    (changes: NodeChange<N>[]) => {
      // Dimensions are essential: dropping them resets React Flow's initialization on every drag.
      setLiveNodes((previous) => applyNodeChanges(changes, previous));
      notifyNodesChanged?.(changes);
    },
    [notifyNodesChanged],
  );
  return (
    <ReactFlow {...editor?.canvasProps} {...props} nodes={liveNodes} edges={displayEdges} onNodesChange={changeNodes}>
      {children}
      {editor && <Background gap={gridGap} />}
      {editor && <Controls showInteractive={false} />}
    </ReactFlow>
  );
}
