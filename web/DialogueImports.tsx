import {useState,type FormEvent} from 'react';
import {CompanyPicker} from './TaskComposeTools.js';
import {moscowTimestamp} from './SystemHealth.js';
import {api} from './api.js';
import type {DialogueImportReview} from '../shared/client-dialogues.js';

const route='/okb/dialogue-imports';

export function DialogueImports({openCompany}:{openCompany:(id:string)=>void}){
 const [items,setItems]=useState<DialogueImportReview[]|null>(null);
 const [selected,setSelected]=useState<string|null>(null);
 const [company,setCompany]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=async()=>setItems(await api<DialogueImportReview[]>(route,'GET',undefined,{timeout:10000}));

 async function run(work:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');setNotice('');
  try{await work();}catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }

 function resolve(id:string,event?:FormEvent<HTMLFormElement>){
  event?.preventDefault();
  void run(async()=>{
   const next=await api<{status:string}>(route+'/'+id+'/resolve','POST',{companyId:event?company??undefined:undefined},{timeout:10000});
   const labels:Record<string,string>={review:'По номеру всё ещё нельзя выбрать одного клиента.',awaiting_audio:'Клиент выбран. Ожидается запись от источника.',
    queued:'Передано на обработку.',processing:'Диалог обрабатывается.',done:'Диалог обработан.'};
   setNotice(labels[next.status]??'Состояние диалога обновлено.');
   if(next.status!=='review'){setSelected(null);setCompany(null);}
   await load();
  });
 }

 return <details className="automation-log" onToggle={event=>{if(event.currentTarget.open&&!items&&!busy)void run(load);}}>
  <summary>Диалоги на сверку</summary>
  <div className="dialogue-toolbar"><button type="button" className="button secondary" onClick={()=>void run(load)} disabled={busy}>Обновить</button>
   {busy&&<span className="muted" role="status">Проверяем диалоги…</span>}</div>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {items?.length===0&&<p className="muted">Диалогов на сверку нет.</p>}
  {items?.map(item=><article className="dialogue-detail" key={item.id}>
   <strong>{item.title}</strong>
   <p>{item.phone} · {moscowTimestamp(item.occurred_at)}</p>
   <p className="muted">{item.review_reason==='ambiguous'?'Этот номер указан у нескольких клиентов.':
    item.review_reason==='no_match'?'В ОКБ нет клиента с этим номером.':item.error}</p>
   {item.review_reason&&<div className="dialogue-toolbar">
    <button className="button secondary" type="button" disabled={busy} onClick={()=>{setSelected(selected===item.id?null:item.id);setCompany(null);}}>
     {selected===item.id?'Свернуть':'Выбрать клиента'}</button>
    <button className="button secondary" type="button" disabled={busy} onClick={()=>resolve(item.id)}>Проверить номер ещё раз</button>
   </div>}
   {!item.review_reason&&(item.waiting_audio&&item.company_id?<button className="button secondary" type="button" disabled={busy}
    onClick={()=>openCompany(item.company_id!)}>Открыть клиента для загрузки записи</button>:
    <button className="button secondary" type="button" disabled={busy} onClick={()=>resolve(item.id)}>Повторить разбор</button>)}
   {item.review_reason&&selected===item.id&&<form className="work-design-form" onSubmit={event=>resolve(item.id,event)}>
    <CompanyPicker value={company} onChange={setCompany} disabled={busy}/>
    <button className="button primary" disabled={!company||busy}>Привязать к клиенту</button>
   </form>}
  </article>)}
 </details>;
}
