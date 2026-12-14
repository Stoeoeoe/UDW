import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Checkbox, HStack, Text, VStack } from '@chakra-ui/react';
import type { ArchitectureKit, PieceBox } from '../../../lib/buildings/architectureKit';
import { stretchBoxes, type Fit } from '../../../lib/buildings/stretch';
import { fileSystem } from '../../../lib/fileSystem';
import {
  BUILDING_PLAN_GRID_HEX, BUILDING_PLAN_LABEL_HEX, BUILDING_PLAN_SELECTION_HEX,
} from '../../../lib/editorColors';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { fillWithMaterial, materialBitmaps } from './materialPatterns';

type Span = [number, number];
type Stretch = { x?: Span; y?: Span; repeat?: boolean };
type Axis = 'x' | 'y';
type Edge = { axis: Axis; end: 0 | 1 };

const SCALE = 6;
/** Art pixels left clear round a piece's front view. */
const MARGIN = 3;
/** How near an edge of a span, in art pixels, a press picks it up. */
const REACH = 1;
const AXES: { axis: Axis; label: string }[] = [{ axis: 'x', label: 'Across' }, { axis: 'y', label: 'Up' }];

/**
 * A piece's boxes from the front at pixel scale, the nearest last, with its stretch spans as bands: across as a column
 * and up as a row. With `onDrag`, the ends of the spans can be dragged on whole pixels, and `onDrop` keeps the result.
 */
function PieceFront({ kit, boxes, stretch, label, onDrag, onDrop }: {
  kit: ArchitectureKit;
  boxes: PieceBox[];
  stretch: Stretch;
  label: string;
  onDrag?: (stretch: Stretch) => void;
  onDrop?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [dragging, setDragging] = useState<Edge>();
  const ppt = kit.pixelsPerTile;
  const left = Math.floor(Math.min(0, ...boxes.map(({ min }) => min[0] * ppt), ...(stretch.x ?? []))) - MARGIN;
  const right = Math.ceil(Math.max(0, ...boxes.map(({ max }) => max[0] * ppt), ...(stretch.x ?? []))) + MARGIN;
  const bottom = Math.floor(Math.min(0, ...boxes.map(({ min }) => min[1] * ppt), ...(stretch.y ?? []))) - MARGIN;
  const top = Math.ceil(Math.max(0, ...boxes.map(({ max }) => max[1] * ppt), ...(stretch.y ?? []))) + MARGIN;
  const width = (right - left) * SCALE;
  const height = (top - bottom) * SCALE;
  useEffect(() => {
    let current = true;
    const draw = async () => {
      const context = ref.current?.getContext('2d');
      if (!context) return;
      const ordered = [...boxes].sort((a, b) => a.max[2] - b.max[2]);
      const bitmaps = await materialBitmaps(kit, ordered.map(({ material }) => material));
      if (!current) {
        bitmaps.forEach((bitmap) => bitmap?.close());
        return;
      }
      const x = (value: number) => (value - left) * SCALE;
      const y = (value: number) => (top - value) * SCALE;
      context.clearRect(0, 0, width, height);
      context.imageSmoothingEnabled = false;
      // Each span is a band behind the piece, its ends drawn over it.
      const spans = AXES.flatMap(({ axis }) => {
        const span = stretch[axis];
        if (!span) return [];
        const [from, to] = axis === 'x' ? [x(span[0]), x(span[1])] : [y(span[1]), y(span[0])];
        return [{ axis, from, to }];
      });
      context.fillStyle = BUILDING_PLAN_SELECTION_HEX;
      context.globalAlpha = 0.25;
      for (const { axis, from, to } of spans) {
        if (axis === 'x') context.fillRect(from, 0, to - from, height);
        else context.fillRect(0, from, width, to - from);
      }
      context.globalAlpha = 1;
      ordered.forEach(({ min, max }, index) => {
        fillWithMaterial(context, bitmaps[index], SCALE, BUILDING_PLAN_LABEL_HEX);
        context.fillRect(x(min[0] * ppt), y(max[1] * ppt), (max[0] - min[0]) * ppt * SCALE, (max[1] - min[1]) * ppt * SCALE);
        bitmaps[index]?.close();
      });
      // The piece's origin, where it is laid.
      context.fillStyle = BUILDING_PLAN_LABEL_HEX;
      context.fillRect(x(0) - SCALE, y(0) - 1, 2 * SCALE, 2);
      context.fillRect(x(0) - 1, y(0) - SCALE, 2, 2 * SCALE);
      context.strokeStyle = BUILDING_PLAN_GRID_HEX;
      context.strokeRect(0.5, 0.5, width - 1, height - 1);
      context.fillStyle = BUILDING_PLAN_SELECTION_HEX;
      for (const { axis, from, to } of spans) {
        for (const at of [from, to]) {
          if (axis === 'x') context.fillRect(at - 1, 0, 2, height);
          else context.fillRect(0, at - 1, width, 2);
        }
      }
    };
    void draw();
    return () => {
      current = false;
    };
  }, [kit, boxes, stretch, left, top, width, height, ppt]);

  /** Where the pointer is, in art pixels from the piece's origin. */
  const at = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: left + (event.clientX - bounds.left) / SCALE, y: top - (event.clientY - bounds.top) / SCALE };
  };
  const pick = (event: PointerEvent<HTMLCanvasElement>) => {
    const point = at(event);
    const edges = AXES.flatMap(({ axis }) => (stretch[axis] ?? []).map((value, end) =>
      ({ axis, end: end as 0 | 1, distance: Math.abs(point[axis] - value) })));
    const nearest = edges.sort((a, b) => a.distance - b.distance)[0];
    return nearest && nearest.distance <= REACH ? nearest : undefined;
  };
  return (
    <canvas
      ref={ref}
      aria-label={label}
      width={width}
      height={height}
      onPointerDown={onDrag && ((event) => {
        const edge = pick(event);
        if (!edge) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.style.cursor = 'grabbing';
        setDragging(edge);
      })}
      onPointerMove={onDrag && ((event) => {
        if (!dragging) {
          const edge = pick(event);
          event.currentTarget.style.cursor = edge ? (edge.axis === 'x' ? 'ew-resize' : 'ns-resize') : 'default';
          return;
        }
        const span = [...stretch[dragging.axis]!] as Span;
        const value = Math.round(at(event)[dragging.axis]);
        // A span keeps at least one pixel.
        span[dragging.end] = dragging.end === 0 ? Math.min(value, span[1] - 1) : Math.max(value, span[0] + 1);
        if (span[dragging.end] !== stretch[dragging.axis]![dragging.end]) onDrag({ ...stretch, [dragging.axis]: span });
      })}
      onPointerUp={onDrag && (() => {
        if (!dragging) return;
        setDragging(undefined);
        onDrop?.();
      })}
    />
  );
}

/** A number field that keeps what it shows until it is left; empty is `undefined`. */
function PixelInput({ label, value, onCommit }: {
  label: string;
  value: number | undefined;
  onCommit: (value: number | undefined) => void;
}) {
  return (
    <CompactInput
      key={value ?? ''}
      aria-label={label}
      type="number"
      step={1}
      defaultValue={value ?? ''}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      onBlur={(event) => {
        const text = event.currentTarget.value.trim();
        const next = text === '' ? undefined : Number(text);
        if (next !== value) onCommit(next);
      }}
    />
  );
}

const sameStretch = (a: Stretch, b: Stretch) => JSON.stringify(a) === JSON.stringify(b);

/**
 * How a boxed piece stretches, shared by every kit laid from its manifest: its front view with the spans to drag, the
 * spans as numbers, and the piece stretched as a trial.
 */
function StretchEditor({ kit, source, piece }: {
  kit: ArchitectureKit;
  source: string;
  piece: ArchitectureKit['geometry'][number] & { boxes: PieceBox[] };
}) {
  const saved: Stretch = piece.stretch ?? {};
  const [draft, setDraft] = useState<Stretch>(saved);
  const [error, setError] = useState('');
  const [trial, setTrial] = useState<{ x?: number; y?: number }>({});
  const savedKey = JSON.stringify(saved);
  // The manifest reloads after a save, or after Blender exports it again.
  useEffect(() => setDraft(JSON.parse(savedKey) as Stretch), [savedKey]);
  const save = async (next: Stretch) => {
    setDraft(next);
    if (sameStretch(next, saved)) return;
    setError('');
    try {
      await fileSystem.setPieceStretch(source, piece.id, next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setDraft(saved);
    }
  };
  const setEnd = (axis: Axis, end: 0 | 1, value: number | undefined) => {
    const span = draft[axis];
    if (value === undefined) {
      const rest = { ...draft };
      delete rest[axis];
      if (axis === 'x') delete rest.repeat;
      return void save(rest);
    }
    const next: Span = span ? [...span] : end === 0 ? [value, value + 1] : [value - 1, value];
    next[end] = value;
    if (next[0] >= next[1]) return setError('A span runs from low to high.');
    void save({ ...draft, [axis]: next });
  };
  // The trial lays the span across centred where it is, and the span up from its foot, as a doorway is.
  const ppt = kit.pixelsPerTile;
  const fit: Fit = {};
  const lengthOf = (axis: Axis) => {
    const span = draft[axis]!;
    return trial[axis] ?? span[1] - span[0] + 8;
  };
  if (draft.x) {
    const middle = (draft.x[0] + draft.x[1]) / 2;
    const length = lengthOf('x');
    fit.x = { repeat: draft.repeat, span: [draft.x[0] / ppt, draft.x[1] / ppt], to: [(middle - length / 2) / ppt, (middle + length / 2) / ppt] };
  }
  if (draft.y) fit.y = { span: [draft.y[0] / ppt, draft.y[1] / ppt], to: [draft.y[0] / ppt, (draft.y[0] + lengthOf('y')) / ppt] };
  return (
    <VStack align="stretch" spacing={2}>
      <PieceFront kit={kit} boxes={piece.boxes} stretch={draft} label={`${piece.id} from the front`}
        onDrag={setDraft} onDrop={() => void save(draft)} />
      <Text fontSize="xs" color="editorMutedText">
        At {SCALE}× pixel scale, the cross marking the piece's origin. Drag an end of a span on whole pixels: what lies
        beyond a span moves with its end, what crosses it gets longer.
      </Text>
      {AXES.map(({ axis, label }) => (
        <HStack key={axis} align="end" spacing={2}>
          {(['from', 'to'] as const).map((name, end) => (
            <Field key={name} label={`${label} ${name}`}>
              <PixelInput label={`Stretch ${label.toLowerCase()} ${name} (pixels)`} value={draft[axis]?.[end]}
                onCommit={(value) => setEnd(axis, end as 0 | 1, value)} />
            </Field>
          ))}
          {draft[axis] && (
            <Field label="Trial length">
              <PixelInput label={`Trial length ${label.toLowerCase()} (pixels)`} value={lengthOf(axis)}
                onCommit={(value) => setTrial({ ...trial, [axis]: value && value > 0 ? value : undefined })} />
            </Field>
          )}
        </HStack>
      ))}
      {draft.x && (
        <Checkbox size="sm" isChecked={Boolean(draft.repeat)}
          onChange={({ target }) => void save({ ...draft, repeat: target.checked || undefined })}>
          Repeat the span across instead of stretching it
        </Checkbox>
      )}
      {error && <Text role="alert" color="editorDangerText">{error}</Text>}
      {(draft.x || draft.y) && (
        <PieceFront kit={kit} boxes={stretchBoxes(piece.boxes, fit)} stretch={{}} label={`${piece.id} stretched`} />
      )}
    </VStack>
  );
}

/** Settings shared by every kit laid from the same manifest; written into the manifest, not the kit. */
export function KitGlobalControls({ kit, source }: { kit: ArchitectureKit; source: string }) {
  const boxed = kit.geometry.filter((piece): piece is typeof piece & { boxes: PieceBox[] } => Boolean(piece.boxes));
  const [selected, setSelected] = useState(boxed.find(({ stretch }) => stretch)?.id ?? boxed[0]?.id ?? '');
  const piece = boxed.find(({ id }) => id === selected) ?? boxed[0];
  return (
    <VStack align="stretch" spacing={3}>
      <Text fontSize="xs" color="editorMutedText">
        Shared by every kit laid from {source}; changes are saved into it at once.
      </Text>
      {piece ? (
        <>
          <Field label="Stretching piece" helperText="Pieces made only of boxes can stretch where they are laid.">
            <CompactSelect aria-label="Stretching piece" value={piece.id} onChange={(event) => setSelected(event.target.value)}>
              {boxed.map(({ id, stretch }) => <option key={id} value={id}>{stretch ? `${id} (stretches)` : id}</option>)}
            </CompactSelect>
          </Field>
          <StretchEditor key={piece.id} kit={kit} source={source} piece={piece} />
        </>
      ) : (
        <Text fontSize="xs" color="editorMutedText">The manifest has no piece made only of boxes.</Text>
      )}
    </VStack>
  );
}
