import { readOneCRuntimeEnv } from './one-c-env';
import { readRetailCheckReport, type RetailCheckKey, type RetailCheckReport } from './payroll-retail-promo-receipts';

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

/** The already deployed diagnostics are read-only and scoped to one exact receipt. */
export async function getRetailCheckReport(expected: RetailCheckKey, request: typeof fetch = fetch): Promise<RetailCheckReport | null> {
  if (!uuid.test(expected.documentRef) || !uuid.test(expected.shiftRef) || !dayPattern.test(expected.day)) return null;
  const config = readOneCRuntimeEnv();
  if (!config.baseUrl || !config.user || !config.password) return null;
  const query = new URLSearchParams({
    date_from: expected.day, date_to: expected.day, document_type: expected.documentType,
    document_ref: expected.documentRef, limit: '5',
  });
  try {
    const response = await request(`${config.baseUrl}/retail-report-formation-diagnostics?${query}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString('base64')}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    return response.ok ? readRetailCheckReport(await response.json(), expected) : null;
  } catch {
    return null;
  }
}
