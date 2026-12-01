import 'server-only';
import { readZalinaAgreement, ZALINA_FIRST_ISSUE_DATE, type ZalinaAgreementRead } from './payroll-zalina-agreement';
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

type PriorMonth = { cash: Awaited<ReturnType<typeof getPayrollOneCCashPayments>>; ledger: Awaited<ReturnType<typeof getPayrollOneCLedger>> };
type Result = { previousMonth?: PriorMonth; balance: Awaited<ReturnType<typeof getPayrollOneCBalances>> | null; cash: Awaited<ReturnType<typeof getPayrollOneCCashPayments>>; ledger: Awaited<ReturnType<typeof getPayrollOneCLedger>>; periodKey: string };
const cache = new Map<string, { at: number; value: Result }>();
const pending = new Map<string, Promise<Result>>();

export class PayrollSettlementReadError extends Error {
  constructor(public readonly source: 'balances' | 'cash' | 'accruals') { super(source); }
}

// Shared read-only source, not an employee-to-ADMIN HTTP call. No database writes.
export async function readPayrollSettlementSource(periodKey: string, today: string, refresh = false, includeBalance = true, includePreviousMonth = false): Promise<Result> {
  const window = payrollSettlementWindow(periodKey, today);
  if (!window) throw Error('Invalid payroll period');
  const key = `${periodKey}:${today}:${includeBalance}:${includePreviousMonth}`;
  const saved = cache.get(key);
  if (!refresh && saved && Date.now() - saved.at < 300000) return saved.value;
  let task = pending.get(key);
  if (!task) {
    task = (async () => {
      // Private monthly projection does not need the all-period debt report.
      const balance = includeBalance ? await getPayrollOneCBalances(today).catch(() => { throw new PayrollSettlementReadError('balances'); }) : null;
      const previousMonthRead = includePreviousMonth && periodKey >= '2026-11'
        ? readPreviousSettlementMonth(periodKey) : undefined;
      const [cash, ledger, previousMonth] = await Promise.all([
        getPayrollOneCCashPayments(window.dateFrom, window.dateTo)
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

async function readPreviousSettlementMonth(period: string): Promise<PriorMonth> {
  const [year, month] = period.split('-').map(Number);
  const from = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const [cash, ledger] = await Promise.all([
    getPayrollOneCCashPayments(from, to).catch(() => { throw new PayrollSettlementReadError('cash'); }),
    getPayrollOneCLedger(from, to).catch(() => { throw new PayrollSettlementReadError('accruals'); }),
  ]);
  return { cash, ledger };
}

let agreementCache: { date: string; checkedAt: number; value: ZalinaAgreementRead } | undefined;
const agreementReads = new Map<string, Promise<ZalinaAgreementRead>>();

export async function readPayrollAgreementHistory(cash: Result['cash'], today: string, refresh = false) {
  if (today < ZALINA_FIRST_ISSUE_DATE || cash.dateFrom <= ZALINA_FIRST_ISSUE_DATE) {
    return readZalinaAgreement(cash);
  }
  if (!refresh && agreementCache?.date === today && Date.now() - agreementCache.checkedAt < 300000) {
    return agreementCache.value;
  }
  let pendingRead = agreementReads.get(today);
  if (!pendingRead) {
    pendingRead = getPayrollOneCCashPayments(ZALINA_FIRST_ISSUE_DATE, today)
      .then(readZalinaAgreement)
      .then(value => {
        agreementCache = { date: today, checkedAt: Date.now(), value };
        return value;
      })
      .finally(() => agreementReads.delete(today));
    agreementReads.set(today, pendingRead);
  }
  return pendingRead;
}
