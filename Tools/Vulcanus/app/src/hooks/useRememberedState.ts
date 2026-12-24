import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

const remembered = new Map<string, unknown>();

/**
 * State an editor gets back when its document is opened again, such as the selected quest step. It lasts until the
 * project closes and is never saved. The key names the document, and the component must remount when it changes.
 */
export function useRememberedState<T>(
  key: string,
  initial: () => T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() =>
    remembered.has(key) ? (remembered.get(key) as T) : initial(),
  );
  useEffect(() => {
    remembered.set(key, value);
  }, [key, value]);
  return [value, setValue];
}

export const forgetRememberedState = () => remembered.clear();
