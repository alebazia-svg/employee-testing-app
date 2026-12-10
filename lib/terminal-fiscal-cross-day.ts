import {TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS} from './terminal-fiscal-matching';
import type {FiscalTransactionRow} from './terminal-fiscal-transaction-report';

const DAY = 86400000;
export type FiscalClaimDay = {
  transactions: FiscalTransactionRow[];
  complete: boolean;
  completeByTerminal?: ReadonlyMap<string, boolean>;
  settledBankKeys?: ReadonlySet<string>;
};
const dayKey = (time:number) => new Date(time + 3*3600000).toISOString().slice(0,10);
const paymentTerminal = (key: string) => key.split('|', 1)[0];

export function settledGroupAmounts(row: FiscalTransactionRow) {
  const values = [...row.bank, ...row.ofd].map(cell => cell.amountKopecks);
  const sum = (sign: number) => row.bank.filter(bank => Math.sign(bank.amountKopecks) === sign)
    .reduce((total, bank) => total + bank.amountKopecks, 0);
  return new Set([...values, sum(1), sum(-1)].filter(Boolean));
}

function olderPaymentCompetes(target: FiscalTransactionRow, earlier: FiscalClaimDay) {
  const terminal = paymentTerminal(target.bank[0].key);
  const amounts = settledGroupAmounts(target);
  const documentRefs = new Set(target.oneC.map(cell => cell.key));
  const fiscalKeys = new Set(target.ofd.map(cell => cell.key));
  const unresolved = earlier.transactions.filter(row => !successful(row) && row.bank.length > 0);
  if (unresolved.some(row => row.oneC.some(cell => documentRefs.has(cell.key))
    || row.ofd.some(cell => fiscalKeys.has(cell.key)))) return true;
  const earlierPayments = new Map(unresolved.flatMap(row => row.bank
    .filter(bank => paymentTerminal(bank.key) === terminal && !earlier.settledBankKeys?.has(bank.key))
    .map(bank => [bank.key, bank.amountKopecks])));
  // Several older payments can also compose a receipt from the new group.
  for (const amount of earlierPayments.values()) {
    if (amounts.has(amount)) return true;
  }
  for (const amount of amounts) {
    const smaller = [...earlierPayments.values()].filter(value =>
      Math.sign(value) === Math.sign(amount) && Math.abs(value) < Math.abs(amount));
    if (smaller.length > 1 && Math.abs(smaller.reduce((sum, value) => sum + value, 0)) >= Math.abs(amount)) return true;
  }
  return false;
}

const successful = (row:FiscalTransactionRow) => row.status==='matched'||row.status==='covered';

// A later daily amount balance cannot claim a receipt already matched to an
// earlier payment on the same terminal when both receipt records predate it.
function keepsEarlierMatch(owner:FiscalTransactionRow, later:FiscalTransactionRow) {
  if (owner.status !== 'matched' || owner.chain || later.status !== 'covered' || !later.chain) return false;
  if (![owner,later].every(row => row.bank.length === 1 && row.oneC.length === 1 && row.ofd.length === 1
    && Object.values(row.complete).every(Boolean))) return false;
  const payment = owner.bank[0], next = later.bank[0];
  const terminal = payment.key.split('|')[0];
  if (!terminal || !payment.key.includes('|') || !next.key.startsWith(terminal + '|')
    || owner.oneC[0].key !== later.oneC[0].key || payment.amountKopecks <= 0) return false;
  return [owner.oneC[0],owner.ofd[0],next].every(cell => cell.amountKopecks === payment.amountKopecks)
    && [owner.oneC[0],owner.ofd[0]].every(cell =>
      Date.parse(payment.at) < Date.parse(cell.at) && Date.parse(cell.at) < Date.parse(next.at));
}

// Each daily matcher reads fiscal evidence from its Moscow midnight through
// the late window. Only reports capable of reading this actual receipt compete.
export async function checkCrossDayClaims(day:string, rows:FiscalTransactionRow[], load:(day:string)=>Promise<FiscalClaimDay>) {
  const byDay=new Map<string,Map<string,FiscalTransactionRow[]>>();
  for(const row of rows){
    if(!successful(row)||!row.bank.length)continue;
    for(const receipt of row.ofd){
      const receiptDay=dayKey(Date.parse(receipt.at));
      const midnight=Date.parse(receiptDay+'T00:00:00+03:00');
      for(let offset=0;offset<=TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS;offset+=DAY){
        const other=dayKey(midnight-offset);
        if(other===day)continue;
        const keys=byDay.get(other)??new Map<string,FiscalTransactionRow[]>();
        keys.set(receipt.key,[...(keys.get(receipt.key)??[]),row]);
        byDay.set(other,keys);
      }
    }
  }
  const conflict=new Set<FiscalTransactionRow>(),unknown=new Set<FiscalTransactionRow>();
  const competing=new Set<FiscalTransactionRow>();
  for(const [other,keys] of byDay){
      const peer=await load(other).catch(():FiscalClaimDay=>({complete:false,transactions:[]}));
      for (const targets of keys.values()) for (const target of targets) {
        const terminal = paymentTerminal(target.bank[0].key);
        const complete = target.settledAmountCoverage && peer.completeByTerminal
          ? peer.completeByTerminal.get(terminal) === true : peer.complete;
        if (!complete) unknown.add(target);
      }
      if (other < day) {
        const targets = new Set([...keys.values()].flat());
        for (const target of targets) {
          if (target.settledAmountCoverage && olderPaymentCompetes(target, peer)) competing.add(target);
        }
      }
      for(const candidate of peer.transactions){
        if(!candidate.bank.length||!successful(candidate))continue;
        for(const receipt of candidate.ofd)for(const target of keys.get(receipt.key)??[]){
          const differentPayment = candidate.bank.some(bank => !target.bank.some(other => other.key === bank.key));
          if (differentPayment && !keepsEarlierMatch(target, candidate)) conflict.add(target);
        }
      }
  }
  for(const row of new Set([...unknown,...conflict,...competing])){
    row.status='review';
    row.message=conflict.has(row)?'Этот чек указан у оплат за разные дни':competing.has(row)?'Есть возможная связь с оплатой прошлого дня':'Не удалось проверить использование чека за другие дни';
    delete row.timeNote;
  }
  return new Set([...unknown,...conflict,...competing].flatMap(row=>row.bank.map(b=>b.key)));
}

type AcquiringPaymentClaim = {
  oneCSourceRef: string | null;
  bankOperationAt: Date | null;
  status: string;
  reasonCode: string;
  candidateCount: number;
  tbankComplete: boolean;
  oneCComplete: boolean;
  ofdComplete: boolean;
};

/** Link a display-only document row to its original day when the audit has one owner. */
export function annotateLateAcquiringDocuments(day: string, rows: FiscalTransactionRow[], claims: AcquiringPaymentClaim[]) {
  for (const row of rows) {
    if (row.bank.length || row.oneC.length !== 1 || !Object.values(row.complete).every(Boolean)) continue;
    const document = row.oneC[0];
    if (!document.key.startsWith('acquiring-operation:')) continue;
    const owners = claims.filter(claim => claim.oneCSourceRef === document.key);
    if (owners.length !== 1) continue;
    const owner = owners[0];
    if (!owner.bankOperationAt || !owner.tbankComplete || !owner.oneCComplete || !owner.ofdComplete) continue;
    const uniqueDocumentAwaitingReceipt = owner.status === 'needs_review'
      && owner.reasonCode === 'OFD_RECEIPT_NOT_FOUND' && owner.candidateCount === 1;
    if (owner.status !== 'confirmed' && !uniqueDocumentAwaitingReceipt) continue;
    const paymentAt = +owner.bankOperationAt;
    const delay = Date.parse(document.at) - paymentAt;
    if (!Number.isFinite(delay) || delay < 0 || delay > TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS) continue;
    const paymentDay = dayKey(paymentAt);
    if (paymentDay >= day) continue;
    row.originalPaymentDay = paymentDay;
    row.message = 'Связано с оплатой другого дня';
  }
}
