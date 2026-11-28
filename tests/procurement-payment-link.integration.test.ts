import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { PrismaClient } from '@prisma/client';
import { describePayment } from '../lib/procurement-confirmed-payment';
import { matchProcurementPaymentEvidence } from '../lib/procurement-currency-payment-evidence';
import { manualPaymentLinks } from '../lib/procurement-manual-payment-links';

test('manual payment route: real PostgreSQL persistence, concurrency, auth, revoke and stale source', async () => {
  assert.equal(process.env.DATABASE_URL, 'postgresql://postgres:local-test-only@127.0.0.1:55437/payment_test', 'isolated disposable DB only');
  const db = new PrismaClient();
  const g = globalThis as any;
  g.paymentTestDb = db;
  const ref = '11111111-1111-1111-1111-111111111111';
  const marker = `payment-test-${Date.now()}`;
  const user = await db.user.create({ data: { name: marker, login: marker, passwordHash: 'not-a-login', role: 'ADMIN' } });
  g.paymentTestAuth = { ok: true, user };
  g.paymentTestSource = { complete: true, conversions: [], payments: [{ ref, number: 'TEST', date: '16.09.2026 18:00:00', posted: true, deleted: false, documentCurrency: 'РУБ', documentAmount: 280000, baseDocumentRef: '', supplier: 'MEMS', contract: 'test contract' }] };
  g.paymentTestRequests = { complete: true, rows: [] };
  const make = (suffix: string) => db.supplierPaymentPlan.create({ data: { planCode: marker + suffix, managerUserId: user.id, supplierPartner: 'MEMS', orderRefs: [], orderNumbers: [], plannedDate: new Date('2026-09-16'), createdAt: new Date('2026-09-15'), plannedAmount: 280000, condition: 'FULL', paymentMethod: 'CASH', status: 'APPROVED' } });
  const plans = await Promise.all([make('a'), make('b')]);
  try {
    const mocks: Record<string, string> = {
      '@/lib/admin-api-auth': 'export const requireAdminApi = async () => globalThis.paymentTestAuth;',
      '@/lib/prisma': 'export const prisma = globalThis.paymentTestDb;',
      '@/lib/procurement-currency-payment-source': 'export const fetchSupplierCurrencyPaymentSnapshot = async () => globalThis.paymentTestSource;',
      '@/lib/expense-request-source': 'export const expenseRequestMoscowDayEnd=()=>new Date("2026-10-01T00:00:00+03:00"); export const fetchExpenseRequestSnapshot = async () => globalThis.paymentTestRequests;',
    };
    const bundle = await build({ entryPoints: ['app/api/admin/procurement/payment-plans/[id]/payment-link/route.ts'], bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{ name: 'test-boundaries', setup(b) { b.onResolve({ filter: /^@\/lib\// }, args => mocks[args.path] ? { path: args.path, namespace: 'test-boundaries' } : null); b.onLoad({ filter: /.*/, namespace: 'test-boundaries' }, args => ({ contents: mocks[args.path], loader: 'js' })); } }] });
    const { POST } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
    const send = (id: string, action = 'LINK', automaticFingerprint?: string) => POST(new Request('http://localhost/test', { method: 'POST', body: JSON.stringify({ ref, action, automaticFingerprint }) }), { params: Promise.resolve({ id }) });
    g.paymentTestAuth = { ok: false, response: Response.json({}, { status: 403 }) };
    assert.equal((await send(plans[0].id)).status, 403);
    g.paymentTestAuth = { ok: true, user };
    g.paymentTestSource.payments[0].contract = '';
    assert.equal((await send(plans[0].id)).status, 409, 'no new manual assignment without a native basis');
    assert.equal(await db.supplierPaymentPlanEvent.count({ where: { planId: plans[0].id } }), 0);
    g.paymentTestSource.payments[0].contract = 'test contract';
    const results = await Promise.all(plans.map(p => send(p.id)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const winner = plans[results.findIndex(r => r.status === 200)];
    assert.equal((await send(winner.id)).status, 200, 'idempotent repeat');
    assert.equal(await db.supplierPaymentPlanEvent.count({ where: { planId: winner.id } }), 1);
    assert.equal((await send(winner.id, 'UNLINK')).status, 200);
    const saved = await db.supplierPaymentPlan.findUniqueOrThrow({ where: { id: winner.id } });
    assert.deepEqual((saved.oneCCashEvidence as any).manualRubleLinks, []);
    const automatic = {ref, number:'TEST', fingerprint:'previous native version'};
    await db.supplierPaymentPlan.update({where:{id:winner.id},data:{oneCCashEvidence:{confirmedSupplierPayments:[automatic],other:'preserved'}}});
    assert.equal((await send(plans.find(p => p.id !== winner.id)!.id)).status,409,'reserved RKO requires explicit release');
    assert.equal((await send(winner.id,'UNLINK','stale')).status,409);
    assert.equal((await send(winner.id,'UNLINK',automatic.fingerprint)).status,200);
    const released=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:winner.id}});
    assert.deepEqual(released.oneCCashEvidence,{confirmedSupplierPayments:[],manualRubleLinks:[],other:'preserved'});
    g.paymentTestSource.complete = false;
    assert.equal((await send(winner.id)).status, 503);
    g.paymentTestSource.complete = true;
    g.paymentTestSource.payments[0].supplier = 'Other';
    assert.equal((await send(winner.id)).status, 409);
    g.paymentTestSource.payments[0].supplier = 'MEMS';
    await db.supplierPaymentPlan.updateMany({where:{managerUserId:user.id},data:{paymentMethod:'USDT',foreignAmount:3500,exchangeRate:80,currency:'USDT'}});
    g.paymentTestSource.payments[0].documentAmount=280030;
    assert.equal((await send(winner.id)).status,409,'small excess requires supported complete RUB source');
    g.paymentTestSource.rubPaymentsSupported=true;
    assert.equal((await send(winner.id)).status,200,'RUB RKO may fund one explicitly selected USDT plan');
    const funded=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:winner.id}});
    assert.equal((funded.oneCCashEvidence as any).manualRubleLinks.length,1);
    assert.equal((await send(plans.find(p=>p.id!==winner.id)!.id)).status,409,'one RKO cannot fund both plans');
    assert.equal((await send(winner.id,'UNLINK')).status,200);
    g.paymentTestSource.payments[0].documentAmount=280501;
    assert.equal((await send(winner.id)).status,409,'large excess still needs separate allocation');
    g.paymentTestSource.payments[0].documentAmount=280030;
    g.paymentTestSource.payments[0].posted=false;
    assert.equal((await send(winner.id)).status,409,'unposted RKO never accepted');
    g.paymentTestSource.payments[0].posted=true;
    g.paymentTestSource.payments[0].documentCurrency='RUB';
    assert.equal((await send(winner.id)).status,200,'RUB alias is supported');
    assert.equal((await send(winner.id, 'UNLINK')).status, 200);
    await db.supplierPaymentPlan.update({ where: { id: winner.id }, data: { plannedAmount: 358000, paymentMethod: 'CASH' } });
    const first = { ...g.paymentTestSource.payments[0], number: '00OF-002138', date: '18.11.2026 12:09:38', documentAmount: 94000 };
    const second = { ...first, ref: '33333333-3333-3333-3333-333333333333', number: '00OF-002203', date: '27.11.2026 23:59:59', documentAmount: 21000 };
    const finalRef = '22222222-2222-2222-2222-222222222222';
    const final = { ...first, ref: finalRef, number: '00OF-002204', date: '28.11.2026 13:40:39', documentAmount: 306000 };
    g.paymentTestSource.payments = [first, second, final];
    const confirmedSupplierPayments = [first, second].map(describePayment);
    await db.supplierPaymentPlan.update({ where: { id: winner.id }, data: {
      createdAt: new Date('2026-11-14T12:00:03Z'),
      oneCCashEvidence: { confirmedSupplierPayments, manualRubleLinks: [] },
    } });
    const before = await db.supplierPaymentPlan.findUniqueOrThrow({ where: { id: winner.id } });
    const close = (version: string) => POST(new Request('http://localhost/test', {
      method: 'POST', body: JSON.stringify({ ref: finalRef, action: 'LINK', finalCash: true, version }),
    }), { params: Promise.resolve({ id: winner.id }) });
    assert.equal((await close('stale')).status, 409);
    const result = await close(before.updatedAt.toISOString());
    assert.equal(result.status, 200, await result.text());
    const after = await db.supplierPaymentPlan.findUniqueOrThrow({ where: { id: winner.id } });
    assert.equal(Number(after.plannedAmount), 421000);
    assert.deepEqual((after.oneCCashEvidence as any).confirmedSupplierPayments, confirmedSupplierPayments);
    assert.equal(manualPaymentLinks(after.oneCCashEvidence).length, 1);
    assert.equal((await close(before.updatedAt.toISOString())).status, 200, 'retry does not add a duplicate link');
    const plan = {
      ...after, orderRefs: [], orderNumbers: [], createdAt: after.createdAt.toISOString(),
      plannedDate: after.plannedDate.toISOString(), plannedAmount: Number(after.plannedAmount),
      foreignAmount: null, managerName: user.name, manualRubleLinks: manualPaymentLinks(after.oneCCashEvidence),
    };
    const evidence = matchProcurementPaymentEvidence([plan], [], [first, second, final], []).get(plan.id)!;
    assert.equal(evidence.state, 'ISSUED_BY_ONE_C');
    assert.equal(evidence.issuedAmount, 421000);
    assert.equal(evidence.remainingAmount, 0);
    assert.deepEqual(evidence.cashOrders.map(row => [row.number, row.amount]), [
      ['00OF-002138', 94000], ['00OF-002203', 21000], ['00OF-002204', 306000],
    ]);

  } finally {
    await db.supplierPaymentPlan.deleteMany({ where: { managerUserId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});
