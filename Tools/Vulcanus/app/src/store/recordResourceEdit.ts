/** Consecutive edits to one resource within 800 ms share an undo step. */
export function recordResourceEdit<T extends { id: string }>(
  lastEditAt: Map<string, number>,
  past: T[],
  before: T,
) {
  const now = Date.now();
  const previous = lastEditAt.get(before.id);
  lastEditAt.set(before.id, now);
  if (past.length && previous !== undefined && now - previous < 800) return;
  past.push(before);
  if (past.length > 50) past.shift();
}
