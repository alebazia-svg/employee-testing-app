import { paymentDisplayStatus } from '@/lib/procurement-pending-verification';
import { getCurrentUser } from '@/lib/auth';
import { resolveProcurementCreator } from '@/lib/procurement-plan-creator';
import { receivePendingPayment } from '@/lib/procurement-payment-intake';

export async function POST(req: Request) {
  const actor = await getCurrentUser();
  if (!actor) return Response.json({ error: 'Необходим вход' }, { status: 401 });
  const payload = await req.json().catch(() => null);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return Response.json({error:'Проверьте данные заявки.'},{status:400});
  const creator = await resolveProcurementCreator(actor, payload.managerUserId);
  if (!creator.ok) return Response.json({error:creator.error},{status:creator.status});
  try {
    const result = await receivePendingPayment(actor, creator.manager, payload, req.headers.get('Idempotency-Key') || '');
    return Response.json({plans:result.plans.map((plan:{status:string})=>({...plan,status:paymentDisplayStatus(plan.status)})),verificationPending:true}, {status:result.replayed?200:201,
      headers:{'X-Portal-Activity-Ref':result.plans[0].id,'Cache-Control':'private, no-store'}});
  } catch (error) {
    const message = error instanceof Error && /^[А-ЯЁ]/.test(error.message) ? error.message : 'Не удалось подтвердить приём заявки. Проверьте календарь перед повторной отправкой.';
    return Response.json({error:message},{status:409});
  }
}
