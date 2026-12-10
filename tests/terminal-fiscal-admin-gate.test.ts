import assert from 'node:assert/strict';
import test from 'node:test';
import { stageFiscalAdminReview, approveFiscalReview, archiveFiscalReviewUnresolved, dismissFiscalReviewAsReconciledDay, fiscalApprovalKey, fiscalArchivedUnresolvedKey, fiscalDayTotalResolutionKey, fiscalProposedRecipients } from '../lib/terminal-fiscal-admin-gate';
import { TERMINAL_FISCAL_OWNER_ARCHIVED_UNRESOLVED, TERMINAL_FISCAL_OWNER_DAY_TOTAL_RESOLVED } from '../lib/terminal-fiscal-day-closure';
import { adminInboxSourceState } from '../lib/admin-operations-view';
import type { MatchingAuditRecord } from '../lib/terminal-fiscal-matching';

function fixture() {
  const reviews: any[] = [], events: any[] = [], notifications: any[] = [], participants: any[] = [];
  const upsert = (rows: any[], key: string) => async ({ where, create, update }: any) => {
    const old = rows.find((r) => r[key] === where[key]);
    if (old) return Object.assign(old, update);
    const row = { id: `${key}-${rows.length}`, ...create }; rows.push(row); return row;
  };
  const db: any = {
    user: { findMany: async () => [{ id: 1 }], findFirst: async ({ where }: any) => where.id === 1 ? { id: 1 } : null },
    terminalFiscalEmployeeReview: {
      findUnique: async ({ where }: any) => reviews.find((r) => where.id ? r.id === where.id : r.reviewKey === where.reviewKey) ?? null,
      upsert: upsert(reviews, 'reviewKey'),
      update: async ({ where, data }: any) => Object.assign(reviews.find((r) => r.id === where.id), data),
      updateMany: async ({ where, data }: any) => { const rows = reviews.filter((r) => r.id === where.id && r.status === where.status); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
    },
    adminInboxEvent: { upsert: upsert(events, 'eventKey'), findUnique: async ({ where }: any) => events.find((r) => r.eventKey === where.eventKey) ?? null },
    adminInboxReceipt: { createMany: async () => ({ count: 1 }) },
    workdayNotification: { upsert: upsert(notifications, 'fingerprint'), updateMany: async ({ where, data }: any) => { notifications.filter((r) => r.reviewId === where.reviewId && (typeof where.status==='string'?r.status===where.status:where.status.in.includes(r.status))).forEach((r) => Object.assign(r, data)); return { count: 0 }; } },
    terminalFiscalReviewParticipant: { deleteMany: async () => { participants.length = 0; }, createMany: async ({ data }: any) => participants.push(...data) },
    terminalFiscalMatch: { findUnique: async () => null },
    workDayEntry: { findMany: async () => [4,5].map((userId) => ({ userId, startedAt: new Date('2026-09-02T14:00Z'), endedAt: null, user: { name: `Сотрудник ${userId}` } })) },
    $transaction: async (fn: any) => fn(db),
  };
  const record = { matchingKey: 'sample', mappingId: 'map', status: 'needs_review', reasonCode: 'ONE_C_CANDIDATE_NOT_FOUND', operationType: 'sale',
    amountKopecks: 30000, evaluatedAt: '2026-09-03T18:00:00Z', evidence: { bankTransactionDate: '2026-09-02T13:02:09Z' } } as MatchingAuditRecord;
  return { db, record, reviews, events, notifications, participants };
}

test('missing and incomplete checks go to ADMIN only, without duplicate events', async () => {
  const f = fixture();
  await stageFiscalAdminReview(f.db, f.record);
  await stageFiscalAdminReview(f.db, { ...f.record, status: 'unavailable', reasonCode: 'SOURCE_OFD_INCOMPLETE' });
  assert.equal(f.reviews.length, 1); assert.equal(f.events.length, 1);
  assert.equal(f.reviews[0].status, 'admin_review'); assert.equal(f.reviews[0].employeeId, 1);
  assert.equal(f.notifications.length, 0); assert.equal(f.participants.length, 0);
});
test('no alert before fifteen minutes and no alert for confirmed payment', async () => {
  const f = fixture();
  await stageFiscalAdminReview(f.db, { ...f.record, evaluatedAt: '2026-09-02T13:10:00Z' });
  await stageFiscalAdminReview(f.db, { ...f.record, status: 'confirmed' });
  assert.equal(f.events.length, 0);
});
test('one explicit approval notifies the displayed day participants once', async () => {
  const f = fixture(); await stageFiscalAdminReview(f.db, f.record);
  const id = f.reviews[0].id;
  await approveFiscalReview(f.db, id, 1, [4,5], () => 'standard copy');
  await approveFiscalReview(f.db, id, 1, [4,5], () => 'standard copy');
  assert.equal(f.notifications.length, 2); assert.equal(f.participants.length, 2);
  assert.equal(f.reviews[0].status, 'open'); assert.equal(f.reviews[0].assignmentScope, 'retail_day');
  assert.equal(f.events.filter((e) => e.eventKey === fiscalApprovalKey(id)).length, 1);
  await stageFiscalAdminReview(f.db, f.record);
  assert.equal(f.reviews[0].status, 'open'); assert.equal(f.notifications.length, 2);
});
test('changed recipients, no shift and non-admin cannot forward', async () => {
  const f = fixture(); await stageFiscalAdminReview(f.db, f.record); const id = f.reviews[0].id;
  await assert.rejects(approveFiscalReview(f.db, id, 5, [4,5], () => ''), /FORBIDDEN/);
  await assert.rejects(approveFiscalReview(f.db, id, 1, [4], () => ''), /RECIPIENTS_CHANGED/);
  f.db.workDayEntry.findMany = async () => [];
  await assert.rejects(approveFiscalReview(f.db, id, 1, [], () => ''), /NO_RECIPIENTS/);
  assert.equal(f.notifications.length, 0);
});
test('receipt found before click prevents a duplicate-check request', async () => {
  const f = fixture(); await stageFiscalAdminReview(f.db, f.record);
  f.db.terminalFiscalMatch.findUnique = async () => ({ oneCSourceRef: 'found', status: 'unavailable' });
  await assert.rejects(approveFiscalReview(f.db, f.reviews[0].id, 1, [4,5], () => ''), /CHECK_ALREADY_EXISTS/);
  assert.equal(f.notifications.length, 0);
});
test('a confirmed late receipt moves an existing administrator alert to history without a new notification', async () => {
  const f = fixture();
  await stageFiscalAdminReview(f.db, f.record);
  const state = () => adminInboxSourceState({sourceType:'terminal_fiscal_review',businessStatus:f.reviews[0].status});
  assert.equal(state().active,true);
  const confirmed = { ...f.record, status:'confirmed' as const, reasonCode:'MATCH_CONFIRMED_LATE' as const };
  await stageFiscalAdminReview(f.db, confirmed);
  await stageFiscalAdminReview(f.db, confirmed);
  assert.equal(f.reviews[0].status,'resolved');
  assert.equal(state().active,false);
  assert.equal(f.events.length,1);
  assert.equal(f.notifications.length,0);
});

test('owner-confirmed day total closes the card permanently and records the decision once', async () => {
  const f = fixture();
  await stageFiscalAdminReview(f.db, f.record);
  const id = f.reviews[0].id;
  const first = await dismissFiscalReviewAsReconciledDay(f.db, id, 1);
  assert.equal(first.alreadyResolved, false);
  assert.equal(f.reviews[0].status, 'resolved');
  assert.equal(f.reviews[0].reasonCode, TERMINAL_FISCAL_OWNER_DAY_TOTAL_RESOLVED);
  assert.equal(f.events.filter((event) => event.eventKey === fiscalDayTotalResolutionKey(id)).length, 1);
  await stageFiscalAdminReview(f.db, { ...f.record, evaluatedAt: '2026-09-04T18:00:00Z' });
  assert.equal(f.reviews[0].status, 'resolved');
  assert.equal(f.reviews[0].reasonCode, TERMINAL_FISCAL_OWNER_DAY_TOTAL_RESOLVED);
  assert.equal(f.events.filter((event) => event.eventKey === fiscalDayTotalResolutionKey(id)).length, 1);
  const second = await dismissFiscalReviewAsReconciledDay(f.db, id, 1);
  assert.equal(second.alreadyResolved, true);
});

test('owner can archive an old unresolved review without marking it reconciled or allowing it to reopen', async () => {
  const f = fixture();
  await stageFiscalAdminReview(f.db, f.record);
  const id = f.reviews[0].id;
  f.notifications.push({ reviewId: id, status: 'pending', pushStatus: 'pending', nextPushAttemptAt: new Date() });
  const first = await archiveFiscalReviewUnresolved(f.db, id, 1);
  assert.equal(first.alreadyResolved, false);
  assert.equal(f.reviews[0].status, 'resolved');
  assert.equal(f.reviews[0].reasonCode, TERMINAL_FISCAL_OWNER_ARCHIVED_UNRESOLVED);
  assert.equal(f.notifications[0].status, 'cancelled');
  assert.equal(f.notifications[0].pushStatus, 'cancelled');
  assert.equal(f.notifications[0].nextPushAttemptAt, null);
  assert.equal(f.events.filter((event) => event.eventKey === fiscalArchivedUnresolvedKey(id)).length, 1);
  await stageFiscalAdminReview(f.db, { ...f.record, evaluatedAt: '2026-10-23T18:00:00Z' });
  assert.equal(f.reviews[0].status, 'resolved');
  assert.equal(f.reviews[0].reasonCode, TERMINAL_FISCAL_OWNER_ARCHIVED_UNRESOLVED);
  assert.equal((await archiveFiscalReviewUnresolved(f.db, id, 1)).alreadyResolved, true);
});

function routingDb(input: {
  target: string;
  workers: Array<{ id: number; name: string; home: string | null }>;
  assignedUserId?: number;
}) {
  const at = new Date('2026-09-10T10:00:00.000Z');
  return { at, db: {
    workDayEntry: { findMany: async () => input.workers.map((worker) => ({
      userId: worker.id, startedAt: new Date('2026-09-10T06:00:00.000Z'), endedAt: null, user: { name: worker.name },
    })) },
    terminalFiscalMapping: {
      findUnique: async () => ({ oneCCashRegisterRef: input.target }),
      findMany: async () => [{ oneCCashRegisterRef: 'kkm-zukhra' }, { oneCCashRegisterRef: 'kkm-milana' }],
    },
    workdayKkmAssignment: { findMany: async () => input.assignedUserId ? [{ userId: input.assignedUserId }] : [] },
    userOneCCashboxMapping: { findMany: async () => input.workers.map((worker) => ({ userId: worker.id, oneCCashRegisterRef: worker.home })) },
  } as any };
}

test('proposes the fixed employee when her home workstation is active', async () => {
  const f = routingDb({ target: 'kkm-zukhra', workers: [
    { id: 2, name: 'Зухра', home: 'kkm-zukhra' }, { id: 3, name: 'Магомед', home: null },
  ] });
  const result = await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra');
  assert.equal(result.confidence, 'high');
  assert.equal(result.reason, 'home_workstation');
  assert.equal(result.primary?.name, 'Зухра');
  assert.deepEqual(result.users.map((user) => user.name), ['Зухра', 'Магомед']);
});

test('proposes the floating employee for the absent fixed employee workstation', async () => {
  const f = routingDb({ target: 'kkm-zukhra', workers: [
    { id: 1, name: 'Милана', home: 'kkm-milana' }, { id: 3, name: 'Магомед', home: null },
  ] });
  const result = await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra');
  assert.equal(result.confidence, 'high');
  assert.equal(result.reason, 'floating_employee');
  assert.equal(result.primary?.name, 'Магомед');
  assert.deepEqual(result.users.map((user) => user.name), ['Магомед', 'Милана']);
});

test('manual KKM assignment wins and nonstandard staffing stays shared', async () => {
  const assigned = routingDb({ target: 'kkm-zukhra', assignedUserId: 3, workers: [
    { id: 2, name: 'Зухра', home: 'kkm-zukhra' }, { id: 3, name: 'Магомед', home: null },
  ] });
  assert.equal((await fiscalProposedRecipients(assigned.db, assigned.at, 'mapping-zukhra')).primary?.name, 'Магомед');
  const uncertain = routingDb({ target: 'kkm-zukhra', workers: [
    { id: 1, name: 'Милана', home: 'kkm-milana' }, { id: 2, name: 'Зухра', home: 'kkm-zukhra' }, { id: 3, name: 'Магомед', home: null },
  ] });
  const result = await fiscalProposedRecipients(uncertain.db, uncertain.at, 'mapping-zukhra');
  assert.equal(result.confidence, 'uncertain');
  assert.equal(result.primary, null);
});

test('possible split withdraws an earlier missing-check request and stays ADMIN-only', async () => {
  const f=fixture(); await stageFiscalAdminReview(f.db,f.record);
  const id=f.reviews[0].id;
  await approveFiscalReview(f.db,id,1,[4,5],()=> 'Проверьте чек');
  assert.equal(f.reviews[0].status,'open');
  await stageFiscalAdminReview(f.db,{...f.record,reasonCode:'ONE_C_POSSIBLE_SPLIT_SALE'});
  assert.equal(f.reviews[0].status,'admin_review');
  assert.ok(f.notifications.every(n=>n.status!=='pending'));
  const event=f.events.find(e=>e.eventKey.endsWith(':admin-first'));
  assert.equal(event.title,'Возможное разделение продажи');
  assert.match(event.body,/товары/);
  await assert.rejects(approveFiscalReview(f.db,id,1,[4,5],()=> 'Пробейте чек'),/REVIEW_NOT_AVAILABLE/);
});

test('grouped payments, split receipts and exchanges never forward a generic missing-check task', async () => {
  for (const reasonCode of ['ONE_C_SPLIT_RECEIPTS_REVIEW','ONE_C_COMBINED_PAYMENTS_REVIEW','ONE_C_EXCHANGE_REVIEW'] as const) {
    const f=fixture(); await stageFiscalAdminReview(f.db,f.record);
    const id=f.reviews[0].id;
    await approveFiscalReview(f.db,id,1,[4,5],()=> 'Проверьте чек');
    await stageFiscalAdminReview(f.db,{...f.record,reasonCode});
    assert.equal(f.reviews[0].status,'admin_review');
    assert.ok(f.notifications.every(n=>n.status!=='pending'));
    await assert.rejects(approveFiscalReview(f.db,id,1,[4,5],()=> 'Пробейте чек'),/REVIEW_NOT_AVAILABLE/);
  }
});

test('amount coverage retires an approved employee review and pending reminders without reopening it', async()=>{
 const f=fixture();await stageFiscalAdminReview(f.db,f.record);const id=f.reviews[0].id;
 await approveFiscalReview(f.db,id,1,[4,5],()=> 'existing message');
 f.notifications.forEach(n=>n.status='pending');
 const covered={...f.record,status:'confirmed' as const,reasonCode:'MATCH_AMOUNT_COVERED' as const,oneCCheckKey:undefined,ofdReceiptKey:undefined};
 await stageFiscalAdminReview(f.db,covered);
 assert.equal(f.reviews[0].status,'resolved');assert.ok(f.notifications.every(n=>n.status==='cancelled'));
 const ended=f.reviews[0].resolvedAt;const events=f.events.length;
 await stageFiscalAdminReview(f.db,{...covered,evaluatedAt:'2026-09-03T19:00:00Z'});
 assert.equal(f.reviews[0].resolvedAt,ended);assert.equal(f.events.length,events);assert.equal(f.notifications.length,2);
 f.db.terminalFiscalMatch.findUnique=async()=>({status:'confirmed',reasonCode:'MATCH_AMOUNT_COVERED'});
 await assert.rejects(approveFiscalReview(f.db,id,1,[4,5],()=>''),/REVIEW_NOT_AVAILABLE/);
});


test('an OFD candidate retires an employee request and cannot be approved as missing receipt',async()=>{
 const f=fixture(); await stageFiscalAdminReview(f.db,f.record);
 const id=f.reviews[0].id;
 await approveFiscalReview(f.db,id,1,[4,5],()=> 'Пробейте чек');
 f.notifications.forEach(n=>n.status='pending');
 const candidate={...f.record,reasonCode:'OFD_CANDIDATE_REQUIRES_LINK' as const};
 await stageFiscalAdminReview(f.db,candidate);
 assert.equal(f.reviews[0].status,'admin_review');
 assert.ok(f.notifications.every(n=>n.status==='cancelled'));
 assert.equal(f.events.find(e=>e.eventKey.endsWith(':admin-first')).title,'Связать чек ОФД с оплатой');
 await assert.rejects(approveFiscalReview(f.db,id,1,[4,5],()=> 'Пробейте чек'),/REVIEW_NOT_AVAILABLE/);
 await stageFiscalAdminReview(f.db,{...candidate,status:'confirmed',reasonCode:'MATCH_CONFIRMED'});
 assert.equal(f.reviews[0].status,'resolved');
});

test('owner seating works with empty home KKM settings for both actual app shifts', async () => {
  const f = routingDb({ target: 'kkm-zukhra', workers: [
    { id: 4, name: 'Абшаева Зухра', home: null }, { id: 3, name: 'Чеченова Милана', home: null },
  ] });
  f.db.terminalFiscalMapping.findUnique = async () => ({ oneCCashRegisterRef: 'kkm-zukhra', terminalKey: '2332022071' });
  const result = await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra');
  assert.equal(result.primary?.id, 4);
  assert.equal(result.reason, 'home_workstation');
});

test('Magomed replaces absent home owner with empty personal KKM settings', async () => {
  const f = routingDb({ target: 'kkm-zukhra', workers: [
    { id: 3, name: 'Чеченова Милана', home: null }, { id: 5, name: 'Костеренко Магомед', home: null },
  ] });
  f.db.terminalFiscalMapping.findUnique = async () => ({ oneCCashRegisterRef: 'kkm-zukhra', terminalKey: '2332022071' });
  f.db.terminalFiscalMapping.findMany = async () => [
    { oneCCashRegisterRef: 'kkm-zukhra', terminalKey: '2332022071' },
    { oneCCashRegisterRef: 'kkm-milana', terminalKey: '1010808747019437' },
  ];
  assert.equal((await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra')).primary?.id, 5);
  f.db.workDayEntry.findMany = async () => [
    { userId: 3, startedAt: new Date('2026-09-10T06:00:00Z'), endedAt: null, user: { name: 'Чеченова Милана' } },
    { userId: 6, startedAt: new Date('2026-09-10T06:00:00Z'), endedAt: null, user: { name: 'Новый сотрудник' } },
  ];
  assert.equal((await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra')).confidence, 'uncertain');
});

test('seating policy respects explicit home KKM and never guesses outside actual shift intervals', async () => {
  const f = routingDb({ target: 'kkm-zukhra', workers: [
    { id: 4, name: 'Абшаева Зухра', home: 'kkm-milana' }, { id: 3, name: 'Чеченова Милана', home: 'kkm-zukhra' },
  ] });
  f.db.terminalFiscalMapping.findUnique = async () => ({ oneCCashRegisterRef: 'kkm-zukhra', terminalKey: '2332022071' });
  assert.equal((await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra')).primary?.id, 3);
  f.db.workDayEntry.findMany = async () => [
    { userId: 3, startedAt: new Date(+f.at - 3600000), endedAt: new Date(+f.at - 1), user: { name: 'Чеченова Милана' } },
    { userId: 4, startedAt: new Date(+f.at + 1), endedAt: null, user: { name: 'Абшаева Зухра' } },
  ];
  assert.equal((await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra')).primary, null);
  f.db.workDayEntry.findMany = async () => [
    { userId: 3, startedAt: new Date(+f.at - 3600000), endedAt: null, user: { name: 'Чеченова Милана' } },
    { userId: 4, startedAt: new Date(+f.at - 3600000), endedAt: null, user: { name: 'Абшаева Зухра' } },
    { userId: 5, startedAt: new Date(+f.at - 3600000), endedAt: null, user: { name: 'Костеренко Магомед' } },
  ];
  assert.equal((await fiscalProposedRecipients(f.db, f.at, 'mapping-zukhra')).confidence, 'uncertain');
});

test('dependency failures never fan out into payment reviews or reopen confirmed cases', async () => {
 for (const reasonCode of ['SOURCE_OFD_INCOMPLETE','SOURCE_ONE_C_INCOMPLETE','SOURCE_TBANK_INCOMPLETE','SOURCE_TBANK_HISTORICAL_INCOMPLETE']) {
  const f=fixture();
  const outage={...f.record,status:'unavailable',reasonCode,oneCCheckKey:'known-check',candidateCount:1} as MatchingAuditRecord;
  await stageFiscalAdminReview(f.db,outage);
  assert.equal(f.reviews.length,0);assert.equal(f.events.length,0);
  await stageFiscalAdminReview(f.db,f.record);
  await stageFiscalAdminReview(f.db,{...f.record,status:'confirmed'});
  const before=JSON.stringify(f.reviews);
  await stageFiscalAdminReview(f.db,outage);
  assert.equal(JSON.stringify(f.reviews),before);
  assert.equal(f.events.length,1);assert.equal(f.notifications.length,0);
 }
});

test('a source outage preserves a genuine open missing-check case and its employee help', async () => {
 const f=fixture();await stageFiscalAdminReview(f.db,f.record);
 await approveFiscalReview(f.db,f.reviews[0].id,1,[4,5],()=> 'Проверьте чек');
 f.participants[0].response='help';
 const before=JSON.stringify({reviews:f.reviews,notifications:f.notifications,participants:f.participants,events:f.events});
 for(let i=0;i<3;i++)await stageFiscalAdminReview(f.db,{...f.record,status:'unavailable',reasonCode:'SOURCE_OFD_INCOMPLETE'});
 assert.equal(JSON.stringify({reviews:f.reviews,notifications:f.notifications,participants:f.participants,events:f.events}),before);
 await stageFiscalAdminReview(f.db,{...f.record,status:'confirmed'});
 assert.equal(f.reviews[0].status,'resolved');
});

test('a genuine ambiguity names its cause and refreshes one existing event without creating repeats',async()=>{
 const f=fixture();
 await stageFiscalAdminReview(f.db,{...f.record,reasonCode:'ONE_C_MULTIPLE_CANDIDATES',candidateCount:2});
 assert.equal(f.events[0].title,'В 1С найдено несколько подходящих документов');
 await stageFiscalAdminReview(f.db,{...f.record,reasonCode:'OFD_ELECTRONIC_AMOUNT_MISMATCH',candidateCount:1});
 assert.equal(f.events.length,1);
 assert.equal(f.events[0].title,'В ОФД отличается сумма оплаты картой');
 assert.match(f.events[0].body,/повторно пробивать чек до проверки не нужно/);
});

test('home seating survives either colleague leaving without inheriting the vacant terminal',async()=>{
  const workers=[{id:4,name:'Абшаева Зухра',home:null},{id:3,name:'Чеченова Милана',home:null}];
  const keys=['2332022071','1010808747019437'];
  for(let left=0;left<2;left++){
    const f=routingDb({target:'kkm',workers});
    const end=new Date(+f.at-60000);
    f.db.workDayEntry.findMany=async()=>workers.map((u,i)=>({userId:u.id,user:{name:u.name},startedAt:new Date(+end-3600000),endedAt:i===left?end:null}));
    for(let seat=0;seat<2;seat++){
      f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:'kkm',terminalKey:keys[seat]});
      assert.equal((await fiscalProposedRecipients(f.db,new Date(+end-1),'map')).primary?.id,workers[seat].id);
      for(const at of [end,f.at])assert.equal((await fiscalProposedRecipients(f.db,at,'map')).primary?.id,seat===left?undefined:workers[seat].id);
    }
    assert.equal((await fiscalProposedRecipients(f.db,f.at,null)).confidence,'uncertain');
    assert.equal((await fiscalProposedRecipients(f.db,new Date(+end-7200000),'map')).confidence,'uncertain');
  }
});
test('Magomed replaces only the absent owner and an explicit temporary assignment wins',async()=>{
  for(const owner of [{id:4,name:'Абшаева Зухра',key:'2332022071'},{id:3,name:'Чеченова Милана',key:'1010808747019437'}]){
    const f=routingDb({target:'kkm',workers:[{...owner,home:null},{id:5,name:'Костеренко Магомед',home:null}]});
    f.db.terminalFiscalMapping.findMany=async()=>[{oneCCashRegisterRef:'z',terminalKey:'2332022071'},{oneCCashRegisterRef:'m',terminalKey:'1010808747019437'}];
    for(const key of ['2332022071','1010808747019437']){
      f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:key===owner.key?'z':'m',terminalKey:key});
      assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).primary?.id,key===owner.key?owner.id:5);
    }
  }
  const f=routingDb({target:'kkm',workers:[{id:3,name:'Чеченова Милана',home:null}],assignedUserId:3});
  f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:'kkm',terminalKey:'2332022071'});
  assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).reason,'manual_kkm_assignment');
  f.db.workdayKkmAssignment.findMany=async()=>[{userId:3},{userId:5}];
  assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).primary,null);
});

test('Magomed retains either established replacement seat only within the same continuous shift',async()=>{
  for(const owner of [{id:4,name:'Абшаева Зухра',key:'2332022071'},{id:3,name:'Чеченова Милана',key:'1010808747019437'}]){
    const f=routingDb({target:'kkm',workers:[{...owner,home:null},{id:5,name:'Костеренко Магомед',home:null}]});
    const end=new Date(+f.at-60000),start=new Date(+end-3600000);
    const replacementKey=owner.key==='2332022071'?'1010808747019437':'2332022071';
    f.db.workDayEntry.findMany=async()=>[
      {userId:owner.id,user:{name:owner.name},startedAt:start,endedAt:end},
      {userId:5,user:{name:'Костеренко Магомед'},startedAt:start,endedAt:null},
    ];
    f.db.terminalFiscalMapping.findMany=async()=>[{oneCCashRegisterRef:'z',terminalKey:'2332022071'},{oneCCashRegisterRef:'m',terminalKey:'1010808747019437'}];
    for(const key of [owner.key,replacementKey]){
      f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:key===owner.key?'z':'m',terminalKey:key});
      for(const at of [new Date(+end-1),end,f.at]){
        const result=await fiscalProposedRecipients(f.db,at,'map');
        assert.equal(result.primary?.id,key===replacementKey?5:(at<end?owner.id:undefined));
        if(key===replacementKey&&at>=end)assert.equal(result.reason,'retained_workstation');
      }
    }
    // A real temporary reassignment overrides the retained automatic seat.
    f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:'z',terminalKey:owner.key});
    f.db.workdayKkmAssignment.findMany=async({where}:any)=>where.effectiveFrom.lte>=end?[{userId:5}]:[];
    assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).reason,'manual_kkm_assignment');
    // An expired manual assignment is not evidence of automatic seating.
    f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:'m',terminalKey:replacementKey});
    f.db.workdayKkmAssignment.findMany=async({where}:any)=>where.effectiveFrom.lte<end?[{userId:5}]:[];
    assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).primary,null);
    f.db.workdayKkmAssignment.findMany=async()=>[];
    // Starting after the colleague left provides no known seating.
    f.db.workDayEntry.findMany=async()=>[
      {userId:owner.id,user:{name:owner.name},startedAt:start,endedAt:end},
      {userId:5,user:{name:'Костеренко Магомед'},startedAt:end,endedAt:null},
    ];
    assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).primary,null);
    f.db.workDayEntry.findMany=async()=>[{userId:5,user:{name:'Костеренко Магомед'},startedAt:start,endedAt:end}];
    assert.equal((await fiscalProposedRecipients(f.db,end,'map')).primary,null);
  }
});
test('an ambiguous prior three-person shift cannot establish Magomed seating',async()=>{
 const workers=[{id:4,name:'Абшаева Зухра',home:null},{id:3,name:'Чеченова Милана',home:null},{id:5,name:'Костеренко Магомед',home:null}];
 const f=routingDb({target:'z',workers});
 f.db.terminalFiscalMapping.findUnique=async()=>({oneCCashRegisterRef:'z',terminalKey:'2332022071'});
 f.db.workDayEntry.findMany=async()=>workers.map(u=>({userId:u.id,user:{name:u.name},startedAt:new Date(+f.at-3600000),endedAt:u.id===5?null:new Date(+f.at-1000)}));
 assert.equal((await fiscalProposedRecipients(f.db,f.at,'map')).primary,null);
});

 test('an older incomplete finding cannot reopen a newer confirmed receipt',async()=>{
 const f=fixture();await stageFiscalAdminReview(f.db,f.record);
 await stageFiscalAdminReview(f.db,{...f.record,status:'confirmed',reasonCode:'MATCH_CONFIRMED',evaluatedAt:'2026-09-03T19:00:00Z'});
 const before=structuredClone(f.reviews[0]);await stageFiscalAdminReview(f.db,f.record);
 assert.deepEqual(f.reviews[0],before);
 });

test('a retail cash handover shift never changes the recipient or shared notification list', async () => {
  const workers = [
    {id: 3, name: 'Чеченова Милана', home: 'kkm-milana'},
    {id: 5, name: 'Костеренко Магомед', home: null},
    {id: 12, name: 'Назранов Тимур', home: null},
  ];
  for (const target of ['kkm-milana', 'kkm-zukhra']) {
    const {at, db} = routingDb({target, workers});
    const all = await db.workDayEntry.findMany();
    db.workDayEntry.findMany = async ({where}: any) => all.filter((row: {userId: number}) =>
      (row.userId === 12 ? 'CASH_HANDOVER' : 'STANDARD') !== where.user.workdayControlMode?.not);
    const result = await fiscalProposedRecipients(db, at, 'terminal');
    assert.equal(result.primary?.id, target === 'kkm-milana' ? 3 : 5);
    assert.deepEqual(result.users.map(u => u.id).sort(), [3,5]);
    const fallback = await fiscalProposedRecipients(db, at);
    assert.deepEqual(fallback.users.map(u => u.id).sort(), [3,5]);
  }
});

test('ambiguous terminal payment updates the administrator alert without requesting another receipt', async () => {
  const f = fixture();
  await stageFiscalAdminReview(f.db, f.record);
  const review = {...f.record, reasonCode: 'ONE_C_CHECK_REUSED' as const};
  await stageFiscalAdminReview(f.db, review);
  await stageFiscalAdminReview(f.db, review);
  assert.equal(f.reviews[0].status, 'admin_review');
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].title, 'Уточнить оплату по чеку');
  assert.match(f.events[0].body, /Повторно пробивать чек до проверки не нужно/);
  assert.equal(f.notifications.length, 0);
});
