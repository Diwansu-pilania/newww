import { useEffect, useRef, useState } from "react";

/** Form state that survives reloads/disconnects in localStorage until cleared on successful submit. */
export function useDraft<T>(key: string, initial: T) {
  const storageKey = `draft:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) return { ...initial, ...JSON.parse(raw).value };
    } catch {
      /* ignore */
    }
    return initial;
  });
  const [savedAt, setSavedAt] = useState<number | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? "null")?.at ?? null;
    } catch {
      return null;
    }
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      const at = Date.now();
      localStorage.setItem(storageKey, JSON.stringify({ at, value }));
      setSavedAt(at);
    }, 400);
    return () => clearTimeout(t);
  }, [value, storageKey]);
  const clear = () => {
    localStorage.removeItem(storageKey);
    setSavedAt(null);
    setValue(initial);
  };
  return { value, setValue, savedAt, clear, patch: (p: Partial<T>) => setValue((v) => ({ ...v, ...p })) };
}
