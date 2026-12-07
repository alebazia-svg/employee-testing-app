import { after } from 'next/server';
import { requireAdminApi } from '@/lib/admin-api-auth';
import { enqueueProcurementApproval, ProcurementCommandConflict, readApprovalStatuses, runProcurementApprovals } from '@/lib/procurement-approval-commands';

export const maxDuration = 180;

export async function GET() {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  return Response.json({ statuses:await readApprovalStatuses() },{headers:{'Cache-Control':'private, no-store'}});
}

export async function POST(req: Request) {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  const data = await req.json().catch(() => null);
  if (typeof data?.id !== 'string' || !data.id || data.id.length>120 || typeof data.version !== 'string'
    || data.version.length!==24 || !Number.isFinite(Date.parse(data.version))) {
    return Response.json({error:'Обновите заявку перед согласованием.'},{status:400});
  }
  let status;
  try { status = await enqueueProcurementApproval(data.id,access.user.id,data.version); }
  catch (error) {
    if (error instanceof ProcurementCommandConflict) return Response.json({error:error.message},{status:409});
    throw error;
  }
  if (!status) return Response.json({error:'Заявка изменилась. Обновите её перед согласованием.'},{status:409});
  after(async () => {
    try { await runProcurementApprovals(); }
    catch { console.error('PROCUREMENT_APPROVAL_WORKER_FAILED'); }
  });
  return Response.json({status},{status:202});
}
