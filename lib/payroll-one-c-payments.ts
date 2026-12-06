import { FILM_PERSONAL_RECIPIENT_REF, FILM_TRAINEE_NAME, isApprovedFilmRecipientPair, isFilmPersonalName, isTimurOctoberPersonalReceipt, isTimurOctoberRecipient } from './payroll-trainee';
import { parsePayrollAdvanceComment, matchPayrollAdvanceEmployee } from './payroll-one-c-advances';
import type { PayrollBalanceRead } from './payroll-one-c-balances';

export type PayrollCashRead = {
  dateFrom: string; dateTo: string; checkedAt: string;
  documents: { key: string; employeeRef: string; employeeName: string; documentNumber: string;
    documentDate: string; amount: number; comment: string; advancePeriod: string | null; identityConfirmed: boolean }[];
};
// Keep each request below the 1C cash report's range limit. The ledger
// still covers the full selected window, so return complete cash evidence or fail.
export async function readPayrollCashWindow(dateFrom: string, dateTo: string,
  read: (from: string, to: string) => Promise<PayrollCashRead>): Promise<PayrollCashRead> {
  const day = 86_400_000;
  const first = Date.parse(dateFrom);
  const last = Date.parse(dateTo);
  if (!Number.isFinite(first) || !Number.isFinite(last) || first > last) throw new Error('PAYROLL_CASH_DATE');
  if (last - first < 60 * day) return read(dateFrom, dateTo);
  const documents: PayrollCashRead['documents'] = [];
  const keys = new Set<string>();
  let earliestCheck = Infinity;
  for (let cursor = first; cursor <= last; cursor += 60 * day) {
    const from = new Date(cursor).toISOString().slice(0, 10);
    const to = new Date(Math.min(cursor + 59 * day, last)).toISOString().slice(0, 10);
    const part = await read(from, to);
    earliestCheck = Math.min(earliestCheck, Date.parse(part.checkedAt));
    for (const document of part.documents) {
      if (keys.has(document.key)) throw new Error('PAYROLL_CASH_DUPLICATE');
      keys.add(document.key);
      documents.push(document);
    }
  }
  return { dateFrom, dateTo, checkedAt: new Date(earliestCheck).toISOString(), documents };
}

export function parsePayrollCashResponse(value: unknown, dateFrom: string, dateTo: string, checkedAt: string): PayrollCashRead {
  const p = value as Record<string, any>;
  if (!p || p.ok !== true || p.complete !== true || p.mode !== 'read-only' || p.write_operations !== false
    || p.contract_version !== 'payroll-cash-payments-v1' || p.organization_filter !== ''
    || p.date_from !== dateFrom || p.date_to !== dateTo || !Array.isArray(p.rows)
    || p.totals?.rows !== p.rows.length) throw new Error('PAYROLL_CASH_INCOMPLETE');
  const keys = new Set<string>(); let total = 0;
  const documents = p.rows.map((r: Record<string, any>) => {
    if (!r || typeof r.document_ref !== 'string' || !r.document_ref || !Number.isInteger(r.line_number) || r.line_number < 1
      || typeof r.document_number !== 'string' || !r.document_number) throw new Error('PAYROLL_CASH_DOCUMENT');
    const key = `${r.document_ref}:${r.line_number}`;
    if (keys.has(key)) throw new Error('PAYROLL_CASH_DUPLICATE'); keys.add(key);
    const raw = typeof r.document_date === 'string' ? r.document_date : '';
    const m = /^(\d{2})\.(\d{2})\.(\d{4})(?: |$)/.exec(raw);
    const date = m ? `${m[3]}-${m[2]}-${m[1]}` : raw.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0, 10) !== date || date < dateFrom || date > dateTo) throw new Error('PAYROLL_CASH_DATE');
    if (typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount <= 0
      || !Number.isSafeInteger(Math.round(r.amount * 100)) || Math.abs(r.amount * 100 - Math.round(r.amount * 100)) > 0.00001) throw new Error('PAYROLL_CASH_AMOUNT');
    total += Math.round(r.amount * 100);
    if (!Number.isSafeInteger(total)) throw new Error('PAYROLL_CASH_AMOUNT');
    const comments = [r.document_comment, r.line_comment].filter((x): x is string => typeof x === 'string' && !!x.trim());
    const markers = comments.map(parsePayrollAdvanceComment).filter(Boolean);
    const ambiguous = comments.some(x => /аванс/iu.test(x) && !parsePayrollAdvanceComment(x));
    return { key, employeeRef: typeof r.employee_ref === 'string' ? r.employee_ref : '',
      employeeName: typeof r.employee_name === 'string' ? r.employee_name : '',
      identityConfirmed: r.employee_analytics_conflict === false && typeof r.employee_ref === 'string'
        && /^[a-f0-9-]{36}$/i.test(r.employee_ref) && r.employee_ref !== '00000000-0000-0000-0000-000000000000' && !!r.employee_name,
      documentNumber: r.document_number, documentDate: date, amount: Math.round(r.amount * 100) / 100,
      comment: comments.join(' · '), advancePeriod: !ambiguous && new Set(markers).size === 1 ? markers[0]! : null };
  });
  if (typeof p.totals.amount !== 'number' || !Number.isFinite(p.totals.amount)
    || Math.abs(p.totals.amount * 100 - total) > 0.00001) throw new Error('PAYROLL_CASH_TOTAL');
  return { dateFrom, dateTo, checkedAt, documents };
}

// Existing conservative payroll alias rules; ambiguous identities never become a zero balance.
export function resolvePayrollSettlementIdentities(name: string, names: string[], periodKey: string, cash: PayrollCashRead, balance: PayrollBalanceRead,
  ledgerEmployees: {employeeRef: string; employeeName: string}[] = [], priorEmployees: {employeeRef: string; employeeName: string}[] = []) {
  const candidates = [...cash.documents.filter(d => d.identityConfirmed), ...balance.rows, ...ledgerEmployees];
  const octoberTransfer = periodKey === '2026-10' && names.includes(FILM_TRAINEE_NAME)
    && !names.some(isFilmPersonalName) && cash.documents.filter(isTimurOctoberPersonalReceipt).length === 1;
  const match = (d: {employeeName:string;employeeRef:string}) => {
    if (octoberTransfer && d.employeeRef.toLowerCase() === FILM_PERSONAL_RECIPIENT_REF && isFilmPersonalName(d.employeeName)) return FILM_TRAINEE_NAME;
    const source=d.employeeName.trim().toLocaleLowerCase('ru-RU').replace(/ё/g,'е');
    // Confirmed directory labels, not fuzzy name similarity. Ref uniqueness is checked below.
    const alias=source==='татьяна'?'Даудова Татьяна':source==='стажерзакупка'&&periodKey>='2026-10'?'Кумыков Мухаммед':null;
    if(alias&&names.includes(alias)&&!names.some(n=>n!==alias&&n.trim().toLocaleLowerCase('ru-RU').replace(/ё/g,'е')===source))return alias;
    return matchPayrollAdvanceEmployee({ ...d, key: '', documentNumber: '', documentDate: '', amount: 0, periodKey }, names);
  };
  let matched = candidates.filter(d => match(d) === name);
  // A complete 1C response may omit a recipient who had no movements. Use the
  // previous month's verified identity only when current evidence is absent.
  const usePriorIdentity = !matched.length && !cash.documents.some(doc => !doc.identityConfirmed && match(doc) === name);
  if (usePriorIdentity) {
    matched = priorEmployees.filter(doc => match(doc) === name);
  }
  const refs = [...new Set(matched.map(d => d.employeeRef.toLowerCase()))];
  const octoberPair = name === FILM_TRAINEE_NAME && octoberTransfer && refs.length === 2 && refs.every(isTimurOctoberRecipient);
  if (!refs.length || (refs.length !== 1
      && !octoberPair && !(name === FILM_TRAINEE_NAME && isApprovedFilmRecipientPair(matched, periodKey)))) return null;
  // Each source identity must belong solely to this payroll employee.
  for (const ref of refs) {
    const evidence = usePriorIdentity ? [...candidates, ...priorEmployees] : candidates;
    const owners = new Set(evidence.filter(d => d.employeeRef.toLowerCase() === ref).map(match).filter(Boolean));
    if (owners.size !== 1 || !owners.has(name)) return null;
  }
  return refs;
}

// Preserve the single-identity API for callers that cannot combine recipients.
export function resolvePayrollSettlementIdentity(...args: Parameters<typeof resolvePayrollSettlementIdentities>) {
  const refs = resolvePayrollSettlementIdentities(...args);
  return refs?.length === 1 ? refs[0] : null;
}
