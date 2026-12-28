import {deadlinePolicy,delegatedDeadlineLimit,needsDelegationDeadlineReason} from '../shared/deadline-policy.js';
import {TaskId} from './TaskId.js';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import {SearchFilter} from './SearchFilter.js';
import type {Task,TaskChecklistItem,User} from '../shared/types.js';
import {responsibilityLabels,type DelegationClient,type DelegationInput,type DelegationPart,type DelegationTargets} from '../shared/company-responsibility.js';

type LinkedTask={id:string;number:string;title:string;status:Task['status'];assignee_id:string;part:string|null};
type Links={canDelegate:boolean;canTake:boolean;taken:boolean;source:LinkedTask|null;copies:LinkedTask[]};
type Draft={key:string;assigneeId:string;title:string;instruction:string;deadline:string;deadlineReason:string;proposedDay:string;chooseDeadline:boolean};
const status:Record<Task['status'],string>={active:'В работе',review:'Ждёт приёмки',completed:'Завершено',canceled:'Отменено'};
const moscowInput=(value:string|null)=>value?new Date(Date.parse(value)+10800000).toISOString().slice(0,16):'';
const newDraft=(deadline:string):Draft=>({key:crypto.randomUUID(),assigneeId:'',title:'',instruction:'',deadline,deadlineReason:'',proposedDay:'',chooseDeadline:false});

export function TaskDelegation({task,user,users,open,onCreated,readOnly=false,waitingClarification=false,openInitially=false,deadlineTime,step,onCloseStep}:{
 readOnly?:boolean;waitingClarification?:boolean;openInitially?:boolean;deadlineTime:string;task:Task;user:User;users:User[];open:(id:string)=>void;onCreated:()=>void;
 step?:TaskChecklistItem|null;onCloseStep?:()=>void;
}){
 const limit=moscowInput(task.deadline);
 const maxDeadline=task.deadline?moscowInput(delegatedDeadlineLimit(task.deadline)):undefined;
 const [links,setLinks]=useState<Links|null>(null),[show,setShow]=useState(openInitially),[targets,setTargets]=useState<DelegationTargets|null>(null);
 const [mode,setMode]=useState<'same'|'parts'>('same'),[assignees,setAssignees]=useState<string[]>([]),[stepId,setStepId]=useState<string>();
 const [common,setCommon]=useState(()=>newDraft(limit)),[parts,setParts]=useState(()=>[newDraft(limit)]);
 const [client,setClient]=useState<DelegationClient|null>(null),[clientQuery,setClientQuery]=useState(''),[clients,setClients]=useState<DelegationClient[]|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[clientError,setClientError]=useState(''),[linkError,setLinkError]=useState('');
 const [created,setCreated]=useState<string[]>([]),[updated,refresh]=useState(0),[takeBusy,setTakeBusy]=useState(false),[takeError,setTakeError]=useState('');
 const [clarification,setClarification]=useState(''),[clarificationBusy,setClarificationBusy]=useState(false);
 const receipt=useRef<{body:string;key:string}|undefined>(undefined);
 const available=!readOnly&&!waitingClarification&&(links?.canDelegate??(user.role!=='employee'&&task.assignee_id===user.id&&task.status==='active'));
 const clientId=client?.id;

 useEffect(()=>{
  let active=true;
  void api<Links>('/tasks/'+encodeURIComponent(task.id)+'/delegation').then(result=>{
   if(active){setLinks(result);setLinkError('');}
  }).catch(e=>{if(active)setLinkError(e.message);});
  return()=>{active=false;};
 },[task.id,task.version,updated]);
 useEffect(()=>{if(openInitially)setShow(true);},[openInitially]);
 useEffect(()=>{
  if(!step||step.id===stepId)return;
  setStepId(step.id);setMode('parts');setError('');
  const deadline=step.dueDay?step.dueDay+'T'+deadlineTime:limit;
  setParts([{...newDraft(limit),title:step.title,deadline:limit&&deadline>limit?limit:deadline}]);
  setShow(true);
 },[step,stepId,limit,deadlineTime]);
 useEffect(()=>{
  if(!show||!available)return;
  let active=true;
  setTargets(null);
  const query=new URLSearchParams({allStaff:'1',...(clientId?{companyId:clientId}:{})});
  void api<DelegationTargets>('/tasks/'+encodeURIComponent(task.id)+'/delegation-targets?'+query)
   .then(result=>{
    if(!active)return;
    if(result.version!==task.version){setError('Карточка изменилась. Откройте задачу заново.');return;}
    setTargets(result);
   }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[show,available,task.id,task.version,clientId]);
 useEffect(()=>{
  const query=clientQuery.trim();
  if(!show||clientId||query.length<2)return;
  let active=true;
  const timer=setTimeout(()=>{
   void api<DelegationClient[]>('/tasks/'+encodeURIComponent(task.id)+'/delegation-clients?q='+encodeURIComponent(query))
    .then(rows=>{if(active){setClients(rows);setClientError('');}}).catch(e=>{if(active)setClientError(e.message);});
  },250);
  return()=>{active=false;clearTimeout(timer);};
 },[show,clientId,clientQuery,task.id]);

 function openForm(){
  setTargets(null);setMode('same');setAssignees([]);setCommon(newDraft(limit));setParts([newDraft(limit)]);
  setClient(null);setClientQuery('');setClients(null);setError('');setClientError('');setShow(true);
 }
 function close(){
  setShow(false);setStepId(undefined);onCloseStep?.();
 }
 function draftPart(draft:Draft,assigneeId?:string):DelegationPart{
  return {assigneeId,title:mode==='parts'?draft.title.trim():undefined,instruction:draft.instruction.trim()||undefined,
   deadline:draft.chooseDeadline?undefined:draft.deadline?draft.deadline+':00+03:00':null,
   deadlineReason:draft.deadlineReason.trim()||undefined,proposedDay:draft.proposedDay||undefined,checklistItemId:step?.id,
   chooseDeadline:draft.chooseDeadline||undefined};
 }
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!targets||busy)return;
  const automatic=mode==='same'&&!assignees.length&&targets.responsibility.managerId;
  const selected=mode==='parts'?parts.map(part=>draftPart(part,part.assigneeId)):
   automatic?[draftPart(common)]:assignees.map(id=>draftPart(common,id));
  if(!selected.length||mode==='parts'&&selected.some(part=>!part.title||!part.assigneeId)){
   setError('Выберите исполнителей и заполните названия частей.');return;
  }
  const input:DelegationInput={expectedVersion:targets.version,companyId:clientId,
   responsibilityToken:automatic?targets.responsibility.token??undefined:undefined,parts:selected};
  const body=JSON.stringify(input);
  if(receipt.current?.body!==body)receipt.current={body,key:crypto.randomUUID()};
  setBusy(true);setError('');
  try{
   const result=await api<{tasks:{id:string}[]}>('/tasks/'+encodeURIComponent(task.id)+'/delegate/batch','POST',input,{key:receipt.current.key,timeout:20000});
   receipt.current=undefined;
   setCreated(result.tasks.map(part=>part.id));close();refresh(n=>n+1);onCreated();
  }catch(e){
   if(!(e instanceof ApiError)||!e.unconfirmed)receipt.current=undefined;
   setError((e as Error).message);
  }finally{setBusy(false);}
 }
 async function take(){
  setTakeBusy(true);setTakeError('');
  try{
   await api('/tasks/'+encodeURIComponent(task.id)+'/delegation/take','POST',{expectedVersion:task.version});
   refresh(n=>n+1);onCreated();
  }catch(e){setTakeError((e as Error).message);}
  finally{setTakeBusy(false);}
 }
 const pending=links?.copies.filter(copy=>copy.status==='active'||copy.status==='review')??[];
 function fields(draft:Draft,change:(value:Draft)=>void,peopleIds:string[]){
  const iso=draft.deadline&&draft.deadline+':00+03:00';
  const policy=draft.deadline===limit?'normal':deadlinePolicy(iso);
  const needsReason=!!task.deadline&&!!iso&&needsDelegationDeadlineReason(task.deadline,iso);
  const workload=peopleIds.length===1?targets?.workload[peopleIds[0]]:undefined;
  const lastDay=draft.deadline.slice(0,10);
  return <div className="delegation-fields">
   {!!workload&&<small>В работе {workload.active} · в плане сегодня {workload.today} · просрочено {workload.overdue}</small>}
   {task.deadline&&<label className="delegation-self-date"><input type="checkbox" checked={draft.chooseDeadline}
    onChange={e=>change({...draft,chooseDeadline:e.target.checked,deadline:limit,deadlineReason:'',proposedDay:''})}/>
    Крайний срок выбирает исполнитель</label>}
   {task.deadline&&<small>Срок можно продлить до {moscowTimestamp(delegatedDeadlineLimit(task.deadline))}. Для переноса больше чем на 5 дней нужна причина.</small>}
   {draft.chooseDeadline?<small>Исполнитель укажет срок при планировании. Если выберет более позднюю дату, срок основной задачи тоже сдвинется. Постановщик получит уведомление.</small>:<>
   <label>Крайний срок поручения · МСК<input type="datetime-local" value={draft.deadline} max={maxDeadline} required={!!limit}
    onChange={e=>{const deadline=e.target.value;change({...draft,deadline,proposedDay:deadline&&draft.proposedDay>deadline.slice(0,10)?'':draft.proposedDay});}}/></label>
   {maxDeadline&&draft.deadline>maxDeadline?<p className="red-text" role="alert">Срок поручения может быть позже исходного максимум на месяц.</p>:
    limit&&draft.deadline>limit&&<small>Срок основной задачи тоже изменится. Постановщику придёт уведомление.</small>}
   {(needsReason||policy==='explanation')&&<label>Причина переноса<textarea required minLength={policy==='explanation'?12:1} maxLength={1000} value={draft.deadlineReason}
    onChange={e=>change({...draft,deadlineReason:e.target.value})}/></label>}
   {policy==='excessive'&&(!maxDeadline||draft.deadline<=maxDeadline)&&<p className="red-text">Выберите срок в пределах шести месяцев.</p>}
   </>}
   {!draft.chooseDeadline&&(workload?.days?.length?<label>Предложить планируемый день работы<select value={draft.proposedDay} onChange={e=>change({...draft,proposedDay:e.target.value})}>
    <option value="">Исполнитель сам выберет день</option>
    {workload.days.filter(day=>!lastDay||day.day<=lastDay).map(day=><option key={day.day} value={day.day}>
     {day.day.split('-').reverse().join('.')} · в плане {day.tasks}{day.day===workload.suggestedDay?' · рекомендуем':''}
    </option>)}
   </select></label>:peopleIds.length>1&&<label>Предложить общий планируемый день работы<input type="date" max={lastDay||undefined} value={draft.proposedDay}
    onChange={e=>change({...draft,proposedDay:e.target.value})}/></label>)}
   {workload?.days?.find(day=>day.day===(draft.proposedDay||workload.suggestedDay))?.fixed.map(slot=>
    <small key={slot.start}>Занято · {moscowInput(slot.start).slice(11)}–{moscowInput(slot.end).slice(11)} МСК</small>)}
   <label>{mode==='parts'?'Что именно сделать и какой нужен результат':'Общее уточнение для исполнителей'}
    <textarea rows={2} maxLength={2000} value={draft.instruction} onChange={e=>change({...draft,instruction:e.target.value})}/></label>
  </div>;
 }
 if(!available&&!links?.taken&&!links?.source&&!links?.copies.length&&!task.delegated_from_id)return null;
 const people=targets?[{id:targets.selfId,name:'Себе · '+user.name},...targets.people.map(person=>({id:person.id,name:person.name+' · '+person.branch_id}))]:[];
 const defaultAssignee=targets?.responsibility.managerId;
 return <section className="task-delegation">
  <div className="automation-heading"><h3>Делегирование</h3>
   {available&&<button className="button secondary" type="button" onClick={openForm}>Делегировать задачу</button>}
   {available&&links?.canTake&&<button className="button secondary" disabled={takeBusy} onClick={()=>void take()}>Беру в работу сам</button>}
  </div>
  {links?.taken&&<p>Руководитель взял исходную задачу в работу.</p>}
  {takeError&&<p className="red-text" role="alert">{takeError}</p>}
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
    <label>Что уточнить<textarea name="reason" required minLength={5} maxLength={1000} rows={2}/></label>
    <button className="button secondary" type="submit" disabled={clarificationBusy}>Запросить уточнение</button>
    {clarification&&<p role="status">{clarification}</p>}
   </form>
  </details>}
  {links?.source&&<p>Исходная задача · <TaskId number={links.source.number}/> · <button className="text-button" onClick={()=>open(links.source!.id)}>{links.source.title}</button></p>}
  {task.delegated_from_id&&!links?.source&&<p className="muted">Поручение от руководителя</p>}
  {linkError&&<p className="red-text" role="alert">{linkError}</p>}
  {!!created.length&&<p role="status">Поручений создано · {created.length}</p>}
  {!!links?.copies.some(copy=>copy.status!=='canceled')&&<p>
   Завершено поручений · {links.copies.filter(copy=>copy.status==='completed').length} из {links.copies.filter(copy=>copy.status!=='canceled').length}
   {task.status==='active'&&pending.length>0&&' · основная задача ждёт '+pending.length}
  </p>}
  {links?.copies.map(copy=><div className="automation-run" key={copy.id}><div>
   <TaskId number={copy.number}/> · <button className="text-button" onClick={()=>open(copy.id)}>{copy.title}</button>
   <p>{users.find(person=>person.id===copy.assignee_id)?.name||'Исполнитель'} · {status[copy.status]}</p>
  </div></div>)}
  {show&&available&&<div className="modal-backdrop delegation-backdrop"><form className="modal task-editor" role="dialog" aria-modal="true" aria-label="Делегировать задачу" onSubmit={submit}
   onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();if(!busy)close();}}}>
   <div className="panel-heading"><div><h2>{step?'Выдать поручение из шага':'Делегировать задачу'}</h2><p>{task.title}</p></div>
    <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Закрыть делегирование">×</button></div>
   {error&&<p className="alert error" role="alert">{error}</p>}
   {!targets&&!error&&<p role="status">Загружаем исполнителей…</p>}
   <fieldset className="delegation-editor" disabled={busy}>
    {!task.company_id&&<div className="delegation-client">
     {client?<p>Клиент · <strong>{client.name}</strong> <button type="button" className="text-button" onClick={()=>{setClient(null);setError('');}}>Сменить</button></p>:
      <label>Клиент из ОКБ<input type="search" value={clientQuery} maxLength={150} placeholder="Название или ИНН"
       onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} onChange={e=>{setClientQuery(e.target.value);setClients(null);setClientError('');}}/></label>}
     {clientError&&<p className="red-text" role="alert">{clientError}</p>}
     {clients?.length===0&&clientQuery.trim().length>=2&&!client&&<p>Подходящих клиентов нет.</p>}
     {clients?.length&&!client?<div className="delegation-client-options">{clients.map(company=><button key={company.id} type="button" className="button secondary"
      onClick={()=>{setClient(company);setError('');}}>{company.name}</button>)}</div>:null}
    </div>}
   </fieldset>
   <fieldset disabled={busy||!targets} className="delegation-editor">
    {!step&&<div role="group" aria-label="Способ делегирования" className="calendar-actions">
     <button type="button" className={'button '+(mode==='same'?'primary':'secondary')} aria-pressed={mode==='same'} onClick={()=>setMode('same')}>Одинаковое поручение</button>
     <button type="button" className={'button '+(mode==='parts'?'primary':'secondary')} aria-pressed={mode==='parts'} onClick={()=>setMode('parts')}>Разбить на части</button>
    </div>}
    {mode==='same'?<>
     <SearchFilter label="Кому выдать поручение" caption="Кому выдать поручение" placeholder="Имя или филиал"
      options={people.map(person=>({value:person.id,label:person.name,
       hint:defaultAssignee===person.id&&targets?.responsibility.source?responsibilityLabels[targets.responsibility.source]:undefined}))}
      values={assignees} onChange={ids=>{if(ids.length<=20){setAssignees(ids);setCommon(value=>({...value,proposedDay:''}));}}}/>
     {defaultAssignee&&!assignees.length&&<p>По умолчанию поручение получит {targets?.responsibility.managerName}.</p>}
     {fields(common,setCommon,assignees.length?assignees:defaultAssignee?[defaultAssignee]:[])}
    </>:<>
     {parts.map((draft,i)=><fieldset className="delegation-part" key={draft.key}><legend>Часть {i+1}</legend>
      <label>Название части<input value={draft.title} required maxLength={300} onChange={e=>setParts(list=>list.map(part=>part.key===draft.key?{...part,title:e.target.value}:part))}/></label>
      <SearchFilter label={'Исполнитель части '+(i+1)} caption="Исполнитель" placeholder="Имя или филиал"
       options={people.map(person=>({value:person.id,label:person.name}))} value={draft.assigneeId}
       onChange={assigneeId=>setParts(list=>list.map(part=>part.key===draft.key?{...part,assigneeId,proposedDay:''}:part))}/>
      {fields(draft,value=>setParts(list=>list.map(part=>part.key===draft.key?value:part)),draft.assigneeId?[draft.assigneeId]:[])}
      {parts.length>1&&<button type="button" className="text-button" onClick={()=>setParts(list=>list.filter(part=>part.key!==draft.key))}>Удалить часть</button>}
     </fieldset>)}
     {!step&&parts.length<20&&<button type="button" className="button secondary" onClick={()=>setParts(list=>[...list,newDraft(limit)])}>Добавить часть</button>}
    </>}
    {task.deadline&&<small>Крайний срок исходной задачи · {moscowTimestamp(task.deadline)}</small>}
    <div className="drawer-actions"><button type="button" className="button secondary" onClick={close}>Отмена</button>
     <button className="button primary">{busy?'Сохраняем…':'Выдать поручения'}</button></div>
   </fieldset>
  </form></div>}
 </section>;
}
