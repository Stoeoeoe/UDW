import { MarkerType, type Edge } from '@xyflow/react';
import { canonicalVariableType } from '../../../lib/cutsceneVariables';

export function typedGraphEdge(
  { id, source, target, kind, sourcePin, targetPin }: {
    id: string;
    source: string;
    target: string;
    kind: 'data' | 'execution';
    sourcePin: string;
    targetPin: string;
  },
  dataType: string,
): Edge {
  const channel = kind === 'data' ? 'data' : 'exec';
  return {
    id,
    source,
    target,
    sourceHandle: `${channel}:${sourcePin}`,
    targetHandle: `${channel}:${targetPin}`,
    className: kind === 'data' ? `data pin-${canonicalVariableType(dataType || 'string')}` : 'execution',
    markerEnd: kind === 'execution' ? { type: MarkerType.ArrowClosed, width: 13, height: 13 } : undefined,
  };
}

