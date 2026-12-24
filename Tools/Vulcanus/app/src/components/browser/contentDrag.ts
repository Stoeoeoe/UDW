import React from 'react';

const DRAG_TYPE = 'application/x-vulcanus-content';

/** Starts dragging browser items, with a label under the pointer that says what is moved. */
export function startContentDrag(event: React.DragEvent, keys: string[], label: string) {
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(keys));
  event.dataTransfer.effectAllowed = 'move';
  const image = document.createElement('div');
  image.textContent = keys.length > 1 ? `${keys.length} items` : label;
  image.style.cssText = 'position:fixed;top:-100px;padding:4px 10px;border-radius:6px;font:13px sans-serif;color:white;background:var(--chakra-colors-blue-600)';
  document.body.append(image);
  event.dataTransfer.setDragImage(image, -12, -8);
  setTimeout(() => image.remove());
}

/** Makes an element take dragged browser items; `over` is true while they hover it. */
export function useContentDrop(onDrop: ((keys: string[]) => void) | undefined) {
  const [over, setOver] = React.useState(false);
  if (!onDrop) return { over: false, dropProps: {} };
  return {
    over,
    dropProps: {
      onDragOver: (event: React.DragEvent) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: React.DragEvent) => {
        setOver(false);
        const keys = event.dataTransfer.getData(DRAG_TYPE);
        if (!keys) return;
        event.preventDefault();
        event.stopPropagation();
        onDrop(JSON.parse(keys) as string[]);
      },
    },
  };
}

export const dropStyle = { outline: '2px dashed', outlineColor: 'blue.300', outlineOffset: '-2px', bg: 'blue.900' } as const;
