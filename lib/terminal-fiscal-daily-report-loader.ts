import {applyFiscalManagers, type FiscalManager} from './terminal-fiscal-manager';
import {loadFiscalManager} from './terminal-fiscal-manager-loader';
import {bankOperationKey, TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS} from './terminal-fiscal-matching';
import 'server-only';
import {loadFiscalSettlementSource} from './terminal-fiscal-settlement-loader';
import {settlementReceiptTotals} from './terminal-fiscal-settlement-receipts';
import {compareFiscalSettlement} from './terminal-fiscal-settlement';
import { prisma } from './prisma';
import { runTerminalFiscalHistoricalDryRun } from './terminal-fiscal-runner';
import { technicalHash } from './terminal-fiscal-sources';
import { buildDailyFiscalReport, excludeDocumentsForEarlierPayments, type DailyFiscalEvidence } from './terminal-fiscal-daily-report';
import {canUseSettledAmountCoverage, TERMINAL_FISCAL_SETTLED_AMOUNT_COVERED} from './terminal-fiscal-day-closure';
import {annotateLateAcquiringDocuments, checkCrossDayClaims} from './terminal-fiscal-cross-day';

import {fiscalReportSources} from './terminal-fiscal-report-sources';

async function readDay(day:string,sources:ReturnType<typeof fiscalReportSources>) {
  const from=new Date(`${day}T00:00:00+03:00`),to=new Date(from.getTime()+86400000);
  const [mappings,workstations]=await Promise.all([
    prisma.terminalFiscalMapping.findMany({where:{isActive:true,effectiveFrom:{lt:to},OR:[{effectiveTo:null},{effectiveTo:{gt:from}}]},select:{id:true,workstationId:true}}),
    prisma.retailWorkstation.findMany({where:{isActive:true,createdAt:{lt:to}},select:{id:true}}),
  ]);
  const results=await Promise.all(mappings.map(async (m): Promise<DailyFiscalEvidence> => {
    try {const r=await runTerminalFiscalHistoricalDryRun({mappingId:m.id,periodFrom:from,periodTo:to,persist:false,includeEvidence:true},sources);
      if(r.acquired&&r.evidence&&r.output)return {...r.evidence,
        oneCChecks:r.evidence.oneCChecks.filter(c=>c.sourceType==='acquiring_operation'
          ? c.cardPayments.some(p=>p.acquiringTerminalRef===r.evidence!.mapping.oneCAcquiringTerminalRef)
          : c.cashRegisterRef===r.evidence!.mapping.oneCCashRegisterRef),
        records:r.output.records} satisfies DailyFiscalEvidence;
    } catch { /* Partial data never becomes a zero-valued confirmed day. */ }
    return {bankOperations:[],oneCChecks:[],ofdReceipts:[],records:[],complete:{bank:false,oneC:false,ofd:false}} satisfies DailyFiscalEvidence;
  }));
  const configurationComplete=workstations.every(w=>mappings.filter(m=>m.workstationId===w.id).length===1);
  return {from,to,mappings,results,configurationComplete};
}

export async function loadDailyFiscalReport(day:string) {
  const sources=fiscalReportSources(day);
  const dayReads = new Map<string, ReturnType<typeof readDay>>();
  const loadDay = (date: string) => {
    const running = dayReads.get(date) ?? readDay(date, sources);
    dayReads.set(date, running);
    return running;
  };
  const settlementSource=loadFiscalSettlementSource(day);
  const {from,to,mappings,results,configurationComplete}=await loadDay(day);
  const base = {from,to,parts:results};
  let report=buildDailyFiscalReport(base);
  const source=await settlementSource;
  const receiptTotals=settlementReceiptTotals(from,to,results);
  const settlement=compareFiscalSettlement(source.raw,{from:source.from,to:source.to,receiptTotals,fiscalKopecks:receiptTotals.rmkKopecks+receiptTotals.acquiringKopecks,fiscalComplete:receiptTotals.complete&&configurationComplete});
  const coverageConditions = {
    closedDay: +to <= Date.now(),
    configurationComplete,
    sourcesComplete: Object.values(report.sourceComplete).every(Boolean),
    fiscalReceiptsComplete: receiptTotals.complete && report.complete.ofd,
    terminalKopecks: report.total.bankKopecks,
    ofdKopecks: report.total.ofdKopecks,
    settlement,
  };
  if (report.unresolved > 0 && canUseSettledAmountCoverage(coverageConditions)) {
    const candidate = buildDailyFiscalReport({...base, allowSettledAmountCoverage: true});
    if (candidate.transactions.some(row => row.settledAmountCoverage && row.status === 'covered')) report = candidate;
  }
  const hasSettledCandidate = report.transactions.some(row => row.settledAmountCoverage);
  const settledReviews = hasSettledCandidate ? await prisma.terminalFiscalEmployeeReview.findMany({
    where: {
      bankOperationAt: { gte: new Date(+from - TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS), lt: from },
      status: 'resolved', reasonCode: TERMINAL_FISCAL_SETTLED_AMOUNT_COVERED,
    },
    select: { matchingHash: true },
  }) : [];
  const settledHashes = new Set(settledReviews.map(review => review.matchingHash));
  const loadClaimDay = async (other: string) => {
    const peer=await loadDay(other);
    const otherReport=buildDailyFiscalReport({from:peer.from,to:peer.to,parts:peer.results});
    const completeByTerminal = new Map<string, boolean>();
    for (const part of peer.results) {
      if (!part.mapping) continue;
      const terminal = part.mapping.terminalKey;
      const unique = peer.results.filter(value => value.mapping?.terminalKey === terminal
        || value.mapping?.kktRegistrationNumber === part.mapping?.kktRegistrationNumber).length === 1;
      completeByTerminal.set(terminal, unique && Object.values(part.complete).every(Boolean));
    }
    const settledBankKeys = new Set(otherReport.transactions.flatMap(row => row.bank
      .map(bank => bank.key).filter(key => settledHashes.has(technicalHash(`terminal-fiscal:${key}`)))));
    return {
      transactions: otherReport.transactions,
      complete: peer.configurationComplete && Object.values(otherReport.sourceComplete).every(Boolean),
      completeByTerminal,
      settledBankKeys,
    };
  };
  const coverageKeys = () => new Set(report.transactions.filter(t=>t.status==='covered').flatMap(t=>t.bank.map(b=>b.key)));
  let coveredKeys = coverageKeys();
  let disputed=await checkCrossDayClaims(day,report.transactions,loadClaimDay);
  if (report.transactions.some(row => row.settledAmountCoverage && row.status !== 'covered')) {
    const eligibleTerminals = new Set(report.transactions
      .filter(row => row.settledAmountCoverage && row.status === 'covered')
      .map(row => row.bank[0].key.split('|', 1)[0]));
    report = buildDailyFiscalReport({...base, allowSettledAmountCoverage: eligibleTerminals.size ? eligibleTerminals : undefined});
    coveredKeys = coverageKeys();
    disputed = await checkCrossDayClaims(day, report.transactions, loadClaimDay);
  }
  if(disputed.size){
    const records=new Map(results.flatMap(p=>p.records.map(r=>[r.bankOperationKey,r] as const)));
    report.unresolved+=Array.from(disputed).filter(key=>coveredKeys.has(key)||records.get(key)?.status==='confirmed').length;
    if(report.status==='balanced')report.status='review';
  }
  const acquiringRefs = report.transactions
    .filter(row => !row.bank.length && row.oneC.length === 1 && row.oneC[0].key.startsWith('acquiring-operation:'))
    .map(row => row.oneC[0].key);
  if (acquiringRefs.length) {
    const claims = await prisma.terminalFiscalMatch.findMany({
      where: { oneCSourceRef: { in: acquiringRefs }, bankOperationAt: { gte: new Date(+from - TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS) } },
      select: {
        oneCSourceRef: true, bankOperationAt: true, status: true, reasonCode: true, candidateCount: true,
        tbankComplete: true, oneCComplete: true, ofdComplete: true,
      },
    });
    annotateLateAcquiringDocuments(day, report.transactions, claims);
    excludeDocumentsForEarlierPayments(report);
  }
  const managers=new Map<string,FiscalManager>();
  for(const transaction of report.transactions){
    // Resolve at each payment's actual instant. Grouped payments must agree.
    if(!transaction.bank.length)continue;
    const trustedChecks=transaction.status==='matched'||(transaction.status==='covered'&&!transaction.settledAmountCoverage) ? transaction.oneC : [];
    const contexts=await Promise.all(transaction.bank.map(async bank=>{
      const mappingIds=[...new Set(results.flatMap((part,index)=>part.bankOperations.some(b=>bankOperationKey(b)===bank.key)?[mappings[index].id]:[]))];
      return loadFiscalManager(prisma,{at:new Date(bank.at),mappingId:mappingIds.length===1?mappingIds[0]:null,cashiers:trustedChecks.flatMap(cell=>results.flatMap(p=>p.oneCChecks).filter(c=>c.sourceRef===cell.key).map(c=>c.cashier))});
    }));
    const unique=new Set(contexts.map(c=>`${c.key}|${c.state}|${c.note}`));
    managers.set(transaction.key,unique.size===1?contexts[0]:{name:transaction.manager,key:'unassigned',state:'conflict' as const,note:'В группе оплат разные ответственные. Проверьте назначения на момент каждой оплаты.'});
  }
  applyFiscalManagers(report,managers);
  if(!configurationComplete){report.complete.bank=false;report.complete.oneC=false;report.complete.ofd=false;report.status='incomplete';}
  const reviews=await prisma.terminalFiscalEmployeeReview.findMany({where:{bankOperationAt:{gte:from,lt:to},status:{in:['admin_review','open']}},select:{id:true,matchingHash:true}});
  for(const movement of report.movements) {
    if(movement.source!=='bank')continue;
    const review=reviews.find(r=>r.matchingHash===technicalHash(`terminal-fiscal:${movement.key}`));
    if(review)movement.reviewHref=`/admin/workday/payment-checks/${review.id}`;
  }
  for(const transaction of report.transactions){
    const review=transaction.bank.map(b=>reviews.find(r=>r.matchingHash===technicalHash(`terminal-fiscal:${b.key}`))).find(Boolean);
    if(review)transaction.reviewHref=`/admin/workday/payment-checks/${review.id}`;
  }
  return {...report,settlement,configurationComplete,updatedAt:new Date().toISOString()};
}
