import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Box, IconButton, Text } from '@chakra-ui/react';
import { FiMove, FiChevronsUp } from 'react-icons/fi';
import type { BakeView } from '../../../lib/buildings/exteriorBake';
import type { ExteriorPickPixels } from './ArchitecturePreview';

type Point = { x: number; y: number };
type Drag = { pointer: number; from: Point; to: Point; handle: ExteriorHandle['kind'] };
type Edit = { offset: Point; heightDelta?: number; problem?: string; commit?: () => void };
export interface ExteriorHandle {
  kind: 'move' | 'height';
  name: string;
  at: Point;
  step: number;
  edit: (delta: Point) => Edit | undefined;
}
const tileDelta = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero', maximumFractionDigits: 2 });
const zero = { x: 0, y: 0 };
const directions: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};

export interface ExteriorEditing {
  selected?: { id: string; bounds?: Point & { width: number; depth: number }; handles?: ExteriorHandle[] };
  onSelect: (id: string | undefined) => void;
}

export function ExteriorSelectionOverlay({ editing, view, pixels, modelDepth, ready }: {
  editing: ExteriorEditing; view: BakeView; pixels: ExteriorPickPixels | undefined; modelDepth: number; ready: boolean;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const mask = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { width, height, pixel } = view;
  const { selected } = editing;
  const selectedId = selected?.id;
  useLayoutEffect(() => setDrag(null), [view, selectedId, ready]);
  const number = pixels && selected ? pixels.ids.indexOf(selected.id) + 1 : 0;
  useLayoutEffect(() => {
    if (!number || !pixels) return;
    const canvas = mask.current!;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(width, height);
    for (let i = 0; i < pixels.pixels.length; i++) {
      if (pixels.pixels[i] !== number) continue;
      const edge = i % width === 0 || i % width === width - 1 || pixels.pixels[i - 1] !== number ||
        pixels.pixels[i + 1] !== number || pixels.pixels[i - width] !== number || pixels.pixels[i + width] !== number;
      image.data[4 * i] = 86;
      image.data[4 * i + 1] = 240;
      image.data[4 * i + 2] = 221;
      image.data[4 * i + 3] = edge ? 215 : 60;
    }
    context.putImageData(image, 0, 0);
  }, [width, height, number, pixels]);

  const at = (event: PointerEvent): Point => {
    const rect = overlay.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * width / rect.width, y: (event.clientY - rect.top) * height / rect.height };
  };
  const activeHandle = drag && selected?.handles?.find(({ kind }) => kind === drag.handle);
  const editAt = (handle: ExteriorHandle, from: Point, to: Point) =>
    handle.edit({ x: (to.x - from.x) * pixel, y: (to.y - from.y) * pixel });
  const edit = drag && activeHandle ? editAt(activeHandle, drag.from, drag.to) : undefined;
  const offset = edit?.offset ?? zero;
  const move = edit?.heightDelta === undefined ? offset : zero;
  const across = (x: number) => `${100 * x / (pixel * width)}%`;
  const down = (y: number) => `${100 * y / (pixel * height)}%`;
  const left = (x: number) => across(x - view.left);
  const top = (y: number) => down(view.top + y - modelDepth);
  const dragX = activeHandle ? left(activeHandle.at.x + offset.x) : '';
  const dragY = activeHandle ? top(activeHandle.at.y + offset.y) : '';

  return <Box ref={overlay} position="absolute" inset={0} tabIndex={0} role="group"
    aria-label="Game camera selection" aria-busy={!ready} opacity={ready ? 1 : 0}
    pointerEvents={ready ? 'auto' : 'none'} cursor={drag ? 'grabbing' : 'crosshair'}
    onPointerDown={(event) => {
      if (event.button !== 0 || drag) return;
      const { x, y } = at(event);
      const index = x >= 0 && y >= 0 && x < width && y < height && pixels
        ? pixels.pixels[Math.floor(y) * width + Math.floor(x)] : 0;
      editing.onSelect(index ? pixels?.ids[index - 1] : undefined);
    }}
    onPointerMove={(event) => {
      if (drag?.pointer === event.pointerId) setDrag({ ...drag, to: at(event) });
    }}
    onPointerUp={(event) => {
      if (drag?.pointer !== event.pointerId) return;
      if (activeHandle) editAt(activeHandle, drag.from, at(event))?.commit?.();
      setDrag(null);
    }}
    onPointerCancel={() => setDrag(null)} onLostPointerCapture={() => setDrag(null)}
    onKeyDown={(event) => {
      if (event.key !== 'Escape') return;
      if (drag) setDrag(null);
      else editing.onSelect(undefined);
      event.stopPropagation();
    }}>
    {number > 0 && <Box as="canvas" ref={mask} aria-hidden pointerEvents="none"
      position="absolute" w="full" h="full" left={across(move.x)} top={down(move.y)} style={{ imageRendering: 'pixelated' }} />}
    {selected?.bounds && <Box aria-hidden pointerEvents="none" position="absolute" border="1px dashed" borderColor="teal.200"
      left={left(selected.bounds.x + move.x)} top={top(selected.bounds.y + move.y)}
      w={across(selected.bounds.width)} h={down(selected.bounds.depth)} />}
    {selected?.handles?.map((handle) => {
      const shift = handle.kind === activeHandle?.kind ? offset : zero;
      return <IconButton key={handle.kind} icon={handle.kind === 'height' ? <FiChevronsUp /> : <FiMove />}
        aria-label={handle.name} size="xs" colorScheme="teal" title={`${handle.name}. Drag or use the arrow keys.`}
        position="absolute" left={left(handle.at.x + shift.x)} top={top(handle.at.y + shift.y)}
        transform="translate(-50%, -50%)" cursor={drag ? 'grabbing' : 'grab'} style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag) return;
          event.stopPropagation();
          const from = at(event);
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ pointer: event.pointerId, from, to: from, handle: handle.kind });
        }}
        onKeyDown={(event) => {
          const step = directions[event.key];
          if (!step || drag || !ready) return;
          event.preventDefault();
          handle.edit({ x: step.x * handle.step, y: step.y * handle.step })?.commit?.();
        }} />
    })}
    {activeHandle && <Text position="absolute" pointerEvents="none" whiteSpace="nowrap" transform="translateX(-50%)"
        left={`clamp(68px, ${dragX}, 100% - 68px)`} top={`clamp(0px, ${dragY} + 18px, 100% - 24px)`}
        px={2} py={0.5} bg="editorPanelBg" color="editorText" borderWidth="1px" borderColor="editorShellBorder"
        borderRadius="sm" fontSize="xs" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {edit?.problem ?? (edit?.heightDelta === undefined ? `X ${tileDelta.format(offset.x)} · Y ${tileDelta.format(offset.y)} tiles`
          : `Height ${tileDelta.format(edit.heightDelta)} tiles`)}
      </Text>}
  </Box>;
}
