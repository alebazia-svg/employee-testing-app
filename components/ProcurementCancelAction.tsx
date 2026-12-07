'use client';
import {useState} from 'react';
import type {ProcurementApprovalStatus} from '@/lib/procurement-approval-status';
export function ProcurementCancelAction({id,version,disabled=false,onAccepted}:{id:string;version?:string;disabled?:boolean;onAccepted:(status:ProcurementApprovalStatus)=>void}) {
  const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(){
    if(busy||disabled||!version)return;
    setBusy(true);setError('');
    try{
      const res=await fetch('/api/procurement/payment-commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,action:'CANCEL',version})});
      const result=await res.json();
      if(!res.ok||!result.status)throw Error(result.error||'Не удалось принять отмену заявки.');
      setConfirm(false);
      onAccepted(result.status);
    }catch(e){setError(e instanceof Error?e.message:'Не удалось проверить оплату.');}
    finally{setBusy(false);}
  }
  return <div className="space-y-2">{confirm?<><p className="text-sm">Убрать заявку из текущих оплат? Запись останется в истории.</p><div className="flex gap-2"><button type="button" className="pam-button" disabled={busy} onClick={()=>{setConfirm(false);setError('');}}>Назад</button><button type="button" className="pam-button" disabled={disabled||busy} onClick={save}>{busy?'Отправляем…':'Подтвердить отмену'}</button></div></>:<button type="button" className="pam-cancel" disabled={disabled||!version} onClick={()=>setConfirm(true)}>Отменить заявку</button>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}</div>;
}
