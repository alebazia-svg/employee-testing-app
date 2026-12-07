export type PaymentDraft = { version:1; key:string; refs:string[]; date:string; draft:{plannedAmount:string;paymentMethod:string;foreignAmount:string;exchangeRate:string;fundingSource:string;condition:string} };
export function readPaymentDraft(value:string|null):PaymentDraft|null {
  try {
    const row=JSON.parse(value||'null');
    return row?.version===1 && /^[a-zA-Z0-9_-]{16,80}$/.test(row.key) && Array.isArray(row.refs) && row.refs.length<=20
      && row.refs.every((ref:unknown)=>typeof ref==='string'&&ref.length<=300) && typeof row.date==='string'
      && ['plannedAmount','paymentMethod','foreignAmount','exchangeRate','fundingSource','condition'].every(key=>typeof row.draft?.[key]==='string'&&row.draft[key].length<=5000)?row:null;
  } catch{return null;}
}
export function discardPaymentDraft(scope?:string) {
  try {if(scope)window.localStorage.removeItem(`payment-draft:v1:${scope}`);}catch{}
}
