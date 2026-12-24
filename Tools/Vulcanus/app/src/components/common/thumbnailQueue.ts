let queue: Promise<unknown> = Promise.resolve();

/** Draws one thumbnail at a time, skipping those that scrolled out of view while they waited. */
export function queueThumbnail<T>(signal: AbortSignal, draw: () => T | Promise<T>): Promise<T | undefined> {
  const next = queue.then(() => (signal.aborted ? undefined : draw()));
  queue = next.catch(() => undefined);
  return next;
}
