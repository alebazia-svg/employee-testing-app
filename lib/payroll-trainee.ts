// Owner decision 2026-10-16: this assignment starts in September and continues
// until explicitly changed. Preserve the historical payroll identity for saved
// runs and advances; June's assignment to Magomed remains separate.
export const FILM_TRAINEE_PERIOD = '2026-09';
export const FILM_TRAINEE_NAME = 'СтажерРозница · поклейка (09.2026)';
export function isFilmTrainee(manager: string) {
  return manager === FILM_TRAINEE_NAME;
}
export function getPayrollServicePercent(manager: string) {
  return isFilmTrainee(manager) ? 70 : 50;
}
export function isFilmTraineeService(category: string) {
  const normalize = (value: string) => value.toLowerCase().replaceAll('ё', 'е').trim();
  return normalize(category).includes('услуги оказываемые');
}

// Owner-approved identity cutover: both sellers in November; personal seller
// only from December. Keep the payroll key stable for saved history and inputs.
export const FILM_PERSONAL_NAME = 'Назранов Тимур';
export const FILM_PERSONAL_RECIPIENT_REF = 'c5f81026-e36a-11f1-95c1-002590803daf';
// Confirmed from complete production salary cash/balance readers, 2026-11-18.
const FILM_LEGACY_RECIPIENT_REF = 'f393105e-c21e-11f0-a343-002590803daf';
export const FILM_PERSONAL_FROM = '2026-11';
export const FILM_LEGACY_SALES_THROUGH = '2026-11';
export const FILM_NOVEMBER_CREDIT_PERIOD = '2026-12';
const normalizeFilmName = (value: string) => value.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
export function isFilmPersonalName(value: string) {
  return normalizeFilmName(value) === normalizeFilmName(FILM_PERSONAL_NAME);
}

export function isConfirmedFilmLegacyRecipient(row: { employeeName: string; employeeRef: string }) {
  return normalizeFilmName(row.employeeName) === 'стажеррозница' && row.employeeRef.toLowerCase() === FILM_LEGACY_RECIPIENT_REF;
}

export function roundFilmNovemberAdvanceMinor(name: string, period: string, amountMinor: number) {
  // The confirmed November excess transfers in whole hundreds of rubles.
  return name === FILM_TRAINEE_NAME && period === '2026-11' ? Math.floor(amountMinor / 10_000) * 10_000 : amountMinor;
}

export function isTimurOctoberPersonalReceipt(document: {
  identityConfirmed: boolean; employeeRef: string; employeeName: string; key: string; documentNumber: string;
  documentDate: string; amount: number; comment: string; advancePeriod: string | null;
}) {
  return document.identityConfirmed && document.employeeRef.toLowerCase() === FILM_PERSONAL_RECIPIENT_REF
    && isFilmPersonalName(document.employeeName) && document.key === '2fa80e5b-d5fd-11f1-95c1-002590803daf:3'
    && document.documentNumber === '00OF-002009' && document.documentDate === '2026-11-01'
    && document.amount === 64800 && !document.comment.trim() && !document.advancePeriod;
}

export function isTimurOctoberRecipient(ref: string) {
  return ref === FILM_LEGACY_RECIPIENT_REF || ref === FILM_PERSONAL_RECIPIENT_REF;
}

// Payments are not sales: old-recipient debt and later payments must remain
// visible after the sales cutoff. Only the two approved exact labels may merge;
// duplicate refs for either label remain ambiguous, as do any other recipients.
export function isApprovedFilmRecipientPair(rows: { employeeName: string; employeeRef: string }[], period: string) {
  if (period < FILM_PERSONAL_FROM || !rows.length) return false;
  const labels = new Map<string, Set<string>>();
  for (const row of rows) {
    const label = normalizeFilmName(row.employeeName);
    if (!['стажеррозница', normalizeFilmName(FILM_PERSONAL_NAME)].includes(label)) return false;
    const ref = row.employeeRef.toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ref)
        || ref === '00000000-0000-0000-0000-000000000000') return false;
    if (label === 'стажеррозница' && ref !== FILM_LEGACY_RECIPIENT_REF) return false;
    const refs = labels.get(label) ?? new Set<string>();
    refs.add(ref); labels.set(label, refs);
  }
  return labels.size === 2 && [...labels.values()].every(refs => refs.size === 1);
}


// Owner-approved allocation of one confirmed cash expense across two payroll months.
export function timurNovemberAdvanceSplit(document: {
  identityConfirmed: boolean; employeeRef: string; key: string; documentNumber: string;
  documentDate: string; amount: number; advancePeriod: string | null;
}) {
  if (!document.identityConfirmed || document.employeeRef.toLowerCase() !== FILM_PERSONAL_RECIPIENT_REF
    || document.key !== 'ac3af8cd-ddcf-11f1-95c1-002590803daf:1' || document.documentNumber !== '00OF-002088'
    || document.documentDate !== '2026-11-11' || document.amount !== 58000 || document.advancePeriod !== '2026-11') return null;
  return { november: 49000, december: 9000 };
}

export function isTimurEarlyNovemberAdvance(document: {
  identityConfirmed: boolean; employeeRef: string; key: string; documentNumber: string;
  documentDate: string; amount: number; advancePeriod: string | null;
}) {
  return document.identityConfirmed && [FILM_LEGACY_RECIPIENT_REF, FILM_PERSONAL_RECIPIENT_REF].includes(document.employeeRef.toLowerCase())
    && document.key === '257197e1-e204-11f1-95c1-002590803daf:1' && document.documentNumber === '00OF-002126'
    && document.documentDate === '2026-10-25' && document.amount === 7000 && document.advancePeriod === '2026-11';
}
