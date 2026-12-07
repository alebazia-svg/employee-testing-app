import { requireAdminApi } from '@/lib/admin-api-auth';
import { cancelPayment } from '@/lib/procurement-cancel-server';
import { decideProcurementPayment } from '@/lib/procurement-payment-decision';
import { withProcurementSourceSlot } from '@/lib/procurement-source-slot';

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  const { id } = await props.params;
  const payload = await req.json();
  const action = String(payload.action || '').toUpperCase();
  if (action === 'CANCEL') {
    try { return Response.json(await cancelPayment(id, access.user, payload.version)); }
    catch (error) {
      return Response.json({ error: error instanceof Error && /^[А-ЯЁ]/.test(error.message)
        ? error.message : 'Не удалось проверить отмену. Обновите заявку.' }, { status: 409 });
    }
  }
  if (action !== 'APPROVE') return decideProcurementPayment(id, access.user.id, payload);
  // Compatibility for an open tab running the earlier client.
  return await withProcurementSourceSlot(() => decideProcurementPayment(id, access.user.id, payload))
    ?? Response.json({ error: 'Уже идёт сверка. Обновите календарь и повторите.' }, { status: 503 });
}
