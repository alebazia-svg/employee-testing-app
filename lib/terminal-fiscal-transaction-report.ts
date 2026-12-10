import {AMOUNT_COVERED_REASON,fiscalAmountCoverageEligible} from './terminal-fiscal-coverage-policy';
import {bankOperationKey,canonicalFiscalKey,type BankOperation,type OneCCheck,type OfdReceipt,type MatchingAuditRecord} from './terminal-fiscal-matching';
import type {FiscalManager} from './terminal-fiscal-manager';
import type {DailyFiscalEvidence} from './terminal-fiscal-daily-report';
export type FiscalReportCell={key:string;at:string;amountKopecks:number;label:string;cashier?:string;orderNumber?:string;items?:Array<{name:string;quantity:number;sumKopecks:number}>};
export type FiscalTransactionRow={key:string;at:string;manager:string;managerAttribution?:FiscalManager;bank:FiscalReportCell[];oneC:FiscalReportCell[];ofd:FiscalReportCell[];status:'matched'|'covered'|'review'|'incomplete';message:string;reviewHref?:string;chain:boolean;complete:{bank:boolean;oneC:boolean;ofd:boolean};timeNote?:string;settledAmountCoverage?:true;originalPaymentDay?:string};
const receiptKey=(r:OfdReceipt)=>`${r.kktRegistrationNumber}|${canonicalFiscalKey(r)??`${r.receiptAt}|${r.operationType}|${r.totalKopecks}`}`;
export function buildFiscalTransactions(input:{from:Date;to:Date;parts:DailyFiscalEvidence[];allowSettledAmountCoverage?:boolean | ReadonlySet<string>}):FiscalTransactionRow[]{
 const inside=(s:string)=>Date.parse(s)>=+input.from&&Date.parse(s)<+input.to;
 const banks=new Map(input.parts.flatMap(p=>p.bankOperations.map(b=>[bankOperationKey(b),b] as const)));
 const checks=new Map(input.parts.flatMap(p=>p.oneCChecks.filter(c=>c.electronicKopecks!==0).map(c=>[c.sourceRef,c] as const)));
 const receipts=new Map(input.parts.flatMap(p=>p.ofdReceipts.filter(r=>r.electronicKopecks!==0).map(r=>[receiptKey(r),r] as const)));
 const records=new Map(input.parts.flatMap(p=>p.records.map(r=>[r.bankOperationKey,r] as const)));
 const bankPart=(key:string)=>input.parts.filter(p=>p.bankOperations.some(b=>bankOperationKey(b)===key));
 const completeFor=(parts:DailyFiscalEvidence[])=>({bank:parts.length>0&&parts.every(p=>p.complete.bank),oneC:parts.length>0&&parts.every(p=>p.complete.oneC),ofd:parts.length>0&&parts.every(p=>p.complete.ofd)});
 const usedBank=new Set<string>(),usedCheck=new Set<string>(),usedOfd=new Set<string>(),result:FiscalTransactionRow[]=[];
 function exactAcquiringReceipt(c: OneCCheck) {
  const identity = canonicalFiscalKey(c);
  if (c.sourceType !== 'acquiring_operation' || c.fiscalState !== 'confirmed'
    || c.fiscalConflict || !identity || !c.kktRegistrationNumber) return undefined;
  if ([...checks.values()].filter(check => canonicalFiscalKey(check) === identity).length !== 1) return undefined;
  const found = [...receipts.values()].filter(receipt => canonicalFiscalKey(receipt) === identity);
  if (found.length !== 1) return undefined;
  const receipt = found[0];
  return receipt.kktRegistrationNumber === c.kktRegistrationNumber
    && receipt.operationType === (c.operationType === 'refund' ? 2 : 1)
    && receipt.electronicKopecks === c.electronicKopecks && receipt.totalKopecks === c.totalKopecks
    ? receipt : undefined;
 }
 function add(key:string,bs:BankOperation[],cs:OneCCheck[],rs:MatchingAuditRecord[],chain=false,settledAmountCoverage?:true){
  const linked:OfdReceipt[]=[];
  for(const c of cs){const identity=canonicalFiscalKey(c);if(!identity||c.sourceType==='acquiring_operation'&&!settledAmountCoverage)continue;
   const found=[...receipts.values()].filter(f=>canonicalFiscalKey(f)===identity&&f.kktRegistrationNumber===c.kktRegistrationNumber);
   if(found.length===1&&!usedOfd.has(receiptKey(found[0]))){linked.push(found[0]);usedOfd.add(receiptKey(found[0]));}
  }
  // Acquiring documents have no fiscal triple of their own. Use only the
  // unique receipt identity established by the matcher, never a UI amount join.
  if(cs.length===1&&cs[0].sourceType==='acquiring_operation'&&rs.length===1&&rs[0].status==='confirmed'&&rs[0].ofdReceiptKey){
   const found=[...receipts.values()].filter(f=>canonicalFiscalKey(f)===rs[0].ofdReceiptKey);
   const owners=[...records.values()].filter(r=>r.status==='confirmed'&&r.ofdReceiptKey===rs[0].ofdReceiptKey);
   if(found.length===1&&owners.length===1&&!usedOfd.has(receiptKey(found[0]))){linked.push(found[0]);usedOfd.add(receiptKey(found[0]));}
  }
  // The fiscal register can prove the document-to-receipt link independently of a terminal payment.
  if (!bs.length && cs.length === 1 && !linked.length) {
   const receipt = exactAcquiringReceipt(cs[0]);
   const assignedToPayment = receipt && [...records.values()].some(record =>
    record.status === 'confirmed' && record.ofdReceiptKey === canonicalFiscalKey(receipt));
   if (receipt && !assignedToPayment && !usedOfd.has(receiptKey(receipt))) {
    linked.push(receipt);
    usedOfd.add(receiptKey(receipt));
   }
  }
  const acquiringWithoutPayment = !bs.length && cs.length === 1
   && cs[0].sourceType === 'acquiring_operation' && linked.length === 1;
  const parts=bs.length?bs.flatMap(b=>bankPart(bankOperationKey(b))):input.parts.filter(p=>p.oneCChecks.some(c=>cs.some(v=>v.sourceRef===c.sourceRef)));
  const sourceComplete=completeFor(parts);
  const complete={bank:sourceComplete.bank&&rs.every(r=>r.sourceCompleteness?.tbank!==false),oneC:sourceComplete.oneC&&rs.every(r=>r.sourceCompleteness?.oneC!==false),ofd:sourceComplete.ofd&&rs.every(r=>r.sourceCompleteness?.ofd!==false)};
  const allComplete=Object.values(complete).every(Boolean);
  const matched=!chain&&bs.length>0&&rs.length===bs.length&&rs.every(r=>r.status==='confirmed')&&cs.length>0&&linked.length===cs.length;
  const sumBank=bs.reduce((n,b)=>n+(b.type==='Credit'?-1:1)*b.amountKopecks,0),sumChecks=cs.reduce((n,c)=>n+(c.operationType==='refund'?-1:1)*c.electronicKopecks,0);
  const covered=chain&&allComplete&&bs.length>0&&cs.length>0&&linked.length===cs.length&&sumBank===sumChecks;
  const names=[...new Set(cs.map(c=>c.cashier?.name).filter(Boolean))];
  const alternatives=rs.some(r=>(r.evidence?.chain?.alternatives??0)>1||r.reasonCode==='ONE_C_MULTIPLE_CANDIDATES'||r.reasonCode==='OFD_RECEIPT_DUPLICATE');
  const reused=rs.some(r=>r.reasonCode==='ONE_C_CHECK_REUSED');
  const acquiringFiscalIdentity = cs.length === 1 && cs[0].sourceType === 'acquiring_operation'
   && cs[0].fiscalState === 'confirmed' && !cs[0].fiscalConflict && canonicalFiscalKey(cs[0]);
  const message=!allComplete?'Неполные данные':covered?'Сумма покрыта':chain?'Возможная связь':acquiringWithoutPayment?'Оплата aQsi не определена':matched?(cs[0]?.acquiringOrder&&linked[0]?.items.every(i=>i.paymentType===1)?'Предоплата подтверждена':'Совпало'):reused?'Связь неоднозначна':alternatives?'Несколько вариантов':rs.some(r=>r.reasonCode==='OFD_CANDIDATE_REQUIRES_LINK')?'Проверить связь с ОФД':!cs.length?'Нет связи с 1С':acquiringFiscalIdentity?'Проверить связь с ОФД':cs.every(c=>c.sourceType==='acquiring_operation')?(cs.some(c=>c.acquiringOrder)?'Предоплата не подтверждена':'Нет фискального чека'):!linked.length?'Нет связи с ОФД':!bs.length?'Нет связи с оплатой':'Нужна проверка';
  const times=[...bs.map(b=>b.transactionDate),...cs.map(c=>c.dateTime)].sort((a,b)=>Date.parse(a)-Date.parse(b));
  for(const b of bs)usedBank.add(bankOperationKey(b));for(const c of cs)usedCheck.add(c.sourceRef);
  const clockDifference=matched&&rs.length===1?rs[0].evidence?.orderReceiptTimeDifferenceSeconds:undefined;
  const timeNote=clockDifference!==undefined&&Math.abs(clockDifference)>300
   ? `Время кассы ${clockDifference<0?'раньше':'позже'} оплаты на ${Math.floor(Math.abs(clockDifference)/60)} мин ${Math.abs(clockDifference)%60} с. Связь подтверждена по заказу и товарам.`:undefined;
  result.push({key,timeNote,settledAmountCoverage,at:times[0],manager:names.join(', ')||'Не определён',chain,complete,status:!allComplete?'incomplete':matched?'matched':covered?'covered':'review',message,
   bank:bs.map(b=>({key:bankOperationKey(b),at:b.transactionDate,amountKopecks:(b.type==='Credit'?-1:1)*b.amountKopecks,label:b.type==='Credit'?'Возврат':'Оплата'})),
   oneC:cs.map(c=>({key:c.sourceRef,at:c.dateTime,amountKopecks:(c.operationType==='refund'?-1:1)*c.electronicKopecks,cashier:c.cashier?.name,orderNumber:c.acquiringOrder?.number,items:c.acquiringOrder?.items,label:c.sourceType==='acquiring_operation'?`Эквайринг ${c.sourceRef.match(/Эквайринговая операция\s+([^\s|]+)/u)?.[1]??''}`.trim():`${c.operationType==='refund'?'Возврат':'Чек'} № ${c.fiscalDocumentNumber??'—'}`})),
   ofd:linked.map(f=>({key:receiptKey(f),at:f.receiptAt,amountKopecks:(f.operationType===2?-1:1)*f.electronicKopecks,items:cs.some(c=>c.acquiringOrder)?f.items:undefined,label:`${f.operationType===2?'Возврат':'Чек'} № ${f.fiscalDocumentNumber}${f.items.length&&f.items.every(i=>i.paymentType===1)?' · Предоплата 100%':''}`}))});
 }
 // Keep both immutable documents visible as one confirmed reversal chain.
 // Pairs are supplied only by the full three-source exact-reference verifier.
 for(const p of input.parts)for(const pair of p.reversals??[]){
  const original=checks.get(pair.originalRef),refund=checks.get(pair.refundRef);
  if(!original||!refund||refund.originalCheckRef!==original.sourceRef||original.operationType!=='sale'||refund.operationType!=='refund'||original.electronicKopecks!==refund.electronicKopecks||usedCheck.has(original.sourceRef)||usedCheck.has(refund.sourceRef)||!inside(original.dateTime)||!inside(refund.dateTime))continue;
  const ids=[original,refund].map(c=>[...receipts.values()].filter(f=>canonicalFiscalKey(f)===canonicalFiscalKey(c)&&f.kktRegistrationNumber===c.kktRegistrationNumber));
  if(ids.some(fs=>fs.length!==1)||ids[0][0].operationType!==1||ids[1][0].operationType!==2)continue;
  add(`reversal:${refund.sourceRef}`,[],[original,refund],[],true);
  const row=result[result.length-1];
  if(Object.values(row.complete).every(Boolean)){row.status='matched';row.message='Чек отменён возвратом';}
 }
 // A single hypothesis may group payments and receipts, but never marks them confirmed.
 const hypotheses=new Map<string,{bs:BankOperation[];cs:OneCCheck[];record:MatchingAuditRecord}>();
 for(const r of records.values()){
  const chain=r.evidence?.chain,primary=banks.get(r.bankOperationKey);if(!chain||chain.alternatives!==1||!primary)continue;
  const bs=chain.payments.flatMap(p=>{const found=[...banks.values()].filter(b=>b.terminalKey===primary.terminalKey&&b.transactionDate===p.at&&b.amountKopecks===p.amountKopecks&&b.type==='Debit');return found.length===1?found:[];});
  const cs=chain.checks.flatMap(c=>checks.has(c.ref)?[checks.get(c.ref)!]:[]);
  if(!bs.length||bs.length!==chain.payments.length||cs.length!==chain.checks.length||!bs.some(b=>inside(b.transactionDate)))continue;
  const key=[...bs.map(bankOperationKey).sort(),...cs.map(c=>c.sourceRef).sort()].join('::');hypotheses.set(key,{bs,cs,record:r});
 }
 const addHypotheses = () => {
  for (const [key, h] of hypotheses) {
   const overlaps = [...hypotheses.entries()].some(([other, v]) => other !== key
    && (v.bs.some(b => h.bs.some(a => bankOperationKey(a) === bankOperationKey(b)))
      || v.cs.some(c => h.cs.some(a => a.sourceRef === c.sourceRef))));
   if (!overlaps && !h.bs.some(b => usedBank.has(bankOperationKey(b))) && !h.cs.some(c => usedCheck.has(c.sourceRef))) {
    add(key, h.bs, h.cs, [h.record], true);
   }
  }
 };
 if (!input.allowSettledAmountCoverage) addHypotheses();
 // Once exact/unique composition links are set aside, compare the remaining
 // complete workplace/day by sale and refund separately. Balanced leftovers
 // establish amount coverage, not an invented pairing of identical receipts.
 const exactBank=new Set([...records.values()].filter(r=>r.status==='confirmed'&&r.reasonCode!==AMOUNT_COVERED_REASON).map(r=>r.bankOperationKey));
 const exactChecks=new Set([...records.values()].filter(r=>r.status==='confirmed'&&r.reasonCode!==AMOUNT_COVERED_REASON&&r.oneCCheckKey).map(r=>r.oneCCheckKey!));
 for(const p of input.parts){
  if(!p.complete.bank||!p.complete.oneC||!p.complete.ofd)continue;
  const bs=[...new Map(p.bankOperations.filter(b=>inside(b.transactionDate)&&!usedBank.has(bankOperationKey(b))&&!exactBank.has(bankOperationKey(b))&&records.has(bankOperationKey(b))&&fiscalAmountCoverageEligible(records.get(bankOperationKey(b))!)).map(b=>[bankOperationKey(b),b])).values()];
  const allowAcquiring = input.allowSettledAmountCoverage === true
   || (input.allowSettledAmountCoverage && p.mapping && input.allowSettledAmountCoverage.has(p.mapping.terminalKey));
  const cs=[...new Map(p.oneCChecks.filter(c=>inside(c.dateTime)&&!usedCheck.has(c.sourceRef)&&!exactChecks.has(c.sourceRef)&&![...records.values()].some(r=>r.oneCCheckKey===c.sourceRef&&!fiscalAmountCoverageEligible(r)&&r.reasonCode!==AMOUNT_COVERED_REASON)&&(['sale_check','refund_check'].includes(c.sourceType)||allowAcquiring&&exactAcquiringReceipt(c))&&c.electronicKopecks>0).map(c=>[c.sourceRef,c])).values()];
  const includesAcquiring = cs.some(c => c.sourceType === 'acquiring_operation');
  const nativeCashRegisters = new Set(cs.filter(c => c.sourceType !== 'acquiring_operation').map(c => c.cashRegisterRef));
  if(!bs.length||!cs.length||new Set(bs.map(b=>b.terminalKey)).size!==1||nativeCashRegisters.size>1)continue;
  if (includesAcquiring) {
   const mapping = p.mapping;
   if (!mapping || bs.some(b => b.terminalKey !== mapping.terminalKey)
    || input.parts.some(peer => peer !== p && (peer.mapping?.terminalKey === mapping.terminalKey
      || peer.mapping?.kktRegistrationNumber === mapping.kktRegistrationNumber))
    || [...records.values()].some(r => r.status === 'confirmed' && r.reasonCode !== AMOUNT_COVERED_REASON
     && cs.some(c => r.ofdReceiptKey && r.ofdReceiptKey === canonicalFiscalKey(c)))
    || p.bankOperations.some(b => inside(b.transactionDate) && !usedBank.has(bankOperationKey(b))
      && !exactBank.has(bankOperationKey(b)) && !bs.some(v => bankOperationKey(v) === bankOperationKey(b)))) continue;
   const candidateAmounts = new Set(bs.map(b => b.amountKopecks));
   if (p.oneCChecks.some(c => inside(c.dateTime) && !usedCheck.has(c.sourceRef) && !exactChecks.has(c.sourceRef)
    && candidateAmounts.has(c.electronicKopecks) && c.sourceType === 'acquiring_operation' && !exactAcquiringReceipt(c))) continue;
  }
  if(cs.some(c=>{const identity=canonicalFiscalKey(c);const fs=[...receipts.values()].filter(f=>identity&&canonicalFiscalKey(f)===identity&&f.kktRegistrationNumber===c.kktRegistrationNumber);
   return (p.mapping&&c.kktRegistrationNumber!==p.mapping.kktRegistrationNumber)||includesAcquiring&&(!inside(fs[0]?.receiptAt ?? '')||!inside(c.fiscalDateTime??c.dateTime))||c.fiscalState!=='confirmed'||c.fiscalConflict||!identity||[...checks.values()].filter(v=>canonicalFiscalKey(v)===identity).length!==1||fs.length!==1||usedOfd.has(receiptKey(fs[0]))||fs[0].electronicKopecks!==c.electronicKopecks||fs[0].totalKopecks!==c.totalKopecks||fs[0].operationType!==(c.operationType==='refund'?2:1);
  }))continue;
  if(bs.some(b=>b.type==='Other'))continue;
  const bankSales=bs.filter(b=>b.type==='Debit').reduce((n,b)=>n+b.amountKopecks,0),bankRefunds=bs.filter(b=>b.type==='Credit').reduce((n,b)=>n+b.amountKopecks,0);
  const checkSales=cs.filter(c=>c.operationType==='sale').reduce((n,c)=>n+c.electronicKopecks,0),checkRefunds=cs.filter(c=>c.operationType==='refund').reduce((n,c)=>n+c.electronicKopecks,0);
  if(bankSales!==checkSales||bankRefunds!==checkRefunds)continue;
  const key=`day:${bs.map(bankOperationKey).sort().join('::')}`;
  add(key,bs,cs,bs.flatMap(b=>records.has(bankOperationKey(b))?[records.get(bankOperationKey(b))!]:[]),true,includesAcquiring?true:undefined);
 }
 if (input.allowSettledAmountCoverage) addHypotheses();
 for(const [key,b] of banks){
  if(usedBank.has(key)||!inside(b.transactionDate))continue;
  const r=records.get(key);
  const candidate=r?.oneCCheckKey?checks.get(r.oneCCheckKey):undefined;
  const c=candidate && r?.status!=='confirmed' && exactAcquiringReceipt(candidate) ? undefined : candidate;
  // Reused check assignments stay grouped as a review, never repeated as two proven receipts.
  const bs=c?[...banks.values()].filter(v=>!usedBank.has(bankOperationKey(v))&&inside(v.transactionDate)&&records.get(bankOperationKey(v))?.oneCCheckKey===c.sourceRef):[b];
  add(key,bs,c&&!usedCheck.has(c.sourceRef)?[c]:[],bs.flatMap(v=>records.has(bankOperationKey(v))?[records.get(bankOperationKey(v))!]:[]));
 }
 for(const [key,c] of checks)if(!usedCheck.has(key)&&inside(c.dateTime))add(`oneC:${key}`,[],[c],[]);
 for(const [key,f] of receipts)if(!usedOfd.has(key)&&inside(f.receiptAt)){
  const complete=completeFor(input.parts.filter(p=>p.ofdReceipts.some(r=>receiptKey(r)===key)));
  result.push({key:`ofd:${key}`,at:f.receiptAt,manager:'Не определён',bank:[],oneC:[],ofd:[{key,at:f.receiptAt,amountKopecks:(f.operationType===2?-1:1)*f.electronicKopecks,label:`Чек № ${f.fiscalDocumentNumber}`}],status:Object.values(complete).every(Boolean)?'review':'incomplete',message:'Нет связи с 1С',chain:false,complete});
 }
 return result.sort((a,b)=>Number(a.status==='matched'||a.status==='covered')-Number(b.status==='matched'||b.status==='covered')||Date.parse(a.at)-Date.parse(b.at));
}
