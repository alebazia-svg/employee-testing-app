import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseFinboxReport } from '../lib/payroll-finbox';
import { PayrollFinboxImport } from '../app/(dashboard)/admin/payroll/PayrollFinboxImport';

const sample = `| **Начальный остаток на 2026-08-01 (включая резерв)** | **&#x20;20 602.54&#x20;** | |
|---:|---:|---|
|01.08.2026|Начисление агентского вознаграждения (подробнее)|11 114.56|
|05.08.2026|Начисление агентского вознаграждения (подробнее)|9 408.72|
|07.08.2026|Начисление агентского вознаграждения (подробнее)|8 960.00|
|08.08.2026|Начисление агентского вознаграждения (подробнее)|5 468.72|
|11.08.2026|Начисление агентского вознаграждения за Июль 2026 (подробнее)|0|
|13.08.2026|Начисление агентского вознаграждения (подробнее)|8 163.68|
|13.08.2026|Перечисление на карту (Детали)|-55 554.00|
|14.08.2026|Начисление агентского вознаграждения (подробнее)|2 808.43|
|17.08.2026|Начисление агентского вознаграждения (подробнее)|4 885.60|
|18.08.2026|Начисление агентского вознаграждения (подробнее)|5 232.32|
|19.08.2026|Начисление агентского вознаграждения (подробнее)|9 614.74|
|20.08.2026|Начисление агентского вознаграждения (подробнее)|3 183.52|
|21.08.2026|Начисление агентского вознаграждения (подробнее)|3 432.53|
|23.08.2026|Перечисление на карту (Детали)|-37 321.00|
|24.08.2026|Начисление агентского вознаграждения (подробнее)|2 780.00|
|26.08.2026|Начисление агентского вознаграждения (подробнее)|5 040.00|
|27.08.2026|Начисление агентского вознаграждения (подробнее)|5 280.24|
||**Конечный остаток на 2026-08-31 (включая резерв):**|**13 100.60**|`;

const november = `| **Дата** | **Операция** | **Сумма** |
| :---: | --- | --- |
| | **Начальный остаток на 2026-11-01 (включая резерв)** | **&#x20;0.31&#x20;** |
|01.11.2026|Начисление агентского вознаграждения (подробнее)|12 440.00|
|02.11.2026|Начисление агентского вознаграждения (подробнее)|1 512.96|
|03.11.2026|Начисление агентского вознаграждения (подробнее)|7 425.76|
|04.11.2026|Начисление агентского вознаграждения (подробнее)|5 736.64|
|07.11.2026|Начисление агентского вознаграждения (подробнее)|6 004.56|
|08.11.2026|Начисление агентского вознаграждения (подробнее)|4 623.98|
|09.11.2026|Начисление агентского вознаграждения (подробнее)|4 200.00|
|10.11.2026|Начисление агентского вознаграждения (подробнее)|6 780.00|
|10.11.2026|Перечисление на карту (Детали)|-41 944.00|
|11.11.2026|Начисление агентского вознаграждения за Октябрь 2026 (подробнее)|11 580.00|
|20.11.2026|Начисление агентского вознаграждения (подробнее)|19 845.09|
|22.11.2026|Начисление агентского вознаграждения (подробнее)|13 226.16|
|24.11.2026|Начисление агентского вознаграждения (подробнее)|12 849.28|
|26.11.2026|Начисление агентского вознаграждения (подробнее)|1 248.19|
||**Конечный остаток на 2026-11-30 (включая резерв):**|**65 528.93**|`;

describe('Finbox paste-only payroll preview', () => {
  it('reconciles the August example in kopecks without treating transfers as advances', () => {
    const result = parseFinboxReport(sample, '2026-08');
    assert.deepEqual(result.errors, []);
    assert.equal(result.amount, '85373.06');
    assert.equal(result.accrualCount, 14);
    assert.equal(result.transfers, -92875);
    assert.equal(result.opening, 20602.54);
    assert.equal(result.closing, 13100.60);
    assert.equal(result.difference, 0);
    assert.equal(result.notes.length, 1);
  });
  it('reconciles Diana’s full November statement and includes only November earnings', () => {
    const result = parseFinboxReport(november, '2026-11');
    assert.deepEqual(result.errors, []);
    assert.equal(result.amount, '95892.62');
    assert.equal(result.accrualCount, 12);
    assert.deepEqual(result.otherPeriods, [{ periodKey: '2026-10', amount: 11580 }]);
    assert.equal(result.transfers, -41944);
    assert.equal(result.closing, 65528.93);
    assert.equal(result.difference, 0);
  });
  it('keeps credits and corrections for other periods in the statement reconciliation', () => {
    const result = parseFinboxReport(`Начальный остаток на 2026-01-01	80
02.01.2026	Начисление агентского вознаграждения за январь 2026	100
02.01.2026	Начисление агентского вознаграждения за декабрь 2025	60
03.01.2026	Начисление агентского вознаграждения за декабрь 2025	-10
03.01.2026	Начисление агентского вознаграждения за ноябрь 2025	25
Конечный остаток на 2026-01-31	255`, '2026-01');
    assert.deepEqual(result.errors, []);
    assert.equal(result.amount, '100.00');
    assert.equal(result.accrualCount, 1);
    assert.equal(result.difference, 0);
    assert.deepEqual(result.otherPeriods, [
      { periodKey: '2025-11', amount: 25 }, { periodKey: '2025-12', amount: 50 },
    ]);
  });
  it('blocks an unrecognizable attribution even when the full statement reconciles', () => {
    for (const attribution of ['Окт 2026', 'Октябрь', '10.2026', '']) {
      const result = parseFinboxReport(november.replace('Октябрь 2026 (подробнее)', attribution), '2026-11');
      assert.equal(result.difference, 0);
      assert.match(result.errors.join(' '), /Строка 13: не распознан месяц начисления/);
    }
  });
  it('requires other month lines to reconcile the pasted full statement', () => {
    const result = parseFinboxReport(november.split('\n').filter(line => !line.includes('Октябрь')).join('\n'), '2026-11');
    assert.equal(result.difference, -11580);
    assert.match(result.errors.join(' '), /Остатки не сходятся/);
  });
  it('accepts browser TSV, decimal commas and narrow spaces', () => {
    const tsv = sample.split('\n').filter(line => !line.includes('---')).map(line => line.replace(/^\||\|$/g, '').replaceAll('|', '\t')).join('\r\n').replaceAll('.', ',').replace(/(\d{2}),(\d{2}),(\d{4})/g, '$1.$2.$3').replaceAll(' ', ' ');
    assert.equal(parseFinboxReport(tsv, '2026-08').amount, '85373.06');
    assert.deepEqual(parseFinboxReport(tsv, '2026-08').errors, []);
  });
  for (const [name, input, period] of [
    ['wrong period', sample, '2026-09'],
    ['missing opening', sample.split('\n').slice(1).join('\n'), '2026-08'],
    ['missing closing', sample.split('\n').slice(0, -1).join('\n'), '2026-08'],
    ['missing movement', sample.replace(/\|05\.08\.2026[^\n]+\n/, ''), '2026-08'],
    ['unknown movement', sample.replace('Перечисление на карту', 'Неизвестная операция'), '2026-08'],
    ['positive transfer', sample.replace('-55 554.00', '55 554.00'), '2026-08'],
    ['bad money', sample.replace('9 408.72', '9 408.721'), '2026-08'],
    ['invalid date', sample.replace('27.08.2026', '32.08.2026'), '2026-08'],
    ['after closing', sample.replace('2026-08-31', '2026-08-25'), '2026-08'],
    ['double paste', sample + '\n' + sample, '2026-08'],
    ['duplicate operation', sample + '\n|01.08.2026|Начисление агентского вознаграждения (подробнее)|11 114.56|', '2026-08'],
    ['empty', '', '2026-08'],
    ['oversize', 'x'.repeat(100001), '2026-08'],
    ['invalid period', sample, '2026-13'],
  ]) {
    it(`blocks ${name}`, () => assert.ok(parseFinboxReport(input, period).errors.length > 0));
  }
  it('does not change the input or accumulate repeated previews', () => {
    assert.deepEqual(parseFinboxReport(sample, '2026-08'), parseFinboxReport(sample, '2026-08'));
  });
  it('renders a compact disabled entry without applying or exposing an import form', () => {
    let calls = 0;
    const html = renderToStaticMarkup(createElement(PayrollFinboxImport, { periodKey: '2026-08', currentAmount: '85373', disabled: true, onApply: () => { calls++; } }));
    assert.match(html, /Вставить отчёт Finbox/);
    assert.match(html.replace(/<[^>]*>/g, ''), /Начисления за август 2026 г\. Перечисления/);
    assert.match(html, /disabled/);
    assert.doesNotMatch(html, /<textarea/);
    assert.equal(calls, 0);
  });
});
