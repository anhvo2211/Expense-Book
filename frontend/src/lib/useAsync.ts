import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { errorMessage } from "./supabase";

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Run a loader when the screen gains focus (so data is fresh after a save on
 * another screen) and whenever `deps` change.
 */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  useLayoutEffect(() => {
    loadRef.current = load;
  });
  const requestId = useRef(0);

  const reload = useCallback(() => {
    const id = ++requestId.current;
    setLoading(true);
    loadRef.current()
      .then((result) => {
        if (id === requestId.current) {
          setData(result);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (id === requestId.current) setError(errorMessage(e));
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, []);

  // Focus covers the first load; this effect only reacts to later deps changes.
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) reload();
    mounted.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useFocusEffect(reload);

  return { data, error, loading, reload };
}

/** Throw the error of a Supabase response, or return its data (which must be present). */
export function unwrap<R extends { data: unknown; error: unknown }>(res: R): NonNullable<R["data"]> {
  if (res.error) throw res.error;
  if (res.data === null || res.data === undefined) throw new Error("No data returned.");
  return res.data as NonNullable<R["data"]>;
}

/** Like unwrap, for queries where "no row" is a valid answer (maybeSingle). */
export function unwrapMaybe<R extends { data: unknown; error: unknown }>(res: R): R["data"] {
  if (res.error) throw res.error;
  return res.data;
}
