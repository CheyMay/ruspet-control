import {deadlinePolicy} from '../shared/deadline-policy.js';
import {TaskId} from './TaskId.js';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import type {Task,User} from '../shared/types.js';
import {responsibilityLabels,type DelegationClient} from '../shared/company-responsibility.js';

type LinkedTask={id:string;title:string;status:Task['status'];assignee_id:string};
type Links={canDelegate:boolean;source:LinkedTask|null;copies:LinkedTask[]};
type Targets=import('../shared/company-responsibility.js').DelegationTargets;
const status:Record<Task['status'],string>={active:'В работе',review:'Ждёт приёмки',completed:'Завершено',canceled:'Отменено'};
const moscowInput=(value:string|null)=>value?new Date(Date.parse(value)+10800000).toISOString().slice(0,16):'';

export function TaskDelegation({task,user,users,open,onCreated,readOnly=false,waitingClarification=false,openInitially=false}:{openInitially?:boolean;readOnly?:boolean;waitingClarification?:boolean;task:Task;user:User;users:User[];open:(id:string)=>void;onCreated:()=>void}){

 const [clarification,setClarification]=useState(''),[clarificationBusy,setClarificationBusy]=useState(false);
 const [links,setLinks]=useState<Links|null>(null),[show,setShow]=useState(openInitially),[targets,setTargets]=useState<Targets|null>(null);
 const available=!readOnly&&!waitingClarification&&(links?.canDelegate??(user.role!=='employee'&&task.assignee_id===user.id&&task.status==='active'));
 const [manual,setManual]=useState(false),[assignee,setAssignee]=useState('');
 const [proposedDay,setProposedDay]=useState('');
 const [deadline,setDeadline]=useState(moscowInput(task.deadline));
 const policy=deadline===moscowInput(task.deadline)?'normal':deadlinePolicy(deadline&&deadline+':00+03:00');
 const target=manual||!targets?.responsibility.managerId?assignee:targets.responsibility.managerId;
 const workload=target?targets?.workload[target]:undefined;
 const [client,setClient]=useState<DelegationClient|null>(null),[clientQuery,setClientQuery]=useState(''),[clients,setClients]=useState<DelegationClient[]|null>(null);
 const [clientError,setClientError]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[linkError,setLinkError]=useState(''),[newId,setNewId]=useState<string|null>(null);
 useEffect(()=>{
  let active=true;
  void api<Links>('/tasks/'+encodeURIComponent(task.id)+'/delegation').then(result=>{if(active){setLinks(result);setLinkError('');}}).catch(e=>{if(active)setLinkError(e.message);});
  return()=>{active=false;};
 },[task.id,task.version,newId]);
 useEffect(()=>{
  if(!show||!available)return;
  let active=true;
  const query=client?'?companyId='+encodeURIComponent(client.id):'';
  void api<Targets>('/tasks/'+encodeURIComponent(task.id)+'/delegation-targets'+query).then(result=>{
   if(!active)return;
   if(result.version!==task.version){setError('Карточка изменилась. Откройте задачу заново.');return;}
   setTargets(result);
  }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[show,available,task.id,task.version,client?.id]);
 useEffect(()=>{
  const query=clientQuery.trim();
  if(!show||client||query.length<2)return;
  let active=true;
  const timer=setTimeout(()=>{
   void api<DelegationClient[]>('/tasks/'+encodeURIComponent(task.id)+'/delegation-clients?q='+encodeURIComponent(query))
    .then(result=>{if(active)setClients(result);}).catch(e=>{if(active)setClientError(e.message);});
  },250);
  return()=>{active=false;clearTimeout(timer);};
 },[show,task.id,clientQuery,client?.id]);
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!targets)return;
  setBusy(true);setError('');
  const fields=new FormData(event.currentTarget),date=String(fields.get('deadline')||'');
  try{
   const copy=await api<{id:string}>('/tasks/'+encodeURIComponent(task.id)+'/delegate','POST',{
    ...(targets.responsibility.managerId&&!manual?{responsibilityToken:targets.responsibility.token}:{assigneeId:fields.get('assigneeId')}),instruction:fields.get('instruction'),deadlineReason:fields.get('deadlineReason')??undefined,expectedVersion:task.version,
    ...(client?{companyId:client.id}:{}),...(proposedDay?{proposedDay}:{}),
    ...(date!==moscowInput(task.deadline)?{deadline:date?new Date(date+':00+03:00').toISOString():null}:{})
   });
   setNewId(copy.id);setShow(false);onCreated();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 if(!available&&!links?.source&&!links?.copies.length&&!task.delegated_from_id)return null;
 return <section className="task-delegation">
  <div className="automation-heading"><h3>Делегирование</h3>{available&&<button className="button secondary" type="button" onClick={()=>{setTargets(null);setManual(false);setAssignee('');setDeadline(moscowInput(task.deadline));setProposedDay('');setError('');setClient(null);setClientQuery('');setClients(null);setClientError('');setShow(true);}}>Делегировать задачу</button>}</div>
  {available&&task.creator_id!==user.id&&task.creator_id!==task.assignee_id&&<details>
   <summary>Вернуть постановщику на уточнение</summary>
   <form onSubmit={async e=>{
    e.preventDefault();const form=e.currentTarget;setClarification('');setClarificationBusy(true);
    try{
     const answer=await api<{sent:boolean}>('/tasks/'+encodeURIComponent(task.id)+'/delegation-clarification','POST',
      {reason:new FormData(form).get('reason'),expectedVersion:task.version});
     setClarification(answer.sent?'Постановщику отправлен запрос.':'Постановщик уже получил запрос по этой версии задачи.');
     form.reset();onCreated();
    }catch(error){setClarification((error as Error).message);}
    finally{setClarificationBusy(false);}
   }}>
    <label>Что уточнить<textarea name="reason" required minLength={5} maxLength={1000} rows={2} placeholder="Название, результат или условия выполнения"/></label>
    <button className="button secondary" type="submit" disabled={clarificationBusy}>Запросить уточнение</button>
    {clarification&&<p role="status">{clarification}</p>}
   </form>
  </details>}
  {links?.source&&<p>Исходная задача · <TaskId number={links.source.id}/> · <button className="text-button" onClick={()=>open(links.source!.id)}>{links.source.title}</button></p>}
  {task.delegated_from_id&&!links?.source&&<p className="muted">Поручение от руководителя</p>}
  {linkError&&<p className="red-text" role="alert">{linkError}</p>}
  {newId&&<p role="status">Поручение создано · <TaskId number={newId}/> · <button className="text-button" onClick={()=>open(newId)}>Открыть поручение</button></p>}
  {!!links?.copies.some(copy=>copy.status!=='canceled')&&<p>
   Завершено поручений · {links.copies.filter(copy=>copy.status==='completed').length} из {links.copies.filter(copy=>copy.status!=='canceled').length}
  </p>}
  {links?.copies.map(copy=><div className="automation-run" key={copy.id}><div>
   <TaskId number={copy.id}/> · <button className="text-button" onClick={()=>open(copy.id)}>{copy.title}</button>
   <p>{users.find(person=>person.id===copy.assignee_id)?.name||'Исполнитель'} · {status[copy.status]}</p>
  </div></div>)}
  {show&&available&&<div className="modal-backdrop"><form className="modal task-editor" role="dialog" aria-modal="true" aria-label="Делегировать задачу" onSubmit={submit}>
   <div className="panel-heading"><div><h2>Делегировать задачу</h2><p><TaskId number={task.id}/> · {task.title}</p></div><button type="button" className="text-button" disabled={busy} onClick={()=>setShow(false)}>Закрыть</button></div>
   <p className="muted">Руководитель принимает результаты поручений. После этого основная задача переходит к своей приёмке или закрывается.</p>
   {error&&<p className="alert error" role="alert">{error}</p>}
   {!targets&&!error&&<p role="status">Загружаем подчинённых…</p>}
   {targets?.people.length===0&&<p>В вашей области нет доступных подчинённых.</p>}
   {!task.company_id&&<div className="delegation-client">
    {client?<p>Клиент · <strong>{client.name}</strong> <button type="button" className="text-button" disabled={busy} onClick={()=>{setClient(null);setTargets(null);setManual(false);setError('');}}>Сменить</button></p>:
     <label>Клиент из ОКБ<input type="search" value={clientQuery} maxLength={150} placeholder="Название или ИНН"
      onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}}
      onChange={event=>{setClientQuery(event.target.value);setClients(null);setClientError('');}}/></label>}
    {clientError&&<p className="red-text" role="alert">{clientError}</p>}
    {!client&&clientQuery.trim().length>=2&&clients?.length===0&&<p className="muted">Подходящих клиентов по запросу нет.</p>}
    {!client&&clients&&clients.length>0&&<div className="delegation-client-options">{clients.map(company=><button key={company.id} type="button" className="button secondary" onClick={()=>{setTargets(null);setManual(false);setError('');setClient(company);}}>{company.name}</button>)}</div>}
   </div>}
   {!!targets?.people.length&&<>
    {targets.responsibility.managerId&&!manual?<div className="inline-note"><p>Менеджер клиента «{targets.responsibility.companyName}» · <strong>{targets.responsibility.managerName}</strong>{targets.responsibility.source&&<> · {responsibilityLabels[targets.responsibility.source]}</>}</p><button type="button" className="text-button" onClick={()=>setManual(true)}>Выбрать другого сотрудника</button></div>:<><p className="muted">{targets.responsibility.reason||'Выберите другого доступного сотрудника.'}</p><label>Подчинённый<select name="assigneeId" value={assignee} onChange={e=>setAssignee(e.target.value)} required><option value="" disabled>Выберите сотрудника</option>{targets.people.map(person=><option value={person.id} key={person.id}>{person.name} · {person.branch_id}</option>)}</select></label></>}
    {workload&&<p className="muted">В работе {workload.active} · в плане на сегодня {workload.today} · просрочено {workload.overdue}</p>}
    {!!workload?.days?.length&&<div>
     <label>Предложить менеджеру день работы<select value={proposedDay} onChange={event=>setProposedDay(event.target.value)}>
      <option value="">Менеджер сам выберет день</option>
      {workload.days.filter(day=>!deadline||day.day<=deadline.slice(0,10)).map(day=><option key={day.day} value={day.day}>
       {day.day.split('-').reverse().join('.')} · в плане {day.tasks}{day.day===workload.suggestedDay?' · рекомендуем':''}
      </option>)}
     </select></label>
     {(workload.days.find(day=>day.day===(proposedDay||workload.suggestedDay))?.fixed??[]).map(slot=>
      <p className="muted" key={slot.start}>Занято · {moscowInput(slot.start).slice(11)}–{moscowInput(slot.end).slice(11)} МСК</p>)}
    </div>}
    <label>Крайний срок поручения · МСК<input name="deadline" type="datetime-local" max={moscowInput(task.deadline)||undefined}
     required={!!task.deadline} value={deadline} onChange={e=>{setDeadline(e.target.value);if(e.target.value&&proposedDay>e.target.value.slice(0,10))setProposedDay('');}}/></label>
    {policy==='explanation'&&<label>Причина срока свыше трёх месяцев<textarea name="deadlineReason" required minLength={12} maxLength={1000} rows={2}/></label>}
    {policy==='excessive'&&<p className="alert error">Выберите срок в пределах шести месяцев.</p>}
    <p className="muted">Крайний срок исходной задачи · {moscowTimestamp(task.deadline)}</p>
    <label>Уточнение для исполнителя<textarea name="instruction" maxLength={2000} placeholder="Что именно сделать и какой результат ожидается"/></label>
    <div className="drawer-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>setShow(false)}>Отмена</button><button className="button primary" disabled={busy}>Создать поручение</button></div>
   </>}
  </form></div>}
 </section>;
}
