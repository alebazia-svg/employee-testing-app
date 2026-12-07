'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { isPaymentCommandPending as pending, type ProcurementApprovalStatus } from '@/lib/procurement-approval-status';

export function useProcurementApprovalStatuses(enabled: boolean, endpoint = '/api/procurement/payment-commands') {
  const router = useRouter();
  const [completed,setCompleted] = useState<ProcurementApprovalStatus | null>(null);
  const [statuses, setStatuses] = useState<Record<string, ProcurementApprovalStatus>>({});
  const current = useRef(statuses);
  const localChanges = useRef(0);
  const watching = Object.values(statuses).some(pending);

  const remember = (status: ProcurementApprovalStatus) => {
    localChanges.current++;
    current.current = {...current.current,[status.planId]:status};
    setStatuses(current.current);
    if (status.state==='done') {setCompleted(status);router.refresh();}
    else setCompleted(null);
  };

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const generation = localChanges.current;
      try {
        if (document.visibilityState==='visible') {
          const response = await fetch(endpoint,{cache:'no-store',signal:controller.signal});
          if (response.ok && generation===localChanges.current) {
            const data = await response.json() as {statuses:ProcurementApprovalStatus[]};
            if (controller.signal.aborted || generation!==localChanges.current) return;
            const finished = data.statuses.find(row=>row.state==='done' && current.current[row.planId]?.id===row.id && pending(current.current[row.planId]));
            current.current = Object.fromEntries(data.statuses.map(row=>[row.planId,row]));
            setStatuses(current.current);
            if (finished) {setCompleted(finished);router.refresh();}
          }
        }
      } catch {
        // Keep the accepted feedback until the portal can be reached again.
      } finally {
        if (!controller.signal.aborted) timer=setTimeout(poll,watching?2500:15000);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  },[enabled,endpoint,router,watching]);

  return {statuses,remember,completed};
}
