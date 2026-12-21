import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Box, IconButton, Text } from '@chakra-ui/react';
import { FiMove } from 'react-icons/fi';
import type { BakeView } from '../../../lib/buildings/exteriorBake';
import type { ExteriorFeaturePixels } from './ArchitecturePreview';

type Point = { x: number; y: number };
type Feature = Point & { id: string; name: string; width: number; depth: number; step: number };
type Drag = { pointer: number; from: Point; to: Point };
const tileDelta = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero', maximumFractionDigits: 2 });

export interface ExteriorFeatureEditing {
  selectedId: string | undefined;
  features: Feature[];
  onSelect: (id: string | undefined) => void;
  onMove: (id: string, to: Point) => void;
}

export function ExteriorFeatureOverlay({ editing, view, pixels, modelDepth }: {
  editing: ExteriorFeatureEditing; view: BakeView; pixels: ExteriorFeaturePixels | undefined; modelDepth: number;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const mask = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { width, height, pixel } = view;
  const selected = editing.features.find(({ id }) => id === editing.selectedId);
  const selectedId = selected?.id;
  useLayoutEffect(() => setDrag(null), [view, selectedId]);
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
  const snap = (value: number, step: number) => Math.max(0, Math.round(value / step) * step);
  const destination = (from: Point, to: Point, feature: Feature): Point => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    return { x: dx ? snap(feature.x + dx * pixel, feature.step) : feature.x,
      y: dy ? snap(feature.y + dy * pixel, feature.step) : feature.y };
  };
  const commit = (feature: Feature, to: Point) => {
    if (to.x !== feature.x || to.y !== feature.y) editing.onMove(feature.id, to);
  };
  const position = selected && (drag ? destination(drag.from, drag.to, selected) : selected);
  const offsetX = position && selected ? position.x - selected.x : 0;
  const offsetY = position && selected ? position.y - selected.y : 0;
  const across = (x: number) => `${100 * x / (pixel * width)}%`;
  const down = (y: number) => `${100 * y / (pixel * height)}%`;
  const handle = selected && position && {
    left: across(position.x - view.left + selected.width / 2),
    top: down(view.top + position.y - modelDepth + selected.depth / 2),
  };

  return <Box ref={overlay} position="absolute" inset={0} tabIndex={0} role="group"
    aria-label="Game camera selection" cursor={drag ? 'grabbing' : 'crosshair'}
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
      if (selected) commit(selected, destination(drag.from, at(event), selected));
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
      position="absolute" w="full" h="full" left={across(offsetX)} top={down(offsetY)} style={{ imageRendering: 'pixelated' }} />}
    {selected && position && handle && <>
      <Box aria-hidden pointerEvents="none" position="absolute" border="1px dashed" borderColor="teal.200"
        left={across(position.x - view.left)} top={down(view.top + position.y - modelDepth)}
        w={across(selected.width)} h={down(selected.depth)} />
      <IconButton icon={<FiMove />} aria-label={`Move ${selected.name}`} size="xs" colorScheme="teal"
        title="Drag to move on the ground. Arrow keys nudge the feature."
        position="absolute" left={handle.left} top={handle.top}
        transform="translate(-50%, -50%)" cursor={drag ? 'grabbing' : 'grab'} style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag) return;
          event.stopPropagation();
          const from = at(event);
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ pointer: event.pointerId, from, to: from });
        }}
        onKeyDown={(event) => {
          const direction: Record<string, Point> = {
            ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
            ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
          };
          const step = direction[event.key];
          if (!step || drag) return;
          event.preventDefault();
          commit(selected, { x: step.x ? snap(selected.x + step.x * selected.step, selected.step) : selected.x,
            y: step.y ? snap(selected.y + step.y * selected.step, selected.step) : selected.y });
        }} />
      {drag && <Text position="absolute" pointerEvents="none" whiteSpace="nowrap" transform="translateX(-50%)"
        left={`clamp(68px, ${handle.left}, 100% - 68px)`} top={`clamp(0px, ${handle.top} + 18px, 100% - 24px)`}
        px={2} py={0.5} bg="editorPanelBg" color="editorText" borderWidth="1px" borderColor="editorShellBorder"
        borderRadius="sm" fontSize="xs" style={{ fontVariantNumeric: 'tabular-nums' }}>
        X {tileDelta.format(offsetX)} · Y {tileDelta.format(offsetY)} tiles
      </Text>}
    </>}
  </Box>;
}
