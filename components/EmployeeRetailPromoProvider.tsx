'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useEmployeePayrollSnapshots } from './EmployeePayrollSnapshots';
import { useEmployeePreview } from './EmployeePreviewProvider';
import { unseenEmployeeRetailPromoSales, type EmployeeRetailPromoLive, type EmployeeRetailPromoSale } from '@/lib/payroll-retail-promo-live-view';
import { retailPromoPeriodDates } from '@/lib/payroll-retail-promo-period';
import { startVisibleSync } from '@/lib/visible-sync';

const period = retailPromoPeriodDates.from.slice(0, 7);
const emptySales: readonly EmployeeRetailPromoSale[] = [];
type ReadState = 'loading' | 'ready' | 'failed' | 'denied';
type RetailPromoState = {
  live?: EmployeeRetailPromoLive;
  readState: ReadState;
  newSales: readonly EmployeeRetailPromoSale[];
  markViewed: (sales: readonly EmployeeRetailPromoSale[]) => void;
  retry: () => void;
};
const Context = createContext<RetailPromoState | null>(null);

function readSeen(key: string) {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set<string>(Array.isArray(value) ? value.filter(entry => typeof entry === 'string' && /^[\w-]{43}$/.test(entry)) : []);
  } catch {
    return new Set<string>();
  }
}

export function EmployeeRetailPromoProvider({ participant, employeeId, today, payrollOpen, children }: {
  participant: boolean; employeeId: number; today: string; payrollOpen: boolean; children: ReactNode;
}) {
  const preview = useEmployeePreview();
  const inspection = Boolean(preview);
  const request = preview?.request ?? fetch;
  const store = useEmployeePayrollSnapshots();
  const remember = store?.rememberPromo;
  const storageKey = `mobo-retail-promo-viewed-v1:${period}:${employeeId}`;
  const active = participant && today >= retailPromoPeriodDates.from && today <= retailPromoPeriodDates.through;
  const canRead = participant && today >= retailPromoPeriodDates.from && today.startsWith(period + '-') && (active || payrollOpen);
  const [readState, setReadState] = useState<ReadState>('loading');
  const [freshSales, setFreshSales] = useState<readonly EmployeeRetailPromoSale[]>(emptySales);
  const [seen, setSeen] = useState<ReadonlySet<string>>();
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount(n => n + 1), []);

  useEffect(() => {
    if (!active) return;
    if (inspection) { setSeen(new Set()); return; }
    const mergeSeen = () => {
      const stored = readSeen(storageKey);
      setSeen(previous => new Set([...(previous ?? []), ...stored]));
    };
    mergeSeen();
    const onStorage = (event: StorageEvent) => { if (event.key === storageKey) mergeSeen(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [active, inspection, storageKey]);

  const markViewed = useCallback((sales: readonly EmployeeRetailPromoSale[]) => {
    const keys = new Set([...(seen ?? []), ...sales.map(sale => sale.key)]);
    if (!inspection) {
      // Only opaque acknowledgement markers are stored here. Private amounts and documents remain volatile.
      for (const key of readSeen(storageKey)) keys.add(key);
      try { localStorage.setItem(storageKey, JSON.stringify([...keys])); } catch { /* use the current session */ }
    }
    setSeen(keys);
  }, [seen, inspection, storageKey]);

  useEffect(() => {
    if (!canRead || !remember) return;
    let stopped = false;
    let flight: AbortController | undefined;
    setReadState(state => state === 'denied' ? state : 'loading');
    const stop = startVisibleSync(async () => {
      const controller = new AbortController();
      flight = controller;
      const timer = window.setTimeout(() => controller.abort(), 18_000);
      try {
        const response = await request(`/api/employee/payroll?month=${period}&promoLive=1`, { cache: 'no-store', signal: controller.signal });
        if (stopped) return;
        if ([401, 403, 404, 410].includes(response.status)) {
          remember(undefined);
          setFreshSales(emptySales);
          setReadState('denied');
          return;
        }
        if (!response.ok) throw new Error('Failed to refresh the campaign');
        const value: EmployeeRetailPromoLive = await response.json();
        if (stopped) return;
        if (!Array.isArray(value.postings) || !Array.isArray(value.sales) || !Number.isFinite(Date.parse(value.checkedAt))) {
          throw new Error('Invalid campaign response');
        }
        remember(value);
        if (!value.sourceFallback) setFreshSales(value.sales);
        setReadState(value.sourceFallback ? 'failed' : 'ready');
      } catch {
        if (!stopped) setReadState(state => state === 'denied' ? state : 'failed');
      } finally {
        window.clearTimeout(timer);
      }
    }, 30_000);
    return () => { stopped = true; stop(); flight?.abort(); };
  }, [canRead, request, remember, retryCount]);

  const live = canRead ? store?.promo : undefined;
  const newSales = useMemo(() => active && live && seen ? unseenEmployeeRetailPromoSales(freshSales, seen) : emptySales,
    [active, live, freshSales, seen]);
  const value = useMemo(() => ({ live, readState, newSales, markViewed, retry }), [live, readState, newSales, markViewed, retry]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useEmployeeRetailPromo = () => useContext(Context);
