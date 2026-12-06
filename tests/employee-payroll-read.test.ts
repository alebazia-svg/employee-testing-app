import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEmployeePayroll, type PersonalPayrollRun, type PayrollViewer } from '../lib/employee-payroll-read';
import { validEmployeePayrollView } from '../lib/employee-payroll-view';

const viewer = { id: 7, role: 'EMPLOYEE', isActive: true, portalArea: 'WORKDAY' };
const run: PersonalPayrollRun = { status: 'FINAL', period: { periodKey: '2026-09' }, employeeResults: [
  { userId: 7, grossPay: 66000, advance: 2000 },
  { userId: 8, grossPay: 999999, advance: 10000 },
] };
const query = () => new URLSearchParams('month=2026-09');
const deps = (value: PersonalPayrollRun | null = run) => ({ currentPeriod: () => '2026-10', findFinal: async () => value,
  findSettlement: async () => ({ accrued: 66000, paid: 66000, remaining: 0 }) });

test('only the signed-in employee receives approved FINAL accrual without internal details', async () => {
  let received: unknown;
  const result = await readEmployeePayroll(viewer, query(), { ...deps(), findFinal: async (...args) => { received = args; return run; } });
  assert.deepEqual(received, ['2026-09', 7]);
  assert.deepEqual(result, { status: 200, body: { month: '2026-09', state: 'confirmed', accrued: 66000, paid: 66000, remaining: 0 } });
});
test('missing 1C evidence preserves approved FINAL accrual with unknown payments', async () => {
  const result = await readEmployeePayroll(viewer, query(), { ...deps(), findSettlement: async () => null });
  assert.deepEqual(result.body, { month: '2026-09', state: 'confirmed', accrued: 66000, paid: null, remaining: null });
});
test('a statement reports cash separately from gross earnings and is accepted by the employee client', async () => {
  const settlement = { accrued: 66000, paid: 11000, remaining: 12000, paymentBasis: 'statement' as const };
  const { body } = await readEmployeePayroll(viewer, query(), { ...deps(), findSettlement: async () => settlement });
  const expected = { month: '2026-09', state: 'confirmed', ...settlement };
  assert.deepEqual(body, expected);
  assert.ok(validEmployeePayrollView(body, '2026-09'));
  for (const patch of [{ paymentBasis: undefined }, { remaining: null }, { creditedToNextMonth: 1500 }, { paid: -1 }]) {
    assert.equal(validEmployeePayrollView({ ...expected, ...patch }, '2026-09'), false);
  }
});
test('only a verified cash statement can replace the displayed FINAL accrual', async () => {
  const statement = { accrued: 66000, reconciledAccrued: 56000, paid: 56000, remaining: 0,
    paymentBasis: 'statement' as const, creditedToNextMonth: 9000 };
  const read = async (value: typeof statement | null) =>
    (await readEmployeePayroll(viewer, query(), { ...deps(), findSettlement: async () => value })).body;
  const body = await read(statement);
  assert.deepEqual(body, { month: '2026-09', state: 'confirmed', accrued: 56000, paid: 56000, remaining: 0,
    paymentBasis: 'statement', creditedToNextMonth: 9000 });
  assert.ok(validEmployeePayrollView(body, '2026-09'));
  for (const value of [null, { ...statement, remaining: 100 }, { ...statement, accrued: 60000 }]) {
    assert.deepEqual(await read(value), { month: '2026-09', state: 'confirmed', accrued: 66000, paid: null, remaining: null });
  }
});
test('authentication and role checks happen before any payroll read', async () => {
  for (const user of [null, { ...viewer, isActive: false }, { ...viewer, role: 'ADMIN' },
    { ...viewer, portalArea: 'PROCUREMENT' }, { ...viewer, portalArea: '' }, { ...viewer, portalArea: 'UNKNOWN' }]) {
    const result = await readEmployeePayroll(user as PayrollViewer | null, query(), { ...deps(), findFinal: async () => { throw Error('must not read'); } });
    assert.equal(result.status, user ? 403 : 401);
  }
});
test('rejects identity overrides, duplicate months, invalid and future periods before read', async () => {
  for (const value of ['userId=8', 'employee=someone', 'month=2026-13', 'month=2026-11', 'month=2026-09&month=2026-10']) {
    assert.equal((await readEmployeePayroll(viewer, new URLSearchParams(value), deps())).status, 400);
  }
});
test('missing, duplicate, unbound, draft or wrong-month evidence is unavailable, never zero', async () => {
  for (const value of [null, { ...run, employeeResults: [] }, { ...run, employeeResults: [run.employeeResults[0], run.employeeResults[0]] },
    { ...run, employeeResults: [{ ...run.employeeResults[0], userId: null }] }, { ...run, status: 'DRAFT' },
    { ...run, period: { periodKey: '2026-08' } }, { ...run, employeeResults: [{ ...run.employeeResults[0], grossPay: NaN }] }]) {
    assert.deepEqual((await readEmployeePayroll(viewer, query(), deps(value))).body, { month: '2026-09', state: 'unavailable' });
  }
});
test('database failure exposes no diagnostic or personal data', async () => {
  const result = await readEmployeePayroll(viewer, query(), { ...deps(), findFinal: async () => { throw Error('private database details'); } });
  assert.equal(result.status, 503);
  assert.ok(!JSON.stringify(result).includes('private database'));
});
test('current month uses private server calculation only when no final exists', async () => {
  const current = { userId: 7, periodKey: '2026-10', grossPay: 63321,
    earnings: [{ label: 'Оптовые продажи' as const, amount: 60321 }],
    verifiedThrough: '2026-10-19', attendanceCheckedAt: '2026-10-20T09:00:00Z', draftRevision: 3 };
  const result = await readEmployeePayroll(viewer, new URLSearchParams(), { ...deps(null), findCurrent: async () => current });
  assert.deepEqual(result.body, { month: '2026-10', state: 'current_estimate', estimatedAccrued: 60300,
    earnings: [{ label: 'Оптовые продажи', amount: 60300 }], verifiedThrough: '2026-10-19', savedAdvance: null });
  for (const patch of [{ userId: 8 }, { periodKey: '2026-09' }, { grossPay: NaN }, { verifiedThrough: '2026-09-30' }]) {
    const rejected = await readEmployeePayroll(viewer, new URLSearchParams(), { ...deps(null), findCurrent: async () => ({ ...current, ...patch }) });
    assert.ok('state' in rejected.body); assert.equal(rejected.body.state, 'unavailable');
  }
  const historical = await readEmployeePayroll(viewer, query(), { ...deps(null), findCurrent: async () => { throw Error('must not recompute history'); } });
  assert.ok('state' in historical.body); assert.equal(historical.body.state, 'unavailable');
});
test('a configured monthly salary is shown before FINAL without a sales date or inferred payout', async () => {
  const salary = { userId: 7, periodKey: '2026-10', monthlySalary: 50000 };
  const read = (value: typeof salary, final: PersonalPayrollRun | null = null) =>
    readEmployeePayroll(viewer, new URLSearchParams(), { ...deps(final), findCurrent: async () => value });
  const { body } = await read(salary);
  assert.deepEqual(body, { month: '2026-10', state: 'current_estimate', estimatedAccrued: 50000,
    earnings: [{ label: 'Оклад', amount: 50000 }], savedAdvance: null });
  assert.ok(validEmployeePayrollView(body, '2026-10'));
  for (const patch of [{ userId: 8 }, { periodKey: '2026-09' }, { monthlySalary: 0 }, { monthlySalary: Infinity }]) {
    assert.deepEqual((await read({ ...salary, ...patch })).body, { month: '2026-10', state: 'unavailable' });
  }
  const final = { ...run, period: { periodKey: '2026-10' } };
  assert.deepEqual((await read(salary, final)).body,
    { month: '2026-10', state: 'confirmed', accrued: 66000, paid: 66000, remaining: 0 });
});
test('missing earnings never falls back to gross with hidden bonuses; verified advances remain separate', async () => {
  const daily = { userId: 7, periodKey: '2026-10', grossPay: 60000, dayPay: 6000,
    verifiedThrough: '2026-10-17', attendanceCheckedAt: '2026-10-22T09:00:00Z', draftRevision: 3 };
  const read = (patch: object) => readEmployeePayroll(viewer, new URLSearchParams(), {
    ...deps(null), findCurrent: async () => ({ ...daily, ...patch }) });
  assert.deepEqual((await read({})).body, { month: '2026-10', state: 'unavailable' });
  for (const advance of [0, 13000, null]) {
    const result = await read({ earnings: [{ label: 'Выходы', amount: 6000 }, { label: 'Оптовые продажи', amount: 51000 }], advance });
    assert.equal((result.body as any).estimatedAccrued, 57000);
    assert.equal((result.body as any).savedAdvance, advance);
    assert.ok(!JSON.stringify(result.body).includes('grossPay'));
  }
});
test('confirmed first payment does not replace full posted salary, unknown payments never become zero', async () => {
  for (const settlement of [{ accrued: 66500, paid: 12000, remaining: 54500 },
    { accrued: 66500, paid: null, remaining: null }, { accrued: 66500, paid: 66500, remaining: 0 }]) {
    const result = await readEmployeePayroll(viewer, query(), { ...deps({ ...run, employeeResults: [{ ...run.employeeResults[0], grossPay: settlement.accrued }] }), findSettlement: async () => settlement });
    assert.deepEqual(result.body, { month: '2026-09', state: 'confirmed', ...settlement });
  }
});
test('verified earlier credit is disclosed, not added to cash paid or removed from accrued', async () => {
  const settlement = { accrued: 89100, paid: 89000, remaining: 0, creditedFromEarlier: 100 };
  assert.deepEqual((await readEmployeePayroll(viewer, query(), { ...deps({ ...run, employeeResults: [{ ...run.employeeResults[0], grossPay: settlement.accrued }] }), findSettlement: async () => settlement })).body,
    { month: '2026-09', state: 'confirmed', ...settlement });
  for (const creditedFromEarlier of [-1, NaN, 50, 200]) {
    const result = await readEmployeePayroll(viewer, query(), { ...deps({ ...run, employeeResults: [{ ...run.employeeResults[0], grossPay: settlement.accrued }] }), findSettlement: async () => ({ ...settlement, creditedFromEarlier }) });
    assert.equal((result.body as any).remaining, null);
    assert.equal((result.body as any).creditedFromEarlier, undefined);
  }
});

test('missing-day state is allowlisted only for the current projection; FINAL takes precedence', async () => {
  const daily = {userId:7,periodKey:'2026-10',grossPay:1234.56,verifiedThrough:'2026-10-23',
    attendanceCheckedAt:'2026-10-24T09:00:00Z',draftRevision:1,daysUnmarked:true,
    earnings:[{label:'Финбокс' as const,amount:1234.56}]};
  const result = await readEmployeePayroll(viewer,new URLSearchParams(),{...deps(null),findCurrent:async()=>daily});
  assert.equal((result.body as any).daysUnmarked,true);
  assert.equal((result.body as any).estimatedAccrued,1200);
  const final = await readEmployeePayroll(viewer,query(),{...deps(),findCurrent:async()=>{throw Error('must not read');}});
  assert.equal((final.body as any).state,'confirmed'); assert.equal((final.body as any).daysUnmarked,undefined);
});

test('partial 1C accrual cannot replace full FINAL, and payment outages preserve it', async () => {
  for (const findSettlement of [async () => ({ accrued: 12000, paid: 12000, remaining: 0 }), async () => { throw Error('1C offline'); }]) {
    assert.deepEqual((await readEmployeePayroll(viewer, query(), { ...deps(), findSettlement })).body,
      { month: '2026-09', state: 'confirmed', accrued: 66000, paid: null, remaining: null });
  }
  let amount: number | undefined;
  await readEmployeePayroll(viewer, query(), { ...deps(), findSettlement: async (_period, _user, accrued) => {
    amount = accrued; return { accrued, paid: 12000, remaining: accrued - 12000 };
  } });
  assert.equal(amount, 66000);
});

test('a replacement FINAL changes the monthly accrual without recomputation or a 1C read dependency', async () => {
  for (const grossPay of [66000, 71000]) {
    const final = { ...run, employeeResults: [{ ...run.employeeResults[0], grossPay }] };
    assert.deepEqual((await readEmployeePayroll(viewer, query(), {
      currentPeriod: () => '2026-10', findFinal: async () => final,
    })).body, { month: '2026-09', state: 'confirmed', accrued: grossPay, paid: null, remaining: null });
  }
});

test('FINAL retains agreed nearest-100 employee display and reconciles real 1C payments against it', async () => {
  for (const [grossPay, expected] of [[98961.78883000002, 99000], [66528.68, 66500], [66550, 66600], [0, 0]]) {
    const final = { ...run, employeeResults: [{ ...run.employeeResults[0], grossPay }] };
    const before = JSON.stringify(final);
    const result = await readEmployeePayroll(viewer, query(), { ...deps(final),
      findSettlement: async (_period, _user, accrued) => ({ accrued, paid: expected, remaining: 0 }) });
    assert.deepEqual(result.body, { month: '2026-09', state: 'confirmed', accrued: expected, paid: expected, remaining: 0 });
    assert.equal(JSON.stringify(final), before);
    assert.deepEqual((await readEmployeePayroll(viewer, query(), { ...deps(final), findSettlement: async () => null })).body,
      { month: '2026-09', state: 'confirmed', accrued: expected, paid: null, remaining: null });
  }
});

test('confirmed December shows only the signed-in employee’s stored campaign bonus', async () => {
  const component = 'Бонус за продажи по акции';
  const final: PersonalPayrollRun = {
    ...run, period: { periodKey: '2026-12' },
    employeeResults: [
      { ...run.employeeResults[0], calculationDetails: [{ component, amount: 200 }, { component: 'Аксессуары 5%', amount: 800 }],
        retailPromoBreakdown: [{ product: 'supglass', sold: 2, returned: 0, unitBonus: 100 }] },
      { ...run.employeeResults[1], calculationDetails: [{ component, amount: 2500 }] },
    ],
  };
  const read = (value: PersonalPayrollRun) => readEmployeePayroll(viewer, new URLSearchParams('month=2026-12'),
    { currentPeriod: () => '2027-01', findFinal: async () => value });
  assert.deepEqual((await read(final)).body, {
    month: '2026-12', state: 'confirmed', accrued: 66000, retailPromoBonus: 200, paid: null, remaining: null,
    retailPromoBreakdown: [{ product: 'supglass', sold: 2, returned: 0, unitBonus: 100 }],
  });

  const zero = { ...final, employeeResults: [{ ...final.employeeResults[0], calculationDetails: [{ component, amount: 0 }] }] };
  const confirmed = (await read(zero)).body;
  assert.ok('retailPromoBonus' in confirmed);
  assert.equal(confirmed.retailPromoBonus, 0);
  assert.ok(!('retailPromoBreakdown' in confirmed));
  const duplicate = { ...zero, employeeResults: [{ ...zero.employeeResults[0], calculationDetails: [{ component, amount: 0 }, { component, amount: 200 }] }] };
  assert.ok(!('retailPromoBonus' in (await read(duplicate)).body));
});

test('a verified zero campaign accrual is visible in the current breakdown', async () => {
  const result = await readEmployeePayroll(viewer, new URLSearchParams('month=2026-12'), {
    currentPeriod: () => '2026-12', findFinal: async () => null, findCurrent: async () => ({
      userId: viewer.id, periodKey: '2026-12', grossPay: 1500, verifiedThrough: '2026-12-03',
      attendanceCheckedAt: '2026-12-04T08:00:00Z', draftRevision: 1,
      earnings: [{ label: 'Аксессуары', amount: 1500 }, { label: 'Бонус за продажи по акции', amount: 0 }],
    }),
  });
  assert.deepEqual(result.body, { month: '2026-12', state: 'current_estimate', estimatedAccrued: 1500,
    verifiedThrough: '2026-12-03', savedAdvance: null,
    earnings: [{ label: 'Аксессуары', amount: 1500 }, { label: 'Бонус за продажи по акции', amount: 0 }],
  });
});
