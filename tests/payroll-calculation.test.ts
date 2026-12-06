import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PayrollBonusesEditor } from '../app/(dashboard)/admin/payroll/PayrollBonusesEditor';
import { parseFinboxReport } from '../lib/payroll-finbox';
import { PAYROLL_COMPENSATION_VERSION, getInitialPayrollBonuses, getRetailAccessoryTier, validatePayrollBonuses, validatePayrollCompensationSnapshot, validatePayrollCompensationVersion, type PayrollBonus } from '../lib/payroll-compensation';
import { buildPayrollSalesCompactSnapshot } from '../lib/payroll-sales-classification';
import { FILM_TRAINEE_NAME } from '../lib/payroll-trainee';
import { applyBelaPercentRule as calculateBelaPercent, buildFixedPayrollRows, buildFullPayrollRow as calculateSalesPayroll, buildPurchasePayrollRow as calculatePurchasePayroll, buildSalesPayrollSummaries, payrollEmployees } from '../lib/payroll-calculation-engine';
import { payrollEarnedToDate } from '../lib/payroll-daily-calculation';

type SalesRow = {
  manager: string;
  client: string;
  category: string;
  item: string;
  registrar: string;
  registrars: string[];
  revenue: number;
  cost: number;
  grossProfit: number;
  profitability: number;
  sourceCostReviewRows?: number;
  sourceCostCalculationPendingRows?: number;
};

type PayrollModule = {
  parsePayrollReport: (rows: Array<{ values: string[]; excelRow: number; indentLevel: number }>) => { headerMap: unknown; rows: unknown[] };
  classifySalesRows: (rows: SalesRow[]) => {
    rows: Array<SalesRow & { calculationType: string; base: number; bonus: number }>;
    wholesale: {
      totalRevenue: number;
      excludedTechRevenue: number;
      base: number;
      bonusEach: number;
    };
    typeSummaries: Array<{ type: string; label: string; rows: number; revenue: number; grossProfit: number; base: number; formula: string; bonus: number }>;
    counts: {
      total: number;
      wholesale: number;
      retail: number;
      credit: number;
      film: number;
      retailTech: number;
      accessory: number;
      wholesaleExcludedTech: number;
    };
    managerSummaries: Array<{
      manager: string;
      department: string;
      revenue: number;
      grossProfit: number;
      creditBonus: number;
      filmBonus: number;
      plotterBonus: number;
      techBonus: number;
      accessoryBonus: number;
      wholesaleBonus: number;
      totalBonus: number;
    }>;
  };
  buildFullPayrollRow: (
    summary: {
      manager: string;
      department: string;
      revenue: number;
      grossProfit: number;
      creditBonus: number;
      filmBonus: number;
      plotterBonus: number;
      techBonus: number;
      accessoryBonus: number;
      wholesaleBonus: number;
      totalBonus: number;
    },
    manual:
      | {
          workedDays: string;
          lateCount: string;
          advance: string;
          comment: string;
          agentCreditCommission?: string;
        }
      | undefined,
    employeeDirectory?: ReturnType<PayrollModule['buildPayrollEmployeeDirectory']>,
    period?: string,
  ) => {
    workedDays: number | null;
    lateCount: number | null;
    dayPay: number;
    disciplineBonus: number;
    salesBonus: number;
    agentCreditCommission: number;
    grossPay: number;
    netPay: number;
    manager: string;
    advance: number;
    fixedDeduction: number;
    salaryRule: string;
    payrollReasons: string[];
    belaBase?: number;
    belaPercentAmount?: number;
    minimumGuaranteeAdjustment?: number;
    oneTimeBonus?: number;
  };
  applyBelaPercentRule: (rows: ReturnType<PayrollModule['buildFullPayrollRow']>[], periodKey: string) => ReturnType<PayrollModule['buildFullPayrollRow']>[];
  applyPayrollBonuses: (rows: ReturnType<PayrollModule['buildFullPayrollRow']>[], bonuses: PayrollBonus[]) => ReturnType<PayrollModule['buildFullPayrollRow']>[];
  buildPurchasePayrollRow: (input: { advance: string; deduction: string; comment: string }, report: { fileName: string; base: number; sourceRow: number } | null) => ReturnType<PayrollModule['buildFullPayrollRow']>;
  applyRetailAccessoryTier: (
    summaries: ReturnType<PayrollModule['classifySalesRows']>['managerSummaries'],
    rows: Array<SalesRow & { calculationType: string; base: number; bonus: number }>,
    employeeDirectory: Record<string, { name: string; department: string; position: string; salaryType: 'retail_sales_bonus' | 'vl_percent' }>,
    periodKey: string,
  ) => { summaries: Array<{ manager: string; accessoryBase?: number; accessoryRate?: number; accessoryBonus: number; totalBonus: number }>; tier: { teamBase: number; rate: number; elevated: boolean; thresholdExceeded: boolean; ruleEnabled: boolean } };
  buildPayrollEmployeeDirectory: (
    users: Array<{
      name: string;
      payrollName: string | null;
      payrollSalaryType: string | null;
      payrollReportGroup: string | null;
      payrollFixedSalary: number | null;
      payrollRuleFrom: string | null;
      payrollRuleThrough: string | null;
      isActive: boolean;
    }>,
    periodKey: string,
    reportManagerNames?: Set<string>,
    useAgreedDays?: boolean,
  ) => Record<string, { name: string; salaryType: string }>;
  mapLegacyRetailTraineeRowsForPeriod: (rows: SalesRow[], month: string, year: string) => SalesRow[];
};

async function loadPayrollModule(): Promise<PayrollModule> {
  const sourcePath = resolve('app/(dashboard)/admin/payroll/PayrollClient.tsx');
  const generatedPath = resolve('tests/.generated/payroll-page-test-module.tsx');
  const source = readFileSync(sourcePath, 'utf8');
  // Exercise the real calculation functions without importing the dashboard UI
  // (its browser-only icon exports cannot be resolved by the Node test runner).
  const start = source.indexOf('type Row =');
  const end = source.indexOf('export default function AdminPayrollPage(');
  assert.ok(start > 0 && end > start, 'Payroll calculation boundaries must exist');
  const engineImport = source.match(/import \{[^\n]+\} from '@\/lib\/payroll-calculation-engine';/)?.[0];
  assert.ok(engineImport, 'ADMIN must use the shared calculation engine');
  const calculationSource = engineImport.replace('@/lib/', '../../lib/') + `\nimport { payrollDisplayName } from '../../lib/payroll-display-name';\nimport { FILM_TRAINEE_NAME, FILM_TRAINEE_PERIOD, isFilmTrainee, getPayrollServicePercent } from '../../lib/payroll-trainee';\nimport { getPayrollSalesManagerNameForPeriod } from '../../lib/payroll-sales-classification';\n` + source.slice(start, end);

  mkdirSync(dirname(generatedPath), { recursive: true });
  writeFileSync(generatedPath, `import { getBelaMinimum, getPayrollBonusTotal, getRetailAccessoryTier, isBelaBaseEmployee, payrollMoney, type PayrollBonus } from '../../lib/payroll-compensation';\nimport { PAYROLL_WORKBOOK_UNCONFIGURED_GROUP, getPayrollWorkbookCalculationText, getPayrollWorkbookComponentLabel, getPayrollWorkbookGroup, getPayrollWorkbookReviewCount, getPayrollWorkbookStatusLabel, isPayrollWorkbookPaidAdvanceCheck, isPayrollWorkbookSalaryTypeConfigured, sortPayrollWorkbookEmployees } from '../../lib/payroll-workbook';\nimport { isPayrollEmployeeRuleActive } from '../../lib/payroll-employee-rules';\nimport { classifyPayrollSalesRows } from '../../lib/payroll-sales-classification';\n${calculationSource}\nexport { parsePayrollReport, classifySalesRows, buildFullPayrollRow, buildPayrollEmployeeDirectory, mapLegacyRetailTraineeRowsForPeriod, applyRetailAccessoryTier, applyBelaPercentRule, applyPayrollBonuses, buildPurchasePayrollRow, downloadPayrollWorkbook };\n`, 'utf8');

  return import(pathToFileURL(generatedPath).href) as Promise<PayrollModule>;
}

let buildFullPayrollRow: PayrollModule['buildFullPayrollRow'];
let classifySalesRows: PayrollModule['classifySalesRows'];
let applyBelaPercentRule: PayrollModule['applyBelaPercentRule'];
let applyPayrollBonuses: PayrollModule['applyPayrollBonuses'];
let buildPurchasePayrollRow: PayrollModule['buildPurchasePayrollRow'];
let applyRetailAccessoryTier: PayrollModule['applyRetailAccessoryTier'];
let buildPayrollEmployeeDirectory: PayrollModule['buildPayrollEmployeeDirectory'];
let mapLegacyRetailTraineeRowsForPeriod: PayrollModule['mapLegacyRetailTraineeRowsForPeriod'];

before(async () => {
  const payrollModule = await loadPayrollModule();
  buildFullPayrollRow = payrollModule.buildFullPayrollRow;
  classifySalesRows = payrollModule.classifySalesRows;
  applyBelaPercentRule = payrollModule.applyBelaPercentRule;
  applyPayrollBonuses = payrollModule.applyPayrollBonuses;
  buildPurchasePayrollRow = payrollModule.buildPurchasePayrollRow;
  applyRetailAccessoryTier = payrollModule.applyRetailAccessoryTier;
  buildPayrollEmployeeDirectory = payrollModule.buildPayrollEmployeeDirectory;
  mapLegacyRetailTraineeRowsForPeriod = payrollModule.mapLegacyRetailTraineeRowsForPeriod;
});

describe('compact 1C payroll projection', () => {
  it('uses earned components for the open payout view without carrying in a full-month floor or fixed salary', () => {
    const period = '2026-12';
    const purchase = calculatePurchasePayroll(undefined, { fileName: 'test', base: 100_000, sourceRow: null }, undefined, { periodKey: period, workedDays: 2 });
    const belaSummary = buildSalesPayrollSummaries([], payrollEmployees).find(row => row.manager === 'Кештова Бэла');
    assert.ok(belaSummary);
    const bela = calculateSalesPayroll(belaSummary, undefined);
    const fixed = buildFixedPayrollRows({}, period);
    const month = calculateBelaPercent([purchase, bela, ...fixed], period);
    const earned = payrollEarnedToDate(month);
    const earnedPurchase = purchase.dayPay + purchase.purchasePercentAmount;
    assert.ok(purchase.grossPay > earnedPurchase);
    assert.equal(earned.get(purchase.manager), earnedPurchase);
    assert.equal(earned.get(bela.manager), earnedPurchase * 0.12);
    assert.equal(earned.get('Даудова Татьяна'), 0);
  });

  it('keeps the same manager components while omitting detailed sales rows', () => {
    const rows: SalesRow[] = [
      { manager: 'Ахобекова Залина', client: 'Опт', category: 'Кабели', item: 'Кабель', registrar: '', registrars: [], revenue: 100000, cost: 60000, grossProfit: 40000, profitability: 40 },
      { manager: 'Хурзокова Лиана', client: 'Опт', category: 'Смартфоны (хар-ки)', item: 'iPhone 17', registrar: '', registrars: [], revenue: 200000, cost: 180000, grossProfit: 20000, profitability: 10 },
      { manager: 'Чеченова Милана', client: 'Розница', category: 'Кабели', item: 'Кабель USB-C', registrar: '', registrars: [], revenue: 10000, cost: 4000, grossProfit: 6000, profitability: 60 },
      { manager: 'Чеченова Милана', client: 'Кредит/Рассрочка', category: 'Смартфоны (хар-ки)', item: 'iPhone 17', registrar: '', registrars: [], revenue: 120000, cost: 100000, grossProfit: 20000, profitability: 16.67, sourceCostCalculationPendingRows: 2 },
    ];
    const full = classifySalesRows(rows);
    const compact = buildPayrollSalesCompactSnapshot(rows, [], '2026-09');
    assert.deepEqual(compact.managerSummaries.map(({ accessoryBase: _base, accessoryRate: _rate, ...summary }) => summary), full.managerSummaries);
    assert.deepEqual(compact.wholesale, full.wholesale);
    assert.deepEqual(compact.typeSummaries, full.typeSummaries);
    assert.deepEqual(compact.counts, full.rows.length ? full.counts : compact.counts);
    assert.equal(compact.costPendingRows, 2);
    assert.equal('rows' in compact, false);
  });

  it('continues the service trainee from September without changing the June identity', () => {
    const row: SalesRow = { manager: 'СтажерРозница', client: 'Розница', category: 'Кабели', item: 'Кабель', registrar: '', registrars: [], revenue: 1000, cost: 500, grossProfit: 500, profitability: 50 };
    assert.equal(buildPayrollSalesCompactSnapshot([row], [], '2026-09').managerSummaries[0]?.manager, FILM_TRAINEE_NAME);
    assert.equal(buildPayrollSalesCompactSnapshot([row], [], '2026-08').managerSummaries.length, 0);
    assert.equal(buildPayrollSalesCompactSnapshot([row], [], '2026-10').managerSummaries[0]?.manager, FILM_TRAINEE_NAME);
    assert.ok(buildPayrollEmployeeDirectory([], '2026-10')[FILM_TRAINEE_NAME]);
    assert.ok(buildPayrollEmployeeDirectory([], '2027-01')[FILM_TRAINEE_NAME]);
    assert.equal(buildPayrollEmployeeDirectory([], '2026-08')[FILM_TRAINEE_NAME], undefined);
    assert.equal(buildPayrollSalesCompactSnapshot([row], [], '2026-06').managerSummaries[0]?.manager, 'Костеренко Магомед');
  });
});

describe('September service-only trainee', () => {
  it('reproduces the verified service base and validates saved 70% details', () => {
    const row = { employeeName: FILM_TRAINEE_NAME, salaryType: 'retail_sales_bonus', salaryRule: 'noDayPay', dayPay: 0, disciplineBonus: 0, filmBonus: 30240, plotterBonus: 0, techBonus: 0, accessoryBonus: 0, creditBonus: 0, agentCreditCommission: 0, oneTimeBonus: 0, fixedDeduction: 0, advance: 0, grossPay: 30240, netPay: 30240,
      calculationDetails: [{ component: 'Услуги оказываемые 70%', base: 43200, amount: 30240 }, { component: 'Начислено за месяц', amount: 30240 }, { component: 'К выплате', amount: 30240 }] };
    const totals = { grossPay: 30240, netPay: 30240, advance: 0 };
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], [], '2026-09', totals));
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], [], '2026-10', totals));
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], [], '2027-01', totals));
    assert.throws(() => validatePayrollCompensationSnapshot([row], [], '2026-08', totals));
    assert.throws(() => validatePayrollCompensationSnapshot([{ ...row, dayPay: 600 }], [], '2026-09', totals));
    assert.throws(() => validatePayrollCompensationSnapshot([{ ...row, accessoryBonus: 50 }], [], '2026-09', totals));
    assert.throws(() => validatePayrollCompensationSnapshot([{ ...row, calculationDetails: row.calculationDetails.map(detail => ({ ...detail, component: detail.component.replace('70%', '50%') })) }], [], '2026-09', totals));
  });
  it('pays 70% of all services including returns, never goods or day/discipline pay', () => {
    const make = (category: string, item: string, revenue: number): SalesRow => ({ manager: 'СтажерРозница', client: 'Розница', category, item, revenue, cost: 0, grossProfit: revenue, profitability: 100, registrar: '', registrars: [] });
    const source = [make('Услуги оказываемые', 'Поклейка брони', 400), make('Услуги оказываемые', 'Другая услуга без слова поклейка', 1000), make('Услуги оказываемые', 'Возврат услуги', -100), make('Защитные стекла и пленки', 'Защитная пленка плоттера', 5000), make('Смартфоны', 'iPhone', 100000), make('Кабели', 'Кабель', 1000)];
    const mapped = mapLegacyRetailTraineeRowsForPeriod(source, '8', '2026');
    const full = classifySalesRows(mapped);
    const compact = buildPayrollSalesCompactSnapshot(source, [], '2026-09');
    const summary = full.managerSummaries[0];
    assert.equal(summary.manager, FILM_TRAINEE_NAME);
    assertMoney(summary.filmBonus, 910);
    assertMoney(summary.totalBonus, 910);
    assertMoney(compact.managerSummaries[0].totalBonus, 910);
    assert.equal(full.rows.filter(row => row.calculationType === 'MANUAL_EXCLUDED').length, 3);
    const directory = buildPayrollEmployeeDirectory([], '2026-09');
    assert.equal(buildPayrollEmployeeDirectory([], '2026-08')[FILM_TRAINEE_NAME], undefined);
    assert.ok(buildPayrollEmployeeDirectory([], '2026-10')[FILM_TRAINEE_NAME]);
    assertMoney(buildPayrollSalesCompactSnapshot(source, [], '2026-10').managerSummaries[0].totalBonus, 910);
    const result = buildFullPayrollRow(summary, { workedDays: '20', lateCount: '0', advance: '0', comment: '' }, directory);
    assertMoney(result.grossPay, 910);
    assertMoney(result.netPay, 910);
    assertMoney(result.dayPay, 0);
    assert.deepEqual(result.payrollReasons, []);
    const paid = buildFullPayrollRow(summary, { workedDays: '', lateCount: '', advance: '300', comment: '' }, directory);
    assertMoney(paid.grossPay, 910);
    assertMoney(paid.netPay, 610);
    const other = classifySalesRows(source.slice(0, 2).map(row => ({ ...row, manager: 'Чеченова Милана' })));
    assertMoney(other.managerSummaries[0].filmBonus, 700);
  });
});

describe('August 2026 minimum and one-time premiums', () => {
  function payrollRow(manager: string, grossPay: number, advance = 0) {
    const row = buildFullPayrollRow({ manager, department: 'Розница', revenue: 0, grossProfit: 0, creditBonus: 0, filmBonus: 0, plotterBonus: 0, techBonus: 0, accessoryBonus: 0, wholesaleBonus: 0, totalBonus: 0 }, { workedDays: '20', lateCount: '0', advance: String(advance), comment: '' });
    return { ...row, grossPay, netPay: grossPay - advance, payrollReasons: [] };
  }
  function calculate(base: number, period = '2026-08', advance = 0, bonuses: PayrollBonus[] = []) {
    return applyPayrollBonuses(applyBelaPercentRule([payrollRow('Кештова Бэла', 0, advance), payrollRow('Тохов Астемир', base)], period), bonuses);
  }
  it('preserves the July rule and starts the guarantee in August', () => {
    assertMoney(calculate(700000, '2026-07')[0].grossPay, 84000);
    const bela = calculate(700000)[0];
    assertMoney(bela.belaPercentAmount!, 84000);
    assertMoney(bela.minimumGuaranteeAdjustment!, 16000);
    assertMoney(bela.grossPay, 100000);
    assertMoney(calculate(700000, '2026-09')[0].grossPay, 100000);
  });
  it('does not cap a calculation above 100000 and subtracts advances after the floor', () => {
    assertMoney(calculate(900000)[0].grossPay, 108000);
    assertMoney(calculate(900000)[0].minimumGuaranteeAdjustment!, 0);
    assertMoney(calculate(700000, '2026-08', 30000)[0].netPay, 70000);
    assertMoney(calculate(100000 / 0.12)[0].minimumGuaranteeAdjustment!, 0);
  });
  it('names a missing lateness input precisely without claiming that worked days are missing', () => {
    const row = buildFullPayrollRow(
      { manager: 'Кумахова Диана', department: 'Розница', revenue: 0, grossProfit: 0, creditBonus: 0, filmBonus: 0, plotterBonus: 0, techBonus: 0, accessoryBonus: 0, wholesaleBonus: 0, totalBonus: 0 },
      { workedDays: '17', lateCount: '', advance: '', comment: '' },
    );
    assert.equal(row.workedDays, 17);
    assert.deepEqual(row.payrollReasons, ['Не указаны опоздания']);
  });
  it('keeps premiums outside the 12% base and adds Bela premiums above her guarantee', () => {
    const bonuses = validatePayrollBonuses([
      { id: 'a', employeeName: 'Тохов Астемир', amount: '20000', reason: 'Рекорд' },
      { id: 'b', employeeName: 'Кештова Бэла', amount: '5000', reason: 'Премия' },
    ], ['Тохов Астемир', 'Кештова Бэла']);
    const rows = calculate(900000, '2026-08', 0, bonuses);
    assertMoney(rows[0].belaBase!, 900000);
    assertMoney(rows[0].grossPay, 113000);
    assertMoney(rows[1].grossPay, 920000);
    assertMoney(calculate(700000, '2026-08', 0, bonuses)[0].grossPay, 105000);
  });
  it('does not absorb Astemir premiums into his minimum or alter his existing formula', () => {
    const row = buildPurchasePayrollRow({ advance: '30000', deduction: '1000', comment: '' }, { fileName: 'demo.csv', base: 4000000, sourceRow: 2 });
    const bonuses = validatePayrollBonuses(getInitialPayrollBonuses('2026-08').slice(0, 1), ['Тохов Астемир']);
    const result = applyPayrollBonuses([row], bonuses)[0];
    assertMoney(row.grossPay, 100000);
    assertMoney(result.grossPay, 120000);
    assertMoney(result.netPay, 89000);
    const aboveMinimum = buildPurchasePayrollRow({ advance: '', deduction: '', comment: '' }, { fileName: 'demo.csv', base: 6000000, sourceRow: 2 });
    assertMoney(aboveMinimum.grossPay, 117000);
    assert.deepEqual(aboveMinimum.payrollReasons, []);
  });
  it('prefills only the approved August awards and returns independent drafts', () => {
    const drafts = getInitialPayrollBonuses('2026-08');
    assert.deepEqual(drafts.map((row) => row.amount), ['20000', '15000', '5000']);
    drafts[0].amount = '1';
    assert.equal(getInitialPayrollBonuses('2026-08')[0].amount, '20000');
    assert.deepEqual(getInitialPayrollBonuses('2026-07'), []);
    assert.deepEqual(getInitialPayrollBonuses('2026-09'), []);
  });
  it('rejects incomplete, negative, excessive precision, duplicate and unmapped awards', () => {
    const draft = { id: 'one', employeeName: 'Тохов Астемир', amount: '20 000,50', reason: 'Рекорд' };
    assert.equal(validatePayrollBonuses([draft], [draft.employeeName])[0].amount, 20000.5);
    for (const amount of ['', '0', '-1', 'NaN', '1.001', '1e3', 'Infinity']) assert.throws(() => validatePayrollBonuses([{ ...draft, amount }], [draft.employeeName]));
    assert.throws(() => validatePayrollBonuses([{ ...draft, reason: '  ' }], [draft.employeeName]));
    assert.throws(() => validatePayrollBonuses([draft, draft], [draft.employeeName]));
    assert.throws(() => validatePayrollBonuses([draft], []));
    assert.deepEqual(validatePayrollBonuses([], []), []);
  });
  it('validates persisted premium totals and rejects an altered guarantee', () => {
    const purchase = buildPurchasePayrollRow({ advance: '', deduction: '', comment: '' }, { fileName: 'demo', base: 4000000, sourceRow: 2 });
    const rows = applyPayrollBonuses(applyBelaPercentRule([payrollRow('Кештова Бэла', 0), purchase], '2026-08'), []).map((row) => ({ ...row, employeeName: row.manager, calculationDetails: row.salaryRule === 'belaPercent' ? [
      { component: 'Начисление 12%', amount: 12000 }, { component: 'Доплата до минимальной зарплаты', amount: 88000 },
      { component: 'Начислено за месяц', amount: 100000 },
      { component: 'К выплате', amount: 100000 },
    ] : [
      { component: 'Оплата по дням', amount: 12000 }, { component: 'Закупки 1,75%', amount: 70000 },
      { component: 'Доплата закупщику до минимальной зарплаты', amount: 18000 },
      { component: 'Начислено за месяц', amount: 100000 }, { component: 'К выплате', amount: 100000 },
    ] }));
    const totals = { grossPay: 200000, netPay: 200000, advance: 0 };
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot(rows, [], '2026-08', totals));
    assert.throws(() => validatePayrollCompensationSnapshot([{ ...rows[0], grossPay: 101000, netPay: 101000 }, rows[1]], [], '2026-08', totals));
    assert.throws(() => validatePayrollCompensationSnapshot(rows, [], '2026-08', { ...totals, grossPay: 1 }));
  });
  it('keeps source warnings on their owner instead of duplicating them onto Bela', () => {
    const rows = applyBelaPercentRule([payrollRow('Кештова Бэла', 0), { ...payrollRow('Тохов Астемир', 12000), payrollReasons: ['Отчёт закупок не загружен'] }], '2026-08');
    assert.deepEqual(rows[0].payrollReasons, []);
    assert.deepEqual(rows[1].payrollReasons, ['Отчёт закупок не загружен']);
  });
});

describe('payroll save safety gates', () => {
  it('rejects stale clients from August onward without changing July compatibility', () => {
    assert.doesNotThrow(() => validatePayrollCompensationVersion(undefined, undefined, '2026-07'));
    for (const period of ['2026-08', '2026-09', '2027-01']) {
      assert.throws(() => validatePayrollCompensationVersion(undefined, undefined, period), /актуальная версия/);
      assert.throws(() => validatePayrollCompensationVersion('payroll-accessory-tier-v2', [], period), /Неизвестная версия/);
      assert.doesNotThrow(() => validatePayrollCompensationVersion(PAYROLL_COMPENSATION_VERSION, [], period));
    }
    assert.throws(() => validatePayrollCompensationVersion('old', [], '2026-07'), /Неизвестная/);
    assert.throws(() => validatePayrollCompensationVersion(undefined, [], '2026-07'), /новая версия/);
  });
  function fixture() {
    const bonuses = validatePayrollBonuses([{ id: 'fixed', employeeName: 'Улубиев Марат', amount: '7000', reason: 'За результат' }], ['Улубиев Марат']);
    const row = { employeeName: 'Улубиев Марат', salaryType: 'fixed_salary', salaryRule: 'fixedSalary', fixedSalary: 10000, fixedBonus: 1000, fixedDeduction: 500, advance: 2000, oneTimeBonus: 7000, grossPay: 18000, netPay: 15500,
      calculationDetails: [
        { component: 'Фиксированный оклад', amount: 10000 }, { component: 'Премия', amount: 1000 },
        { component: 'Разовая премия', amount: 7000, comment: 'За результат' },
        { component: 'Аванс', amount: -2000 }, { component: 'Удержание', amount: -500 },
        { component: 'Начислено за месяц', amount: 18000 }, { component: 'К выплате', amount: 15500 },
      ],
    };
    return { row, bonuses, totals: { grossPay: 18000, netPay: 15500, advance: 2000 } };
  }
  it('accepts regular plus one-time fixed bonuses without double counting', () => {
    const { row, bonuses, totals } = fixture();
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], bonuses, '2026-08', totals));
  });
  it('accepts an omitted zero advance, deduction and regular bonus in saved details', () => {
    const row = {
      employeeName: 'Улубиев Марат', salaryType: 'fixed_salary', salaryRule: 'fixedSalary',
      fixedSalary: 10000, fixedBonus: 0, fixedDeduction: 0, advance: 0, oneTimeBonus: 0,
      grossPay: 10000, netPay: 10000,
      calculationDetails: [
        { component: 'Фиксированный оклад', amount: 10000 },
        { component: 'Начислено за месяц', amount: 10000 },
        { component: 'К выплате', amount: 10000 },
      ],
    };
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], [], '2026-08', { grossPay: 10000, netPay: 10000, advance: 0 }));
  });
  it('rejects missing, duplicate, nonfinite and wrong payout details', () => {
    const { row, bonuses, totals } = fixture();
    for (const calculationDetails of [undefined, [], [null], [...row.calculationDetails, row.calculationDetails[0]], row.calculationDetails.map(item => item.component === 'К выплате' ? { ...item, amount: 1 } : item), row.calculationDetails.map(item => ({ ...item, amount: NaN }))]) {
      assert.throws(() => validatePayrollCompensationSnapshot([{ ...row, calculationDetails }], bonuses, '2026-08', totals));
    }
  });
  it('rejects compensating component errors even when their sum still matches', () => {
    const { row, bonuses, totals } = fixture();
    row.calculationDetails[0].amount += 100;
    row.calculationDetails[1].amount -= 100;
    assert.throws(() => validatePayrollCompensationSnapshot([row], bonuses, '2026-08', totals));
  });
  it('matches each premium and its reason rather than only the aggregate', () => {
    const { row, bonuses, totals } = fixture();
    row.calculationDetails[2].comment = 'Другая причина';
    assert.throws(() => validatePayrollCompensationSnapshot([row], bonuses, '2026-08', totals));
    row.calculationDetails[2].comment = 'За результат';
    row.calculationDetails[2].component = 'Премия';
    assert.throws(() => validatePayrollCompensationSnapshot([row], bonuses, '2026-08', totals));
  });
  it('preserves existing per-component Excel rounding, including fractional and negative amounts', () => {
    const row = { employeeName: 'Чеченова Милана', salaryType: 'retail_sales_bonus', salaryRule: 'standard', dayPay: 0, filmBonus: 1.004, plotterBonus: 0, techBonus: -0.006, accessoryBonus: 1.004, creditBonus: 0, disciplineBonus: 0, agentCreditCommission: 0, advance: 0, fixedDeduction: 0, oneTimeBonus: 0, grossPay: 2.002, netPay: 2.002,
      calculationDetails: [{ component: 'Услуги оказываемые 50%', amount: 1 }, { component: 'Техника 10% от ВП', amount: -0.01 }, { component: 'Аксессуары 5%', amount: 1 }, { component: 'Начислено за месяц', amount: 2 }, { component: 'К выплате', amount: 2 }],
    };
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], [], '2026-07', { grossPay: 2.002, netPay: 2.002, advance: 0 }));
  });
  it('accepts only the fixed accessory rate in a new August snapshot', () => {
    const row = {
      employeeName: retailManager, salaryType: 'retail_sales_bonus', salaryRule: 'standard', dayPay: 0,
      filmBonus: 0, plotterBonus: 0, techBonus: 0, accessoryBonus: 50_000.05, creditBonus: 0,
      disciplineBonus: 0, agentCreditCommission: 0, advance: 0, fixedDeduction: 0, oneTimeBonus: 0,
      grossPay: 50_000.05, netPay: 50_000.05,
      calculationDetails: [
        { component: 'Аксессуары 5%', base: 1_000_001, amount: 50_000.05 },
        { component: 'Начислено за месяц', amount: 50_000.05 },
        { component: 'К выплате', amount: 50_000.05 },
      ],
    };
    const totals = { grossPay: 50_000.05, netPay: 50_000.05, advance: 0 };
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([row], [], '2026-08', totals));
    assert.throws(() => validatePayrollCompensationSnapshot([{ ...row, calculationDetails: row.calculationDetails.map((detail) => detail.component === 'Аксессуары 5%' ? { ...detail, component: 'Аксессуары 7%' } : detail) }], [], '2026-08', totals));
  });
});

describe('payroll detail opening', () => {
  const source = readFileSync(resolve('app/(dashboard)/admin/payroll/PayrollClient.tsx'), 'utf8');
  const expression = source.match(/const selectedManagerStatus = ([\s\S]*?);\n/)?.[1];
  assert.ok(expression, 'The live detail status selector must exist');
  const selectStatus = new Function('selectedManagerPayroll', 'selectedManagerSummary', 'selectedManagerClassification', 'getManagerStatus', `return (${expression});`);
  it('opens Bela without personal sales and preserves her own payroll warnings', () => {
    const row = { salaryType: 'vl_percent', payrollStatus: 'Проверить', payrollReasons: ['Аванс больше начислений'] };
    assert.deepEqual(selectStatus(row, null, {}, () => { throw Error('Bela must not require sales'); }), { status: 'Проверить', reason: row.payrollReasons[0] });
  });
  it('opens Bela without warnings and preserves fixed and purchase detail behavior', () => {
    for (const salaryType of ['vl_percent', 'fixed_salary', 'purchase_manager']) {
      assert.deepEqual(selectStatus({ salaryType, payrollStatus: 'OK', payrollReasons: [] }, null, {}, () => null), { status: 'OK', reason: 'замечаний нет' });
    }
  });
  it('retains the sales audit status and closes when selection is cleared', () => {
    const audit = { status: 'Проверить', reason: 'Проверить продажи' };
    assert.equal(selectStatus({ salaryType: 'retail_sales_bonus' }, {}, { rows: [], accessoryExcludedRows: [] }, () => audit), audit);
    assert.equal(selectStatus(null, null, {}, () => audit), null);
  });
});

describe('employee-scoped premium editor', () => {
  // The Node runner uses classic JSX for the shared Input component; Next uses
  // automatic JSX. Supply React only for this suite, without changing shared UI.
  const testGlobal = globalThis as typeof globalThis & { React?: typeof React };
  const previousReact = testGlobal.React;
  before(() => { testGlobal.React = React; });
  after(() => { if (previousReact === undefined) Reflect.deleteProperty(testGlobal, 'React'); else testGlobal.React = previousReact; });
  const props = { employeeName: 'Тохов Астемир', employees: [], drafts: getInitialPayrollBonuses('2026-08').slice(0, 1), error: '', disabled: false, onChange: () => {} };
  it('keeps the employee fixed and renders the existing award without another employee picker', () => {
    const html = renderToStaticMarkup(createElement(PayrollBonusesEditor, props));
    assert.ok(html.includes('Премии: Тохов Астемир'));
    assert.ok(html.includes('value="20000"'));
    assert.ok(html.includes('Первый результат по закупкам свыше 100 000 ₽'));
    assert.ok(!html.includes('<select'));
  });
  it('does not create a legacy fixed-pay field for a new award', () => {
    const html = renderToStaticMarkup(createElement(PayrollBonusesEditor, { ...props, drafts: [] }));
    assert.ok(html.includes('Премий в этом месяце нет'));
    assert.ok(!html.includes('Прежняя премия'));
  });
  it('preserves a legacy amount visibly in the same editor without converting it into a new award', () => {
    const html = renderToStaticMarkup(createElement(PayrollBonusesEditor, { ...props, drafts: [], legacyBonus: { amount: '1500', onChange: () => {} } }));
    assert.ok(html.includes('value="1500"'));
    assert.ok(html.includes('Не добавляйте ту же сумму повторно'));
    assert.ok(!html.includes('Сумма премии 1'));
  });
  it('allows incomplete old drafts to be assigned instead of silently hiding them', () => {
    const html = renderToStaticMarkup(createElement(PayrollBonusesEditor, { ...props, employeeName: undefined, employees: ['Тохов Астемир'] }));
    assert.ok(html.includes('<select'));
    assert.ok(html.includes('Премии без сопоставленного сотрудника'));
  });
  it('disables bonus changes while the period is closed or a save is in progress', () => {
    const html = renderToStaticMarkup(createElement(PayrollBonusesEditor, { ...props, disabled: true }));
    assert.match(html, /<fieldset[^>]*disabled/);
    assert.match(html, /<button[^>]*disabled[^>]*>Добавить премию/);
  });
});

const retailManager = 'Чеченова Милана';
const wholesaleManager = 'Ахобекова Залина';
const asadManager = 'Икаев Асад';
const traineeManager = 'СтажерРозница';
const traineeAliasVariants = ['Косторенко Магомед', 'Магомед Косторенко', 'Магомед Косторенко (стажёр)', 'Костеренко Магомед', 'Магомед Костеренко', 'Костенко Магомед', 'Магомед Костенко', 'Костанко Магомед', 'Магомед Костанко', 'Костаренко Магомед', 'Магомед Костаренко'];
const excludedPayrollManagers = ['Кештова Аслан', 'Кештова Амир', 'Кештов Аслан', 'Кештов Амир', 'Атабиева Муслим', 'Атабиев Муслим'];
const creditClient = 'Кредит/рассрочка';
const regularClient = 'Розничный покупатель';

function salesRow(overrides: Partial<SalesRow>): SalesRow {
  return {
    manager: retailManager,
    client: regularClient,
    category: 'Аксессуары',
    item: 'Тестовая позиция, TEST',
    registrar: 'Реализация товаров и услуг',
    registrars: ['Реализация товаров и услуг'],
    revenue: 0,
    cost: 0,
    grossProfit: 0,
    profitability: 0,
    ...overrides,
  };
}

function managerSummary(rows: SalesRow[], manager: string) {
  const summary = classifySalesRows(rows).managerSummaries.find((item) => item.manager === manager);
  assert.ok(summary, `Expected payroll summary for ${manager}`);
  return summary;
}

function assertMoney(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.000001, `Expected ${actual} to equal ${expected}`);
}

describe('retail accessory rate', () => {
  const retailEmployee = (name: string) => ({ name, department: 'Розничные продажи', position: 'Менеджер', salaryType: 'retail_sales_bonus' as const });
  const operationsEmployee = (name: string) => ({ name, department: 'Финансы и операционный контроль', position: 'Управляющий', salaryType: 'vl_percent' as const });

  it('keeps the former threshold observable but disabled', () => {
    assert.equal(getRetailAccessoryTier('2026-07', 1_500_000).rate, 0.05);
    assert.equal(getRetailAccessoryTier('2026-08', 1_000_000).rate, 0.05);
    const tier = getRetailAccessoryTier('2026-08', 1_000_000.01);
    assert.equal(tier.rate, 0.05);
    assert.equal(tier.thresholdExceeded, true);
    assert.equal(tier.ruleEnabled, false);
    assert.equal(tier.elevated, false);
  });

  it('applies the fixed 5% rate to every eligible manager personal base, including Diana', () => {
    const diana = 'Кумахова Диана';
    const classification = classifySalesRows([
      salesRow({ manager: retailManager, category: 'Защитные стекла и пленки', revenue: 600_000, cost: 300_000, grossProfit: 300_000 }),
      salesRow({ manager: diana, category: 'Защитные стекла и пленки', revenue: 400_000.01, cost: 200_000, grossProfit: 200_000.01 }),
    ]);
    const result = applyRetailAccessoryTier(classification.managerSummaries, classification.rows, {
      [retailManager]: retailEmployee(retailManager),
      [diana]: retailEmployee(diana),
    }, '2026-08');

    assert.equal(result.tier.elevated, false);
    assert.equal(result.tier.thresholdExceeded, true);
    assertMoney(result.tier.teamBase, 1_000_000.01);
    assertMoney(result.summaries.find((row) => row.manager === retailManager)!.accessoryBonus, 30_000);
    assertMoney(result.summaries.find((row) => row.manager === diana)!.accessoryBonus, 20_000.0005);
    assert.equal(result.summaries.find((row) => row.manager === diana)!.accessoryRate, 0.05);
  });

  it('keeps Asad in August history but excludes his default rule from September onward', () => {
    assert.ok(buildPayrollEmployeeDirectory([], '2026-08')['Икаев Асад']);
    assert.equal(buildPayrollEmployeeDirectory([], '2026-09')['Икаев Асад'], undefined);
    assert.equal(buildPayrollEmployeeDirectory([], '2026-10')['Икаев Асад'], undefined);
  });

  it('pays the procurement trainee only for entered days from October, with no automatic sales or discipline bonus', () => {
    const manager = 'Кумыков Мухаммед';
    assert.equal(buildPayrollEmployeeDirectory([], '2026-09')[manager], undefined);
    const directory = buildPayrollEmployeeDirectory([], '2026-10', new Set(), false);
    assert.equal(directory[manager].salaryType, 'purchase_daily');
    const summary = { manager, department: 'Розница', revenue: 10000, grossProfit: 1000, creditBonus: 100, filmBonus: 100, plotterBonus: 100, techBonus: 100, accessoryBonus: 100, wholesaleBonus: 100, totalBonus: 600 };
    const row = buildFullPayrollRow(summary, { workedDays: '5', lateCount: '0', advance: '', comment: '' }, directory);
    assertMoney(row.dayPay, 7500);
    assertMoney(row.grossPay, 7500);
    assertMoney(row.netPay, 7500);
    assertMoney(row.salesBonus, 0);
    assert.equal(row.lateCount, null);
    assert.deepEqual(row.payrollReasons, []);
    const snapshot = { ...row, employeeName: manager, oneTimeBonus: 0, calculationDetails: [
      { component: 'Оплата по дням', amount: 7500 },
      { component: 'Начислено за месяц', amount: 7500 },
      { component: 'К выплате', amount: 7500 },
    ] };
    assert.doesNotThrow(() => validatePayrollCompensationSnapshot([snapshot], [], '2026-10', { grossPay: 7500, netPay: 7500, advance: 0 }));
    assert.throws(() => validatePayrollCompensationSnapshot([{ ...snapshot, calculationDetails: snapshot.calculationDetails.slice(1) }], [], '2026-10', { grossPay: 7500, netPay: 7500, advance: 0 }));
    const paid = buildFullPayrollRow(summary, { workedDays: '5', lateCount: '', advance: '7500', comment: '' }, directory);
    assertMoney(paid.grossPay, 7500);
    assertMoney(paid.netPay, 0);
    const missing = buildFullPayrollRow(summary, undefined, directory);
    assertMoney(missing.grossPay, 0);
    assert.ok(missing.payrollReasons.includes('Не заполнены отработанные дни'));
    assert.ok(!missing.payrollReasons.includes('Не указаны опоздания'));
  });

  it('uses agreed monthly days for Muhammad, ignoring stale browser days and subtracting advances once', () => {
    const manager = 'Кумыков Мухаммед';
    const summary = { manager, department: 'Розница', revenue: 0, grossProfit: 0, creditBonus: 0, filmBonus: 0, plotterBonus: 0, techBonus: 0, accessoryBonus: 0, wholesaleBonus: 0, totalBonus: 0 };
    for (const [period, gross] of [['2026-10', 24000]] as const) {
      const directory = buildPayrollEmployeeDirectory([], period);
      for (const workedDays of ['', '5', '31']) {
        const row = buildFullPayrollRow(summary, { workedDays, lateCount: '', advance: '7500', comment: '' }, directory);
        assertMoney(row.grossPay, gross);
        assertMoney(row.netPay, gross - 7500);
        assert.deepEqual(row.payrollReasons, []);
      }
    }
  });

  it('keeps an inactive portal account in payroll only when a current explicit rule has actual report activity', () => {
    const diana = 'Кумахова Диана';
    const user = {
      name: diana,
      payrollName: diana,
      payrollSalaryType: 'retail_sales_bonus',
      payrollReportGroup: 'Розничные продажи',
      payrollFixedSalary: null,
      payrollRuleFrom: null,
      payrollRuleThrough: null,
      isActive: false,
    };

    const withSales = buildPayrollEmployeeDirectory([user], '2026-08', new Set([diana]));
    const withoutSales = buildPayrollEmployeeDirectory([user], '2026-08', new Set());
    const expired = buildPayrollEmployeeDirectory([{ ...user, payrollRuleThrough: '2026-07' }], '2026-08', new Set([diana]));

    assert.equal(withSales[diana]?.salaryType, 'retail_sales_bonus');
    assert.equal(withoutSales[diana], undefined);
    assert.equal(expired[diana], undefined);
  });

  it('does not let non-retail salary formulas raise the team tier', () => {
    const bela = 'Кештова Бэла';
    const classification = classifySalesRows([
      salesRow({ manager: retailManager, category: 'Защитные стекла и пленки', revenue: 900_000, cost: 450_000, grossProfit: 450_000 }),
      salesRow({ manager: bela, category: 'Защитные стекла и пленки', revenue: 2_000_000, cost: 1_000_000, grossProfit: 1_000_000 }),
    ]);
    const result = applyRetailAccessoryTier(classification.managerSummaries, classification.rows, {
      [retailManager]: retailEmployee(retailManager),
      [bela]: operationsEmployee(bela),
    }, '2026-08');

    assert.equal(result.tier.elevated, false);
    assertMoney(result.tier.teamBase, 900_000);
    assertMoney(result.summaries.find((row) => row.manager === retailManager)!.accessoryBonus, 45_000);
  });
});

describe('payroll calculation regression rules', () => {
  it('keeps an employee from a new 1C report visible without guessing a salary formula', () => {
    const summary = {
      manager: 'Новый сотрудник', department: 'Розница', revenue: 100000, grossProfit: 30000,
      creditBonus: 0, filmBonus: 0, plotterBonus: 0, techBonus: 3000, accessoryBonus: 0,
      wholesaleBonus: 0, totalBonus: 3000,
    };
    const row = (buildFullPayrollRow as unknown as (value: typeof summary, manual: undefined, directory: Record<string, never>) => {
      salaryType: string; grossPay: number; payrollReasons: string[];
    })(summary, undefined, {});

    assert.equal(row.salaryType, 'unconfigured');
    assert.equal(row.grossPay, 0);
    assert.deepEqual(row.payrollReasons, ['Не настроено правило зарплаты для выбранного периода']);
  });

  it('applies confirmed Finbox kopecks through the existing Diana formula without accumulating or changing advances', () => {
    const preview = parseFinboxReport('Начальный остаток на 2026-08-01\t0\n01.08.2026\tНачисление агентского вознаграждения\t85373.06\nКонечный остаток на 2026-08-31\t85373.06', '2026-08');
    assert.deepEqual(preview.errors, []);
    const summary = managerSummary([salesRow({ manager: 'Кумахова Диана', revenue: 1000, cost: 400, grossProfit: 600 })], 'Кумахова Диана');
    const manual = { workedDays: '17', lateCount: '0', advance: '5000', comment: 'demo', agentCreditCommission: '85373' };
    const previous = buildFullPayrollRow(summary, manual);
    const updatedManual = { ...manual, agentCreditCommission: preview.amount };
    const updated = buildFullPayrollRow(summary, updatedManual);
    assertMoney(updated.agentCreditCommission, 85373.06);
    assertMoney(updated.grossPay - previous.grossPay, 0.06);
    assertMoney(updated.netPay - previous.netPay, 0.06);
    assert.equal(updated.advance, 5000);
    assert.equal(updated.dayPay, previous.dayPay);
    assert.equal(updated.salesBonus, previous.salesBonus);
    assert.deepEqual(buildFullPayrollRow(summary, { ...updatedManual, agentCreditCommission: preview.amount }), updated);
    const december = buildFullPayrollRow(summary, updatedManual, undefined, '2026-12');
    assert.equal(december.dayPay, 0);
    assert.equal(december.disciplineBonus, 0);
    assert.equal(december.salesBonus, updated.salesBonus);
    assert.equal(december.agentCreditCommission, updated.agentCreditCommission);
    assert.equal(manual.agentCreditCommission, '85373');
  });

  it('does not credit Diana agency earnings to another employee', () => {
    const summary = managerSummary([salesRow({ manager: retailManager, revenue: 1000, cost: 400, grossProfit: 600 })], retailManager);
    const manual = { workedDays: '20', lateCount: '0', advance: '1000', comment: '' };
    assert.deepEqual(buildFullPayrollRow(summary, { ...manual, agentCreditCommission: '85373.06' }), buildFullPayrollRow(summary, manual));
  });
  it('calculates services at 50% of revenue', () => {
    const summary = managerSummary(
      [
        salesRow({
          category: 'Услуги оказываемые',
          item: 'Наклейка защитной пленки',
          revenue: 1000,
          cost: 100,
          grossProfit: 900,
        }),
      ],
      retailManager,
    );

    assert.equal(summary.filmBonus, 500);
    assert.equal(summary.totalBonus, 500);
  });

  it('calculates accessories at 5% of revenue', () => {
    const summary = managerSummary(
      [
        salesRow({
          category: 'Защитные стекла и пленки',
          item: 'Защитное стекло iPhone',
          revenue: 2000,
          cost: 800,
          grossProfit: 1200,
        }),
      ],
      retailManager,
    );

    assert.equal(summary.accessoryBonus, 100);
    assert.equal(summary.totalBonus, 100);
  });

  it('calculates retail tech at 10% of gross profit', () => {
    const summary = managerSummary(
      [
        salesRow({
          category: 'Смартфоны (хар-ки)',
          item: 'Apple iPhone 15, IPH15',
          revenue: 100000,
          cost: 80000,
          grossProfit: 20000,
        }),
      ],
      retailManager,
    );

    assert.equal(summary.techBonus, 2000);
    assert.equal(summary.totalBonus, 2000);
  });

  it('calculates credit tech as gross profit x 0.91 x 10%', () => {
    const classification = classifySalesRows([
      salesRow({
        client: creditClient,
        category: 'Смартфоны (хар-ки)',
        item: 'Apple iPhone 15, IPH15',
        revenue: 90000,
        cost: 80000,
        grossProfit: 10000,
      }),
    ]);
    const row = classification.rows[0];
    const summary = classification.managerSummaries.find((item) => item.manager === retailManager);

    assert.equal(row.calculationType, 'CREDIT_GROSS_PROFIT');
    assert.equal(row.base, 9100);
    assert.equal(row.bonus, 910);
    assert.ok(summary);
    assert.equal(summary.creditBonus, 910);
    assert.equal(summary.totalBonus, 910);
  });

  it('merges Magomed spelling aliases without permanently merging the reusable trainee account', () => {
    const classification = classifySalesRows([
      salesRow({
        manager: traineeManager,
        revenue: 1000,
        cost: 400,
        grossProfit: 600,
      }),
      ...traineeAliasVariants.map((manager) =>
        salesRow({
          manager,
          revenue: 2000,
          cost: 800,
          grossProfit: 1200,
        }),
      ),
    ]);

    const traineeSummary = classification.managerSummaries.find((item) => item.manager === traineeManager);
    const magomedSummary = classification.managerSummaries.find((item) => item.manager === 'Костеренко Магомед');

    assert.ok(traineeSummary);
    assert.ok(magomedSummary);
    for (const alias of traineeAliasVariants) {
      if (alias !== 'Костеренко Магомед') {
        assert.equal(classification.managerSummaries.find((item) => item.manager === alias), undefined);
      }
    }
    assert.equal(traineeSummary.revenue, 1000);
    assert.equal(traineeSummary.grossProfit, 600);
    assert.equal(magomedSummary.revenue, 22000);
    assert.equal(magomedSummary.grossProfit, 13200);
  });

  it('applies the June-only trainee mapping equally to automatic 1C rows', () => {
    const traineeRow = salesRow({ manager: traineeManager, revenue: 1000, cost: 400, grossProfit: 600 });

    assert.equal(mapLegacyRetailTraineeRowsForPeriod([traineeRow], '8', '2026')[0]?.manager, FILM_TRAINEE_NAME);
    assert.equal(mapLegacyRetailTraineeRowsForPeriod([traineeRow], '9', '2026')[0]?.manager, FILM_TRAINEE_NAME);
    assert.equal(mapLegacyRetailTraineeRowsForPeriod([traineeRow], '5', '2026')[0]?.manager, 'Костеренко Магомед');
  });

  it('excludes non-payroll people from payroll summaries', () => {
    const classification = classifySalesRows([
      salesRow({
        manager: retailManager,
        revenue: 1000,
        cost: 400,
        grossProfit: 600,
      }),
      ...excludedPayrollManagers.map((manager) =>
        salesRow({
          manager,
          revenue: 100000,
          cost: 1000,
          grossProfit: 99000,
        }),
      ),
    ]);

    assert.ok(classification.managerSummaries.find((item) => item.manager === retailManager));
    for (const manager of excludedPayrollManagers) {
      assert.equal(classification.managerSummaries.find((item) => item.manager === manager), undefined);
      assert.equal(classification.rows.find((item) => item.manager === manager), undefined);
    }
  });

  it('calculates wholesale bonus at 1.75% of included wholesale base', () => {
    const classification = classifySalesRows([
      salesRow({
        manager: wholesaleManager,
        category: 'Кабели',
        item: 'Кабель USB-C',
        revenue: 10000,
        cost: 6000,
        grossProfit: 4000,
      }),
      salesRow({
        manager: wholesaleManager,
        category: 'Смартфоны (хар-ки)',
        item: 'Apple iPhone 15, IPH15',
        revenue: 50000,
        cost: 45000,
        grossProfit: 5000,
      }),
    ]);
    const summary = classification.managerSummaries.find((item) => item.manager === wholesaleManager);

    assert.equal(classification.wholesale.totalRevenue, 60000);
    assert.equal(classification.wholesale.excludedTechRevenue, 50000);
    assert.equal(classification.wholesale.base, 10000);
    assertMoney(classification.wholesale.bonusEach, 175);
    assert.ok(summary);
    assertMoney(summary.wholesaleBonus, 175);
  });

  it('keeps negative return rows in payroll calculations', () => {
    const classification = classifySalesRows([
      salesRow({
        category: 'Защитные стекла и пленки',
        item: 'Возврат защитного стекла',
        registrar: 'Возврат товаров от клиента',
        registrars: ['Возврат товаров от клиента'],
        revenue: -1000,
        cost: -400,
        grossProfit: -600,
      }),
    ]);
    const row = classification.rows[0];
    const summary = classification.managerSummaries.find((item) => item.manager === retailManager);

    assert.equal(row.revenue, -1000);
    assert.equal(row.calculationType, 'RETAIL_ACCESSORY_5');
    assert.equal(row.bonus, -50);
    assert.ok(summary);
    assert.equal(summary.accessoryBonus, -50);
    assert.equal(summary.totalBonus, -50);
  });

  it('applies Asad plotter material rule at 50% of cost', () => {
    const classification = classifySalesRows([
      salesRow({
        manager: asadManager,
        category: 'Защитные стекла и пленки',
        item: 'Защитная пленка матовая для плоттера, SKIN',
        revenue: 1000,
        cost: 300,
        grossProfit: 700,
      }),
    ]);
    const row = classification.rows[0];
    const summary = classification.managerSummaries.find((item) => item.manager === asadManager);

    assert.equal(row.calculationType, 'RETAIL_PLOTTER_MATERIAL_COST_50');
    assert.equal(row.base, 300);
    assert.equal(row.bonus, 150);
    assert.ok(summary);
    assert.equal(summary.plotterBonus, 150);
    assert.equal(summary.accessoryBonus, 0);
    assert.equal(summary.totalBonus, 150);
  });

  it('applies Asad no-day-pay salary rule without changing sales bonus', () => {
    const payrollRow = buildFullPayrollRow(
      {
        manager: asadManager,
        department: 'Розница',
        revenue: 1000,
        grossProfit: 700,
        creditBonus: 0,
        filmBonus: 0,
        plotterBonus: 150,
        techBonus: 0,
        accessoryBonus: 0,
        wholesaleBonus: 0,
        totalBonus: 150,
      },
      {
        workedDays: '20',
        lateCount: '0',
        advance: '0',
        comment: '',
      },
    );

    assert.equal(payrollRow.workedDays, null);
    assert.equal(payrollRow.lateCount, null);
    assert.equal(payrollRow.dayPay, 0);
    assert.equal(payrollRow.salesBonus, 150);
    assert.equal(payrollRow.grossPay, 150);
    assert.equal(payrollRow.netPay, 150);
  });
});


it('rejects an unrecognized import while retaining recognition of an empty sales report', async () => {
  const { parsePayrollReport } = await loadPayrollModule();
  assert.equal(parsePayrollReport([]).headerMap, null);
  assert.equal(parsePayrollReport([{ values: ['unrelated', 'text'], excelRow: 1, indentLevel: 0 }]).headerMap, null);
  const emptySales = parsePayrollReport([{ values: ['Менеджер', 'Выручка', 'Себестоимость товаров', 'Валовая прибыль'], excelRow: 1, indentLevel: 0 }]);
  assert.ok(emptySales.headerMap);
  assert.equal(emptySales.rows.length, 0);
});

it('Marianna salary is 50,000 from September without changing older months', () => {
  for (const [period, amount] of [['2026-08', 30000], ['2026-09', 50000], ['2026-10', 50000], ['2027-01', 50000]] as const) {
    const row = buildFixedPayrollRows({}, period).find(r => r.manager === 'Атабиева Марианна');
    assert.equal(row?.fixedSalary, amount);
    assert.equal(row?.grossPay, amount);
  }
});
