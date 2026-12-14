import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ApiError,api} from './api.js';
import {TaskId} from './TaskId.js';
import {moscowTimestamp} from './SystemHealth.js';
import {taskNumber} from '../shared/task-number.js';
import type {ClientDeal,ClientDealRef,ClientWork} from '../shared/client-deals.js';

const status={active:'В работе',review:'Ждёт приёмки',completed:'Завершена',canceled:'Отменена'};
const pageSize=50;
type Props={id:string;initialDealId?:string|null;person:(id:string|null)=>string;openTask:(id:string)=>void;createTask:(deal?:ClientDealRef)=>void};
export function CompanyDeals({id,initialDealId,person,openTask,createTask}:Props){
 const [work,setWork]=useState<ClientWork|null>(null),[view,setView]=useState(initialDealId??'');
 const [form,setForm]=useState<'new'|ClientDeal|null>(null),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const [error,setError]=useState(''),[loadError,setLoadError]=useState(''),[loading,setLoading]=useState(true);
 const [query,setQuery]=useState(''),[page,setPage]=useState(0),[picking,setPicking]=useState(false);
 const [marked,setMarked]=useState<string[]>([]);
 const section=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(initialDealId)section.current?.scrollIntoView({block:'start'});
 },[initialDealId]);
 const pendingCreate=useRef<{body:string;key:string}|null>(null);
 const path='/okb/companies/'+id;
 const deals=work?.deals??[];
 const current=deals.find(item=>item.id===view);
 const canChangeTasks=!!current&&!current.archivedAt&&!!work?.canManageDeals;
 useEffect(()=>{
  let active=true;
  const params=new URLSearchParams({page:String(page)});
  const filter=picking?'free':view;
  if(filter)params.set('deal',filter);
  if(query.trim())params.set('q',query.trim());
  setLoading(true);setLoadError('');
  const timer=setTimeout(()=>void api<ClientWork>(path+'/work?'+params).then(result=>{
   if(!active)return;
   setWork(result);
   const last=Math.max(0,Math.ceil(result.total/pageSize)-1);
   if(page>last){setPage(last);return;}
   setLoading(false);
  }).catch((e:Error)=>{if(active){setLoadError(e.message);setLoading(false);}}),query?180:0);
  return()=>{active=false;clearTimeout(timer);};
 },[path,view,query,page,picking,reload]);
 function select(next:string){
  setView(next);setQuery('');setPage(0);setPicking(false);setMarked([]);setError('');
 }
 function pick(value:boolean){
  setPicking(value);setMarked([]);setPage(0);setQuery('');setError('');
 }
 async function write(action:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');
  try{await action();setReload(value=>value+1);}
  catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!form)return;
  const values=new FormData(event.currentTarget);
  const body={name:String(values.get('name')).trim(),note:String(values.get('note')).trim()};
  if(!body.name){setError('Укажите название сделки.');return;}
  await write(async()=>{
   if(form==='new'){
    const fingerprint=JSON.stringify(body);
    if(pendingCreate.current?.body!==fingerprint)pendingCreate.current={body:fingerprint,key:crypto.randomUUID()};
    try{
     const deal=await api<ClientDealRef>(path+'/deals','POST',body,{key:pendingCreate.current.key});
     pendingCreate.current=null;select(deal.id);
    }catch(e){
     if(e instanceof ApiError&&!e.unconfirmed)pendingCreate.current=null;
     throw e;
    }
   }else await api(path+'/deals/'+form.id,'PUT',{...body,revision:form.revision,archived:!!form.archivedAt});
   setForm(null);
  });
 }
 async function archive(deal:ClientDeal){
  await write(async()=>{
   await api(path+'/deals/'+deal.id,'PUT',{name:deal.name,note:deal.note,revision:deal.revision,archived:!deal.archivedAt});
   pick(false);
  });
 }
 async function changeTasks(action:'add'|'remove',ids:string[]){
  if(!current||!ids.length)return;
  await write(async()=>{
   await api(path+'/deals/'+current.id+'/tasks','PUT',{action,ids});
   if(action==='add')pick(false);
  });
 }
 function dealButton(deal:ClientDeal){
  return <button type="button" key={deal.id} aria-pressed={view===deal.id} disabled={busy} onClick={()=>{select(deal.id);setForm(null);}}>
   <span>{deal.name}</span><small>{deal.active+deal.review+deal.completed+deal.canceled}</small>
  </button>;
 }
 const archives=deals.filter(deal=>deal.archivedAt);
 return <section ref={section} id="client-deals" className="client-deals" aria-label="Сделки и задачи клиента">
  <div className="automation-heading"><h3>Сделки</h3>{work?.canManageDeals&&
   <button className="button secondary" type="button" disabled={busy} onClick={()=>{setError('');setForm('new');}}>Новая сделка</button>}</div>
  {!!error&&<p className="alert error" role="alert">{error}</p>}
  {form&&<form key={form==='new'?'new':form.id} className="work-design-form client-deal-form" onSubmit={save}>
   <label>Название сделки<input name="name" required maxLength={120} defaultValue={form==='new'?'':form.name}/></label>
   <label>Описание<textarea name="note" rows={2} maxLength={2000} defaultValue={form==='new'?'':form.note}/></label>
   <div className="client-deal-actions">
    <button className="button primary" disabled={busy}>{form==='new'?'Создать сделку':'Сохранить сделку'}</button>
    <button className="button secondary" type="button" disabled={busy} onClick={()=>setForm(null)}>Отмена</button>
   </div>
  </form>}
  <div className="client-deal-filters" aria-label="Группы задач клиента">
   <button type="button" aria-pressed={!view} disabled={busy} onClick={()=>{select('');setForm(null);}}>Все задачи</button>
   <button type="button" aria-pressed={view==='free'} disabled={busy} onClick={()=>{select('free');setForm(null);}}>Без сделки</button>
   {deals.filter(deal=>!deal.archivedAt).map(dealButton)}
  </div>
  {!!archives.length&&<details open={!!current?.archivedAt||undefined} className="client-deal-archive"><summary>Архив · {archives.length}</summary>
   <div className="client-deal-filters">{archives.map(dealButton)}</div>
  </details>}
  {current&&<div className="client-deal-summary">
   <div><h4>{current.name}{current.archivedAt?' · в архиве':''}</h4>
    <p>{current.active} в работе · {current.review} на приёмке · {current.completed} завершено{current.canceled?' · '+current.canceled+' отменено':''}</p>
    {current.note&&<p className="client-deal-note">{current.note}</p>}
   </div>
   {work?.canManageDeals&&<div className="client-deal-actions">
    <button className="text-button" type="button" disabled={busy} onClick={()=>{setError('');setForm(current);}}>Изменить сделку</button>
    <button className="text-button" type="button" disabled={busy||loading} onClick={()=>void archive(current)}>{current.archivedAt?'Восстановить':'В архив'}</button>
   </div>}
  </div>}
  <div className="automation-heading client-deal-tasks">
   <h4>{picking?'Задачи без сделки':current?'Задачи сделки':'Задачи клиента'}</h4>
   {!picking&&<div className="client-deal-actions">
    {canChangeTasks&&<button className="button secondary" type="button" disabled={busy||loading} onClick={()=>pick(true)}>Добавить существующие задачи</button>}
    <button className="button primary" type="button" disabled={busy||loading} onClick={()=>createTask(canChangeTasks?current:undefined)}>
     {canChangeTasks?'Новая задача в сделке':'Новая задача для компании'}
    </button>
   </div>}
  </div>
  {picking&&<div className="client-deal-actions">
   <button className="button primary" type="button" disabled={busy||loading||!marked.length} onClick={()=>void changeTasks('add',marked)}>Добавить выбранные · {marked.length}</button>
   <button className="button secondary" type="button" disabled={busy} onClick={()=>pick(false)}>Отмена</button>
  </div>}
  <label className="client-deal-search">Найти задачу<input value={query} maxLength={250} placeholder="Название или номер" onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
  {loadError&&<div className="alert error" role="alert">{loadError}{view&&<button className="text-button" type="button" onClick={()=>select('')}>Показать все задачи</button>}</div>}
  {loading&&<p role="status">Загружаем задачи…</p>}
  {!loading&&!loadError&&work&&<>
   {work.total===0?<p>{query?'По этому запросу задач нет.':'Задач пока нет.'}</p>:<p className="muted">Задач · {work.total}</p>}
   {work.tasks.map(task=><div className="automation-run client-deal-task" key={task.id}>
    {picking&&task.canLink&&<input type="checkbox" checked={marked.includes(task.id)} aria-label={'Выбрать задачу '+task.title}
     disabled={busy||marked.length>=30&&!marked.includes(task.id)}
     onChange={e=>setMarked(values=>e.target.checked?[...values,task.id]:values.filter(value=>value!==task.id))}/>}
    <div><TaskId number={taskNumber(task)}/> · <button type="button" className="text-button task-link" onClick={()=>openTask(task.id)}>{task.title}</button>
     <p>{status[task.status]} · {person(task.assignee_id)} · {moscowTimestamp(task.deadline)}</p>
     {!view&&task.dealId&&<button className="text-button" type="button" onClick={()=>select(task.dealId!)}>{deals.find(deal=>deal.id===task.dealId)?.name}</button>}
    </div>
    {canChangeTasks&&!picking&&task.canLink&&<button className="text-button" type="button" disabled={busy} onClick={()=>void changeTasks('remove',[task.id])}>Убрать из сделки</button>}
   </div>)}
   {work.total>pageSize&&<div className="client-deal-actions" aria-label="Страницы задач">
    <button className="button secondary" type="button" disabled={!page||busy} onClick={()=>setPage(n=>n-1)}>Назад</button>
    <span>{page+1} из {Math.ceil(work.total/pageSize)}</span>
    <button className="button secondary" type="button" disabled={(page+1)*pageSize>=work.total||busy} onClick={()=>setPage(n=>n+1)}>Далее</button>
   </div>}
   {!!work.history.length&&<details className="automation-log"><summary>Последние действия по задачам</summary>{work.history.map(entry=><p key={entry.id}>{moscowTimestamp(entry.created_at)} · {person(entry.actor_id)} · <TaskId number={taskNumber(work.tasks.find(task=>task.id===entry.task_id)??{id:entry.task_id})}/> · {entry.message}</p>)}</details>}
  </>}
 </section>;
}
