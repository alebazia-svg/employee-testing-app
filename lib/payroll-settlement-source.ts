import 'server-only';
import { readZalinaAgreement, ZALINA_FIRST_ISSUE_DATE, type ZalinaAgreementRead } from './payroll-zalina-agreement';
import { readPayrollCashWindow } from './payroll-one-c-payments';
import { payrollSettlementWindow } from './payroll-settlement-window';
import { getPayrollOneCBalances, getPayrollOneCCashPayments, getPayrollOneCLedger, getPayrollOneCAdvances } from './payroll-one-c-control-source';
import { createPayrollAdvanceCache } from './payroll-advance-cache';
import { createPersonalPayrollSourceCache } from './payroll-personal-source-cache';

// Next may load this service through separate route bundles (and reload it in
// development). Keep the bounded cache once per server process, not per bundle.
const processCache = globalThis as typeof globalThis & {
  __moboPayrollAdvanceReadV1?: ReturnType<typeof createPayrollAdvanceCache>;
  __moboPersonalPayrollSourceV1?: ReturnType<typeof createPersonalPayrollSourceCache>;
};
export const readPersonalPayrollAdvances = processCache.__moboPayrollAdvanceReadV1
  ??= createPayrollAdvanceCache(getPayrollOneCAdvances);

// A dedicated private reader leaves ADMIN's refresh/error semantics unchanged.
export const readPersonalPayrollSettlementSource = processCache.__moboPersonalPayrollSourceV1
  ??= createPersonalPayrollSourceCache(async (period, today) => {
    const [cash, ledger] = await Promise.all([
      getPayrollOneCCashPayments(`${period}-01`, today),
      getPayrollOneCLedger(`${period}-01`, today),
    ]);
    return { cash, ledger };
  });

export type PriorPayrollSettlementMonth = { cash: Awaited<ReturnType<typeof getPayrollOneCCashPayments>>; ledger: Awaited<ReturnType<typeof getPayrollOneCLedger>> };
type Result = { previousMonth?: PriorPayrollSettlementMonth; balance: Awaited<ReturnType<typeof getPayrollOneCBalances>> | null; cash: Awaited<ReturnType<typeof getPayrollOneCCashPayments>>; ledger: Awaited<ReturnType<typeof getPayrollOneCLedger>>; periodKey: string };
const cache = new Map<string, { at: number; value: Result }>();
const pending = new Map<string, Promise<Result>>();

export class PayrollSettlementReadError extends Error {
  constructor(public readonly source: 'balances' | 'cash' | 'accruals') { super(source); }
}

// Shared read-only source, not an employee-to-ADMIN HTTP call. No database writes.
export async function readPayrollSettlementSource(periodKey: string, today: string, refresh = false, includeBalance = true, includePreviousMonth = false, archivedPrevious?: { value: PriorPayrollSettlementMonth; revision: number }): Promise<Result> {
  const window = payrollSettlementWindow(periodKey, today);
  if (!window) throw Error('Invalid payroll period');
  const key = `${periodKey}:${today}:${includeBalance}:${includePreviousMonth}:${archivedPrevious?.revision ?? 0}`;
  const saved = cache.get(key);
  if (!refresh && saved && Date.now() - saved.at < 300000) return saved.value;
  let task = pending.get(key);
  if (!task) {
    task = (async () => {
      // Private monthly projection does not need the all-period debt report.
      const balance = includeBalance ? await getPayrollOneCBalances(today).catch(() => { throw new PayrollSettlementReadError('balances'); }) : null;
      const previousMonthRead = includePreviousMonth && periodKey >= '2026-11'
        ? archivedPrevious?.value ?? readPreviousSettlementMonth(periodKey) : undefined;
      const [cash, ledger, previousMonth] = await Promise.all([
        (includePreviousMonth ? readPayrollCashWindow(window.dateFrom, window.dateTo, getPayrollOneCCashPayments)
          : getPayrollOneCCashPayments(window.dateFrom, window.dateTo))
          .catch(() => { throw new PayrollSettlementReadError('cash'); }),
        getPayrollOneCLedger(window.dateFrom, window.dateTo)
          .catch(() => { throw new PayrollSettlementReadError('accruals'); }),
        previousMonthRead,
      ]);
      const value = { balance, cash, ledger, periodKey, previousMonth };
      if (cache.size >= 24) cache.delete(cache.keys().next().value!);
      cache.set(key, { at: Date.now(), value });
      return value;
    })().finally(() => pending.delete(key));
    pending.set(key, task);
  }
  return task;
}

async function readPreviousSettlementMonth(period: string): Promise<PriorPayrollSettlementMonth> {
  const [year, month] = period.split('-').map(Number);
  const from = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const [cash, ledger] = await Promise.all([
    getPayrollOneCCashPayments(from, to).catch(() => { throw new PayrollSettlementReadError('cash'); }),
    getPayrollOneCLedger(from, to).catch(() => { throw new PayrollSettlementReadError('accruals'); }),
  ]);
  return { cash, ledger };
}

const agreementCache = new Map<string, { at: number; value: ZalinaAgreementRead }>();
const agreementReads = new Map<string, Promise<ZalinaAgreementRead>>();

export async function readPayrollAgreementHistory(cash: Result['cash'], today: string, refresh = false,
  archivedCash?: (period: string) => Promise<Result['cash'] | undefined>) {
  if (today < ZALINA_FIRST_ISSUE_DATE || cash.dateFrom <= ZALINA_FIRST_ISSUE_DATE) return readZalinaAgreement(cash);
  const key = `${today}:${cash.dateFrom}:${Boolean(archivedCash)}`;
  const cached = agreementCache.get(key);
  if (!refresh && cached && Date.now() - cached.at < 300000) return cached.value;
  let pendingRead = agreementReads.get(key);
  if (!pendingRead) {
    pendingRead = (async () => {
      if (!archivedCash) return readZalinaAgreement(await readPayrollCashWindow(ZALINA_FIRST_ISSUE_DATE, today, getPayrollOneCCashPayments));
      const documents = [...cash.documents];
      for (let from = ZALINA_FIRST_ISSUE_DATE; from < cash.dateFrom;) {
        const [year, month] = from.split('-').map(Number);
        const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
        const monthCash = await archivedCash(from.slice(0, 7)) ?? await getPayrollOneCCashPayments(from, to);
        documents.push(...monthCash.documents);
        from = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
      }
      return readZalinaAgreement({ ...cash, dateFrom: ZALINA_FIRST_ISSUE_DATE, documents });
    })().then(value => {
      if (agreementCache.size >= 24) agreementCache.delete(agreementCache.keys().next().value!);
      agreementCache.set(key, { at: Date.now(), value });
      return value;
    }).finally(() => agreementReads.delete(key));
    agreementReads.set(key, pendingRead);
  }
  return pendingRead;
}
