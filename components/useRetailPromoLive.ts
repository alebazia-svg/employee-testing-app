'use client';

import { useEffect, useState } from 'react';
import { startVisibleSync } from '@/lib/visible-sync';

export function useRetailPromoLive<T>(url: string | null, request: (input: string, init?: RequestInit) => Promise<Response> = fetch): T | undefined {
  const [result, setResult] = useState<{ url: string; value: T }>();
  useEffect(() => {
    if (!url) return;
    let flight: AbortController | undefined;
    const stop = startVisibleSync(async () => {
      const controller = new AbortController();
      flight = controller;
      const timer = window.setTimeout(() => controller.abort(), 18000);
      try {
        const response = await request(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) {
          if (!controller.signal.aborted) setResult(undefined);
          return;
        }
        const value: T = await response.json();
        if (!controller.signal.aborted) setResult({ url, value });
      } catch {
        if (!controller.signal.aborted) setResult(undefined);
      } finally {
        window.clearTimeout(timer);
      }
    }, 30000);
    return () => { stop(); flight?.abort(); };
  }, [url, request]);
  return result?.url === url ? result?.value : undefined;
}
