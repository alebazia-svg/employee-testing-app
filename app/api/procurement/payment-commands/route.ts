import { after } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { enqueueProcurementPaymentChange, ProcurementCommandConflict, readApprovalStatuses, runProcurementApprovals } from '@/lib/procurement-approval-commands';

export const maxDuration = 180;

async function actorAccess() {
  const actor = await getCurrentUser();
  if (!actor) return { error: Response.json({error:'Необходим вход.'},{status:401}) };
  if (!actor.isActive || !(actor.role==='ADMIN'||actor.role==='EMPLOYEE'&&actor.portalArea==='PROCUREMENT')) {
    return { error: Response.json({error:'Нет доступа.'},{status:403}) };
  }
  return {actor};
}

export async function GET() {
  const access = await actorAccess();
  if (access.error) return access.error;
  const statuses=await readApprovalStatuses(access.actor.role==='ADMIN'?undefined:access.actor.id);
  return Response.json({statuses},{headers:{'Cache-Control':'private, no-store'}});
}

export async function POST(req: Request) {
  const access = await actorAccess();
  if (access.error) return access.error;
  const data = await req.json().catch(()=>null);
  if (typeof data?.id !== 'string'||!data.id||data.id.length>120||typeof data.version!=='string'||
    data.version.length!==24||!Number.isFinite(Date.parse(data.version))) {
    return Response.json({error:'Обновите заявку перед изменением.'},{status:400});
  }
  try {
    const status=await enqueueProcurementPaymentChange(data.id,access.actor,data.version,data);
    if (!status) return Response.json({error:'Заявка недоступна для изменения. Обновите календарь.'},{status:409});
    after(async()=>{
      try { await runProcurementApprovals(); }
      catch { console.error('PROCUREMENT_PAYMENT_COMMAND_FAILED'); }
    });
    return Response.json({status},{status:202,headers:{'X-Portal-Activity-Ref':status.planId}});
  } catch (error) {
    if (error instanceof ProcurementCommandConflict) return Response.json({error:error.message},{status:409});
    throw error;
  }
}
