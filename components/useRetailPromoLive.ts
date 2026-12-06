'use client';

import { useEffect, useState } from 'react';
import { startVisibleSync } from '@/lib/visible-sync';

type LiveRead<T> = {
  value?: T;
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
};

type ReadOptions<T> = {
  initialValue?: T;
  isComplete?: (value: T) => boolean;
  keepLastOnFailure?: boolean;
};

export function useRetailPromoLive<T>(url: string | null, options?: ReadOptions<T>): LiveRead<T> {
  const { initialValue, isComplete, keepLastOnFailure = false } = options ?? {};
  const [result, setResult] = useState<(LiveRead<T> & { url: string })>();
  useEffect(() => {
    if (!url) return;
    let flight: AbortController | undefined;
    let stopped = false;
    const stop = startVisibleSync(async () => {
      const controller = new AbortController();
      flight = controller;
      setResult(previous => ({
        url,
        value: previous?.url === url ? previous.value : initialValue,
        status: 'loading',
      }));
      const timer = window.setTimeout(() => controller.abort(), 18000);
      const markUnavailable = (allowLast: boolean) => {
        if (stopped) return;
        setResult(previous => ({
          url,
          value: allowLast && keepLastOnFailure && previous?.url === url ? previous.value : undefined,
          status: 'unavailable',
        }));
      };
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) {
          markUnavailable(response.status !== 401 && response.status !== 403);
          return;
        }
        const value: T = await response.json();
        if (stopped) return;
        if (isComplete && !isComplete(value)) {
          markUnavailable(true);
          return;
        }
        setResult({ url, value, status: 'ready' });
      } catch {
        markUnavailable(true);
      } finally {
        window.clearTimeout(timer);
      }
    }, 30000);
    return () => {
      stopped = true;
      stop();
      flight?.abort();
    };
  }, [url, initialValue, isComplete, keepLastOnFailure]);
  if (!url) return { status: 'idle' };
  return result?.url === url ? result : { status: 'loading', value: initialValue };
}
