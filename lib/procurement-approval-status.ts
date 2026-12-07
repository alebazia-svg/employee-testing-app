export type ProcurementApprovalStatus = {
  id: string;
  planId: string;
  version: string;
  operation: 'APPROVE' | 'RESCHEDULE' | 'CANCEL';
  supplierPartner: string;
  state: 'queued' | 'waiting' | 'done' | 'rejected';
  message?: string;
};

export function isPaymentCommandPending(status?: ProcurementApprovalStatus) {
  return status?.state==='queued' || status?.state==='waiting';
}

export function procurementCommandLabel(status: ProcurementApprovalStatus) {
  const title = status.operation==='CANCEL' ? 'Отмена' : status.operation==='RESCHEDULE' ? 'Перенос даты' : 'Согласование';
  if (status.state==='done') return status.operation==='CANCEL'?'Заявка отменена':status.operation==='RESCHEDULE'?'Дата изменена':'Согласовано';
  if (status.state==='rejected') return status.operation==='CANCEL'?'Отмена не выполнена':status.operation==='RESCHEDULE'?'Перенос даты не выполнен':'Согласование не выполнено';
  return title+(status.state==='waiting'?' ждёт данных 1С':' на проверке');
}
