import 'server-only';
import { readBuyerDisplay, writeBuyerDisplay } from './procurement-buyer-display-cache';
import { fetchRequestOrderCatalogue } from './procurement-request-catalogue';
import { fetchManagerSupplierNames } from './procurement-supplier-roster';
import { fetchSupplierSettlements, summarizeSupplierSettlements, type SupplierBalance } from './procurement-supplier-settlements';
import { ordersForManager, type SupplierOrderFinanceRow } from './procurement-payment-source';

export type RequestManager = { id: number; name: string; oneCManagerName: string | null };
export type RequestContext = { initialOrders: SupplierOrderFinanceRow[]; supplierBalances: Record<string, SupplierBalance>; supplierDebtTotal: number | null; checkedAt: string };
export const requestContextScope = (manager: RequestManager) => `${manager.id}:${manager.oneCManagerName?.trim() || manager.name}`;

/** Private server catalogue: old identity may receive a request, never authorize it. */
export async function savedRequestContext(manager: RequestManager): Promise<RequestContext | null> {
  const saved = await readBuyerDisplay<RequestContext>(requestContextScope(manager), 'planning');
  const data = saved?.data;
  if (!data || !Array.isArray(data.initialOrders) || !data.supplierBalances || !Number.isFinite(Date.parse(data.checkedAt))) return null;
  const own = ordersForManager(data.initialOrders, manager.oneCManagerName?.trim() || manager.name);
  if (own.length !== data.initialOrders.length) return null;
  return data;
}
export async function freshRequestContext(manager: RequestManager): Promise<RequestContext> {
  const [context] = await refreshRequestContexts([manager]);
  return context;
}

/** The scheduled read shares catalogue and settlements across buyers. */
export async function refreshRequestContexts(managers: RequestManager[]): Promise<RequestContext[]> {
  if (!managers.length) return [];
  const started = Date.now();
  const [source, settlements] = await Promise.all([fetchRequestOrderCatalogue(), fetchSupplierSettlements()]);
  if (!source.complete || !settlements.complete) throw Error('REQUEST_CONTEXT_INCOMPLETE');
  const contexts: RequestContext[] = [];
  for (const manager of managers) {
    const name = manager.oneCManagerName?.trim() || manager.name;
    const names = await fetchManagerSupplierNames(name);
    const summary = summarizeSupplierSettlements(settlements.rows, names);
    if (summary.unsupportedCurrencyRows) throw Error('REQUEST_CONTEXT_INCOMPLETE');
    const data = { initialOrders: ordersForManager(source.rows, name), supplierBalances: summary.bySupplier,
      supplierDebtTotal: summary.debtTotal, checkedAt: [source.checkedAt, settlements.checkedAt].sort()[0] };
    await writeBuyerDisplay(requestContextScope(manager), 'planning', data, started);
    contexts.push(data);
  }
  return contexts;
}
