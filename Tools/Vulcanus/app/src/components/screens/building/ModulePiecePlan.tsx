import { useRef, useState, type PointerEvent } from 'react';
import { Box, Button, HStack, Text, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { KitAppearance } from '../../../lib/buildings/kitAppearance';

type Module = KitAppearance['modules'][number];
type Point = { x: number; y: number };
type Bounds = { left: number; top: number; right: number; bottom: number };
type Drag = {
  id: string;
  pointer: number;
  origin: Point;
  start: Point;
  scale: Point;
  view: Bounds;
};

const quarterTile = (value: number) => Math.round(value * 4) / 4;
const keySteps: Record<string, Point> = {
  ArrowLeft: { x: -0.25, y: 0 },
  ArrowRight: { x: 0.25, y: 0 },
  ArrowUp: { x: 0, y: -0.25 },
  ArrowDown: { x: 0, y: 0.25 },
};

/** The same quarter turns around the piece origin as the exterior renderer, with south down on the plan. */
function pieceBounds(
  piece: Module['pieces'][number],
  geometry: ArchitectureKit['geometry'][number],
): Bounds {
  const [[west, , north], [east, , south]] = geometry.bounds;
  const { x, y } = piece;
  switch (piece.turn ?? 0) {
    case 1: return { left: x + north, top: y - east, right: x + south, bottom: y - west };
    case 2: return { left: x - east, top: y - south, right: x - west, bottom: y - north };
    case 3: return { left: x - south, top: y + west, right: x - north, bottom: y + east };
    default: return { left: x + west, top: y + north, right: x + east, bottom: y + south };
  }
}

function fitPlan(width: number, depth: number, pieces: Bounds[]): Bounds {
  const left = Math.floor(Math.min(0, ...pieces.map((piece) => piece.left))) - 1;
  const top = Math.floor(Math.min(0, ...pieces.map((piece) => piece.top))) - 1;
  const right = Math.ceil(Math.max(width, ...pieces.map((piece) => piece.right))) + 1;
  const bottom = Math.ceil(Math.max(depth, ...pieces.map((piece) => piece.bottom))) + 1;
  // Keep tiles square in the plan's 2:1 panel, padding the short axis in whole tiles.
  const columns = Math.max(right - left, (bottom - top) * 2);
  const rows = columns / 2;
  const west = left - Math.floor((columns - (right - left)) / 2);
  const north = top - Math.floor((rows - (bottom - top)) / 2);
  return { left: west, top: north, right: west + columns, bottom: north + rows };
}

export function ModulePiecePlan({ module, assets, selected, onSelect, onPreviewMove, onMove, onRotate }: {
  module: Module;
  assets: ArchitectureKit;
  selected: string | null;
  onSelect: (id: string) => void;
  onPreviewMove: (placement: { id: string; to: Point } | null) => void;
  onMove: (id: string, to: Point) => void;
  onRotate: (id: string) => void;
}) {
  const plan = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const width = module.width;
  const depth = module.depth;
  if (!Number.isFinite(width) || !Number.isFinite(depth) || width < 1 || depth < 1)
    return <Text fontSize="xs">Enter the module width and depth to show the plan.</Text>;

  const geometry = new Map(assets.geometry.map((piece) => [piece.id, piece]));
  const pieces = module.pieces.flatMap((piece) => {
    const asset = geometry.get(piece.piece);
    return asset && Number.isFinite(piece.x) && Number.isFinite(piece.y)
      ? [{ piece, bounds: pieceBounds(piece, asset) }] : [];
  });
  const view = drag?.view ?? fitPlan(width, depth, pieces.map(({ bounds }) => bounds));
  const columns = view.right - view.left;
  const rows = view.bottom - view.top;
  const across = (x: number) => `${100 * x / columns}%`;
  const down = (y: number) => `${100 * y / rows}%`;
  const active = module.pieces.find(({ id }) => id === selected);

  const destination = (drag: Drag, event: PointerEvent): Point => ({
    x: drag.origin.x + quarterTile((event.clientX - drag.start.x) * drag.scale.x),
    y: drag.origin.y + quarterTile((event.clientY - drag.start.y) * drag.scale.y),
  });
  const endDrag = () => {
    onPreviewMove(null);
    setDrag(null);
  };

  return (
    <VStack align="stretch" spacing={2}>
      <HStack justify="space-between">
        <Text fontSize="xs" color="editorMutedText">Drag pieces in quarter-tile steps. North is up.</Text>
        {active && <Button size="xs" onClick={() => onRotate(active.id)}>Rotate 90°</Button>}
      </HStack>
      <Box ref={plan} role="group" aria-label="Module piece plan" position="relative" w="full"
        aspectRatio="2 / 1" overflow="hidden" bg="editorPanelBg" borderWidth="1px"
        borderColor="editorShellBorder" borderRadius="md"
        bgImage="linear-gradient(to right, var(--chakra-colors-whiteAlpha-200) 1px, transparent 1px), linear-gradient(to bottom, var(--chakra-colors-whiteAlpha-200) 1px, transparent 1px)"
        bgSize={`${across(1)} ${down(1)}`}
        onPointerMove={(event) => {
          if (drag?.pointer !== event.pointerId) return;
          const to = destination(drag, event);
          const piece = module.pieces.find(({ id }) => id === drag.id);
          if (piece && (to.x !== piece.x || to.y !== piece.y)) onPreviewMove({ id: drag.id, to });
        }}
        onPointerUp={(event) => {
          if (drag?.pointer !== event.pointerId) return;
          const to = destination(drag, event);
          if (to.x !== drag.origin.x || to.y !== drag.origin.y) onMove(drag.id, to);
          endDrag();
        }}
        onPointerCancel={(event) => {
          if (drag?.pointer === event.pointerId) endDrag();
        }}
        onLostPointerCapture={(event) => {
          if (drag?.pointer === event.pointerId) endDrag();
        }}
      >
        <Box position="absolute" pointerEvents="none" left={across(-view.left)} top={down(-view.top)}
          w={across(width)} h={down(depth)} borderWidth="2px" borderColor="whiteAlpha.500"
          borderStyle={module.open ? 'dashed' : 'solid'} />
        {pieces.map(({ piece }) => {
          const isSelected = selected === piece.id;
          const label = `${piece.piece} (${piece.id})`;
          return (
            <Box key={piece.id} as="button" type="button" title={label} aria-label={`Move ${label}`}
              aria-pressed={isSelected} position="absolute" zIndex={isSelected ? 2 : 1}
              left={across(piece.x - view.left)} top={down(piece.y - view.top)}
              transform="translate(-50%, -50%)" minW={6} minH={6} px={1} borderRadius="sm"
              borderWidth="1px" borderColor={isSelected ? 'teal.200' : 'whiteAlpha.600'}
              bg={isSelected ? 'teal.700' : 'editorSidebarBg'} fontSize="xs"
              cursor={drag?.id === piece.id ? 'grabbing' : 'grab'}
              style={{ touchAction: 'none' }}
              onFocus={() => onSelect(piece.id)}
              onClick={() => onSelect(piece.id)}
              onPointerDown={(event) => {
                if (event.button !== 0 || drag) return;
                const target = plan.current!;
                const { clientWidth, clientHeight } = target;
                onSelect(piece.id);
                target.setPointerCapture?.(event.pointerId);
                setDrag({
                  id: piece.id, pointer: event.pointerId, view,
                  origin: { x: piece.x, y: piece.y },
                  start: { x: event.clientX, y: event.clientY },
                  scale: { x: columns / clientWidth, y: rows / clientHeight },
                });
              }}
              onKeyDown={(event) => {
                const step = keySteps[event.key];
                if (!step) return;
                event.preventDefault();
                onMove(piece.id, { x: piece.x + step.x, y: piece.y + step.y });
              }}
            >
              <Text as="span">{piece.id}</Text>
            </Box>
          );
        })}
        {pieces.map(({ piece, bounds }) => (
          <Box key={piece.id} position="absolute" pointerEvents="none"
            left={across(bounds.left - view.left)} top={down(bounds.top - view.top)}
            w={across(bounds.right - bounds.left)} h={down(bounds.bottom - bounds.top)}
            borderWidth="1px" borderColor={selected === piece.id ? 'teal.200' : 'whiteAlpha.400'}
            bg={selected === piece.id ? 'teal.900' : 'whiteAlpha.100'} opacity={0.55} />
        ))}
      </Box>
      {active ? <Text fontSize="xs" color="editorMutedText">{active.piece} · X {active.x} · Y {active.y}</Text>
        : <Text fontSize="xs" color="editorMutedText">{pieces.length ? 'Select a piece to see its coordinates.' : 'Add a kit piece to start placing it.'}</Text>}
    </VStack>
  );
}
