"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, request } from "./client-api";

export function useRemote<T>(url: string | null) {
  const [response, setResponse] = useState<{ url: string; data?: T; error?: string }>();
  const newest = useRef(0);

  const reload = useCallback(async (signal?: AbortSignal) => {
    if (!url) return;
    const sequence = ++newest.current;
    try {
      const data = await request<T>(url, { signal });
      if (!signal?.aborted && sequence === newest.current) setResponse({ url, data });
    } catch (error) {
      if (!signal?.aborted && sequence === newest.current) {
        setResponse((previous) => ({
          url,
          data: previous?.url === url ? previous.data : undefined,
          error: errorText(error),
        }));
      }
    }
  }, [url]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  return {
    data: response?.url === url ? response?.data : undefined,
    error: response?.url === url ? response?.error : undefined,
    loading: url !== null && response?.url !== url,
    reload,
  };
}
