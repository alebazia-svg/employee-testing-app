import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFiscalTransactions} from '../lib/terminal-fiscal-transaction-report';
import {bankOperationKey,canonicalFiscalKey,type MatchingAuditRecord,type OneCCheck,type OfdReceipt} from '../lib/terminal-fiscal-matching';
import {buildDailyFiscalReport, excludeDocumentsForEarlierPayments, type DailyFiscalEvidence} from '../lib/terminal-fiscal-daily-report';
const at='2026-10-12T09:00:00Z';
const check:OneCCheck={sourceRef:'c',sourceType:'sale_check',operationType:'sale',dateTime:at,cashRegisterRef:'kkm',kktRegistrationNumber:'k',totalKopecks:10000,electronicKopecks:10000,cashier:{ref:'m',name:'Магомед'},cardPayments:[],items:[],fiscalState:'confirmed',fiscalStateMeaning:'data_state_only',fiscalDriveNumber:'fn',fiscalDocumentNumber:'fd',fiscalSign:'fp'};
const receipt:OfdReceipt={...check,receiptAt:at,operationType:1,fiscalDriveNumber:'fn',fiscalDocumentNumber:'fd',fiscalSign:'fp'};
function part():DailyFiscalEvidence{const bank={terminalKey:'t',rrn:'r',transactionDate:at,amountKopecks:10000,type:'Debit' as const};return {bankOperations:[bank],oneCChecks:[structuredClone(check)],ofdReceipts:[structuredClone(receipt)],complete:{bank:true,oneC:true,ofd:true},records:[{matchingKey:'test',version:'mvp-1.7',evaluatedAt:at,graceUntil:at,candidateCount:1,sourceCheckedAt:{tbank:at,oneC:at,ofd:at},amountKopecks:10000,bankOperationKey:bankOperationKey(bank),oneCCheckKey:'c',status:'confirmed',reasonCode:'MATCH_CONFIRMED',sourceCompleteness:{tbank:true,oneC:true,ofd:true},history:[],evidence:{bankTransactionDate:at}} as MatchingAuditRecord]};}
const build=(parts:DailyFiscalEvidence[])=>buildFiscalTransactions({from:new Date('2026-10-12T00:00:00+03:00'),to:new Date('2026-10-13T00:00:00+03:00'),parts});
test('renders one row across three exact sources and deduplicates repeated source packets',()=>{const p=part(),r=build([p,structuredClone(p)]);assert.equal(r.length,1);assert.equal(r[0].status,'matched');assert.equal(r[0].manager,'Магомед');assert.equal(r[0].oneC.length,1);assert.equal(r[0].ofd.length,1);});
test('complete day totals with fiscal proof establish coverage without inventing an exact assignment',()=>{const p=part();delete p.records[0].oneCCheckKey;p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';const r=build([p]);assert.equal(r.length,1);assert.equal(r[0].status,'covered');assert.equal(r[0].message,'Сумма покрыта');});
test('a late check and OFD receipt remain beside the original payment with actual dates',()=>{const p=part();p.oneCChecks[0].dateTime='2026-10-13T10:00:00Z';p.ofdReceipts[0].receiptAt='2026-10-13T10:00:00Z';const r=build([p]);assert.equal(r.length,1);assert.equal(r[0].ofd[0].at,'2026-10-13T10:00:00Z');});
test('an acquiring document without a fiscal check is clearly distinguished',()=>{const p=part();p.oneCChecks[0].sourceType='acquiring_operation';p.oneCChecks[0].fiscalState='unconfirmed';p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';p.ofdReceipts=[];assert.equal(build([p])[0].message,'Нет фискального чека');});
test('incomplete bank source never paints a confirmed row green',()=>{const p=part();p.complete.bank=false;assert.equal(build([p])[0].status,'incomplete');});
test('two claimed payments cannot repeat one receipt as two confirmed rows',()=>{const p=part();p.bankOperations.push({...p.bankOperations[0],rrn:'r2'});p.records.push({...p.records[0],bankOperationKey:bankOperationKey(p.bankOperations[1]),status:'needs_review',reasonCode:'ONE_C_CANDIDATE_NOT_FOUND'});p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';const r=build([p]);assert.equal(r.length,1);assert.equal(r[0].bank.length,2);assert.equal(r[0].oneC.length,1);assert.equal(r[0].status,'review');});
test('a unique split hypothesis groups both receipts without inventing a one-to-one receipt',()=>{const p=part();p.oneCChecks[0].electronicKopecks=6000;p.ofdReceipts[0].electronicKopecks=6000;p.oneCChecks.push({...check,sourceRef:'c2',fiscalDocumentNumber:'fd2',electronicKopecks:4000});p.ofdReceipts.push({...receipt,fiscalDocumentNumber:'fd2',electronicKopecks:4000});delete p.records[0].oneCCheckKey;p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';p.records[0].evidence.chain={alternatives:1,payments:[{at,amountKopecks:10000}],checks:p.oneCChecks.map(c=>({ref:c.sourceRef,at,amountKopecks:c.electronicKopecks,refund:false,fiscalDocumentNumber:c.fiscalDocumentNumber!,cashierName:'Магомед'}))};const r=build([p]);assert.equal(r.length,1);assert.equal(r[0].oneC.length,2);assert.equal(r[0].ofd.length,2);assert.equal(r[0].message,'Сумма покрыта');assert.equal(r[0].status,'covered');});
test('multiple chain candidates do not invent a selected group',()=>{const p=part();delete p.records[0].oneCCheckKey;p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';p.records[0].evidence.chain={alternatives:2,payments:[],checks:[]};p.bankOperations[0].amountKopecks=11000;p.records[0].bankOperationKey=bankOperationKey(p.bankOperations[0]);const r=build([p]);assert.equal(r[0].oneC.length,0);assert.equal(r[0].message,'Несколько вариантов');});
test('a grouped sum with a missing OFD receipt stays a review',()=>{const p=part();delete p.records[0].oneCCheckKey;p.records[0].evidence.chain={alternatives:1,payments:[{at,amountKopecks:10000}],checks:[{ref:'c',at,amountKopecks:10000,refund:false,fiscalDocumentNumber:'fd',cashierName:'Магомед'}]};p.ofdReceipts=[];const r=build([p]);assert.equal(r[0].status,'review');assert.equal(r[0].message,'Возможная связь');});
test('two equal payments and two fiscal receipts are covered without choosing an arbitrary receipt order',()=>{const p=part();p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';p.bankOperations.push({...p.bankOperations[0],rrn:'r2'});p.records.push({...p.records[0],bankOperationKey:bankOperationKey(p.bankOperations[1])});p.oneCChecks.push({...check,sourceRef:'c2',fiscalDocumentNumber:'fd2'});p.ofdReceipts.push({...receipt,fiscalDocumentNumber:'fd2'});const r=build([p]);assert.equal(r.length,1);assert.equal(r[0].status,'covered');assert.equal(r[0].bank.length,2);assert.equal(r[0].oneC.length,2);});
test('net equality cannot hide a missing refund and an extra sale',()=>{const p=part();p.records[0].status='needs_review';p.records[0].reasonCode='ONE_C_CANDIDATE_NOT_FOUND';delete p.records[0].oneCCheckKey;p.oneCChecks[0].electronicKopecks=15000;p.ofdReceipts[0].electronicKopecks=15000;p.oneCChecks.push({...check,sourceRef:'ref',operationType:'refund',sourceType:'refund_check',fiscalDocumentNumber:'ref',electronicKopecks:5000});p.ofdReceipts.push({...receipt,operationType:2,fiscalDocumentNumber:'ref',electronicKopecks:5000});assert.ok(build([p]).every(r=>r.status!=='covered'));});

test('exact verified reversal keeps sale and refund visible without a false missing-payment warning',()=>{
 const p=part();p.bankOperations=[];p.records=[];
 const original=p.oneCChecks[0];
 const refund={...original,sourceRef:'refund-linked',originalCheckRef:original.sourceRef,sourceType:'refund_check' as const,operationType:'refund' as const,fiscalDocumentNumber:'refund-fd',dateTime:at};
 p.oneCChecks.push(refund);p.ofdReceipts.push({...p.ofdReceipts[0],operationType:2,fiscalDocumentNumber:'refund-fd'});
 p.reversals=[{originalRef:original.sourceRef,refundRef:refund.sourceRef}];
 const rows=build([p]);assert.equal(rows.length,1);assert.equal(rows[0].message,'Чек отменён возвратом');assert.equal(rows[0].status,'matched');assert.equal(rows[0].bank.length,0);assert.equal(rows[0].oneC.length,2);assert.equal(rows[0].ofd.length,2);assert.equal(rows[0].oneC.reduce((n,c)=>n+c.amountKopecks,0),0);
});

test('shows the acquiring receipt without choosing between two equal terminal payments', () => {
 const p = part();
 Object.assign(p.oneCChecks[0], {electronicKopecks: 200000, totalKopecks: 200000, fiscalDocumentNumber: '3557'});
 Object.assign(p.ofdReceipts[0], {electronicKopecks: 200000, totalKopecks: 200000, fiscalDocumentNumber: '3557'});
 p.bankOperations[0].amountKopecks = 200000;
 p.records[0].amountKopecks = 200000;
 p.records[0].bankOperationKey = bankOperationKey(p.bankOperations[0]);
 const acquiring = {...p.oneCChecks[0], sourceType: 'acquiring_operation' as const, sourceRef: 'acquiring:00OF-000100', fiscalDocumentNumber: '3558'};
 p.oneCChecks.push(acquiring, {...acquiring, sourceRef: 'acquiring:00OF-000099', electronicKopecks: 150000, totalKopecks: 150000, fiscalState: 'unconfirmed', fiscalDocumentNumber: undefined});
 p.ofdReceipts.push({...p.ofdReceipts[0], fiscalDocumentNumber: '3558'});
 p.bankOperations.push({...p.bankOperations[0], rrn: 'second'});
 p.records[0].status = 'needs_review';
 p.records[0].reasonCode = 'ONE_C_CHECK_REUSED';
 p.records.push({...p.records[0], bankOperationKey: bankOperationKey(p.bankOperations[1])});
 const rows = build([p]);
 const fiscalRow = rows.find(row => row.oneC[0]?.key === acquiring.sourceRef);
 assert.equal(fiscalRow?.status, 'review');
 assert.equal(fiscalRow?.message, 'Оплата aQsi не определена');
 assert.equal(fiscalRow?.bank.length, 0);
 assert.deepEqual(fiscalRow?.ofd.map(cell => cell.label), ['Чек № 3558']);
 assert.equal(rows.filter(row => row.ofd.some(cell => cell.label === 'Чек № 3558')).length, 1);
 assert.equal(rows.find(row => row.bank.length === 2)?.status, 'review');
 assert.equal(rows.find(row => row.oneC[0]?.key === 'acquiring:00OF-000099')?.message, 'Нет фискального чека');
});

test('same sum and fiscal number cannot pair acquiring and OFD when the fiscal signature differs', () => {
 const p = part();
 p.oneCChecks[0].sourceType = 'acquiring_operation';
 p.records = [];
 p.bankOperations = [];
 p.ofdReceipts[0].fiscalSign = 'different';
 const rows = build([p]);
 assert.equal(rows.find(row => row.oneC.length)?.message, 'Проверить связь с ОФД');
 assert.equal(rows.find(row => row.oneC.length)?.ofd.length, 0);
 assert.equal(rows.find(row => row.ofd.length)?.oneC.length, 0);
});

test('keeps an exact acquiring receipt separate until its bank payment is confirmed', () => {
 const p = part();
 p.oneCChecks[0].sourceType = 'acquiring_operation';
 p.records[0].status = 'needs_review';
 p.records[0].reasonCode = 'OFD_CANDIDATE_REQUIRES_LINK';
 const unresolved = build([p]);
 assert.equal(unresolved.find(row => row.bank.length)?.ofd.length, 0);
 assert.equal(unresolved.find(row => row.oneC.length)?.message, 'Оплата aQsi не определена');

 p.records[0].status = 'confirmed';
 p.records[0].reasonCode = 'MATCH_CONFIRMED';
 p.records[0].ofdReceiptKey = canonicalFiscalKey(p.ofdReceipts[0])!;
 const confirmed = build([p]);
 assert.equal(confirmed.length, 1);
 assert.equal(confirmed[0].status, 'matched');
 assert.equal(confirmed[0].ofd.length, 1);
});

test('settled end-of-day coverage uses the verified acquiring receipt and leaves an unrelated 1500 open', () => {
 const p = part();
 p.mapping = {oneCCashRegisterRef: 'kkm', kktRegistrationNumber: 'k', terminalKey: 't'};
 const first = p.bankOperations[0];
 first.amountKopecks = 200000;
 p.bankOperations.push({...first, rrn: 'second'});
 for (const item of [p.oneCChecks[0], p.ofdReceipts[0]]) {
   item.electronicKopecks = 200000;
   item.totalKopecks = 200000;
   item.fiscalDocumentNumber = '3557';
 }
 p.records = p.bankOperations.map(bank => ({...p.records[0], bankOperationKey: bankOperationKey(bank),
   amountKopecks: 200000, status: 'needs_review', reasonCode: 'ONE_C_CHECK_REUSED'}));
 p.oneCChecks.push({...p.oneCChecks[0], sourceRef: 'acquiring:00OF-000100',
   sourceType: 'acquiring_operation', cashRegisterRef: '', fiscalDocumentNumber: '3558'});
 p.oneCChecks.push({...p.oneCChecks[1], sourceRef: 'acquiring:00OF-000099',
   electronicKopecks: 150000, totalKopecks: 150000, fiscalState: 'unconfirmed', fiscalDocumentNumber: undefined});
 p.ofdReceipts.push({...p.ofdReceipts[0], fiscalDocumentNumber: '3558'});
 const params = {from: new Date('2026-10-12T00:00:00+03:00'),
   to: new Date('2026-10-13T00:00:00+03:00'), parts: [p], allowSettledAmountCoverage: true};
 const run = () => buildFiscalTransactions(params);

 assert.ok(!build([p]).some(row => row.status === 'covered'));
 const rows = run();
 const covered = rows.find(row => row.status === 'covered');
 assert.equal(covered?.settledAmountCoverage, true);
 assert.equal(covered?.bank.length, 2);
 assert.deepEqual(covered?.ofd.map(cell => cell.label), ['Чек № 3557', 'Чек № 3558']);
 assert.equal(rows.find(row => row.oneC[0]?.key === 'acquiring:00OF-000099')?.status, 'review');
 const report = buildDailyFiscalReport(params);
 assert.equal(report.total.bankKopecks, 400000);
 assert.equal(report.total.oneCKopecks, 400000);
 assert.equal(report.total.ofdKopecks, 400000);
 assert.equal(report.unlinkedAcquiringKopecks, 150000);
 assert.equal(report.rows.find(row => row.key === 'unassigned')?.bankKopecks, 400000);
 const priorDocument = report.transactions.find(row => row.oneC[0]?.key === 'acquiring:00OF-000099')!;
 priorDocument.originalPaymentDay = '2026-10-11';
 excludeDocumentsForEarlierPayments(report);
 assert.equal(report.unlinkedAcquiringCount, 0);
 assert.equal(report.unlinkedAcquiringKopecks, 0);
 assert.equal(report.complete.oneC, true);
 assert.equal(report.total.oneCKopecks, 400000);

 p.oneCChecks[2].electronicKopecks = 200000;
 assert.ok(!run().some(row => row.settledAmountCoverage));
 p.oneCChecks[2].electronicKopecks = 150000;
 p.ofdReceipts[1].receiptAt = '2026-10-13T10:00:00Z';
 assert.ok(!run().some(row => row.settledAmountCoverage));
});
