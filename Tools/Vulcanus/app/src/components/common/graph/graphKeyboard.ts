import type { KeyboardEvent, PointerEvent, RefObject } from 'react';

export function isGraphDeleteKey(event: KeyboardEvent) {
  return (
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    (event.key === 'Delete' || event.key === 'Backspace')
  );
}

export function focusGraphOnPointerDown(event: PointerEvent, root: RefObject<HTMLDivElement>) {
  if (
    !(event.target as Element).closest('input, textarea, select, button, [contenteditable="true"]')
  )
    root.current?.focus({ preventScroll: true });
}
