import {TaskId} from './TaskId.js';
import {useState,type ReactNode} from 'react';
import {ArrowRight,ClipboardCheck,GitPullRequest} from 'lucide-react';
import {TaskIntegration} from './TaskIntegration.js';
import {ResultFileLinks} from './TaskWorkflow.js';
import {activeTaskApproval} from '../shared/actions.js';
import {taskApprovalPolicy} from '../shared/approval-policy.js';
import type {Approval,Submission,Task,TaskDetail,User} from '../shared/types.js';
import type {TaskEditAccess} from '../shared/task-edit.js';
import {unassignedBranch} from '../shared/branches.js';

type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;

export function TaskCardDisclosure({section,label,children}:{section?:string;label:ReactNode;children:ReactNode}){
 const [open,setOpen]=useState(false);
 return <details className="card-disclosure" data-task-section={section} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{label}</summary>
  {open&&<div className="card-disclosure-content">{children}</div>}
 </details>;
}

export const submissionState={review:'Ожидает приёмки',returned:'Возвращена на доработку',accepted:'Принята',withdrawn:'Отозвана'} as const;
export function TaskSubmissionRecord({submission,name,date}:{
 submission:Submission;name:(id:string)=>string|undefined;date:(value:string|null,full?:boolean)=>string;
}){
 const title=submission.restored_from?'Приёмка восстановлена после отмены':
  submission.automatic?'Сдача после приёмки поручений':'Сдача №'+submission.round;
 return <article className="task-submission" data-state={submission.state}>
  <strong>{title} · {submissionState[submission.state]}</strong>
  <small>{[name(submission.author_id),date(submission.submitted_at,true)+' МСК'].filter(Boolean).join(' · ')}</small>
  {submission.result&&<p>{submission.result}</p>}
  <ResultFileLinks taskId={submission.task_id} files={submission.files}/>
  {submission.remark&&<blockquote>
   <strong>{submission.reviewer_id?name(submission.reviewer_id)??'Замечание':'Замечание'}</strong>
   {submission.remark}
  </blockquote>}
 </article>;
}
const approvalState={pending:'Запрос неактуален',approved:'Согласован',rejected:'Отклонён',stale:'Запрос неактуален'} as const;
const completionResultState={pending:'review',approved:'accepted',rejected:'returned',stale:null} as const;
type ResultPreview=Pick<Submission,'author_id'|'submitted_at'|'state'|'result'|'remark'>;

export function approvalResult(detail:TaskDetail):ResultPreview|undefined{
 const submission=detail.submissions[0];
 const request=detail.approvals.find(item=>item.type==='completion'&&item.plan.trim()&&!item.canceled_at&&item.state!=='stale'&&
  (item.state!=='pending'||activeTaskApproval(detail.task,item))&&
  (!submission||Date.parse(item.created_at)>Date.parse(submission.submitted_at)&&
   (item.plan.trim()!==submission.result.trim()||completionResultState[item.state]!==submission.state)));
 const state=request&&completionResultState[request.state];
 if(!request||!state)return undefined;
 const decision=state==='accepted'?'approve':state==='returned'?'reject':null;
 const remark=decision?detail.decisions.find(item=>item.approval_id===request.id&&item.decision===decision&&!item.retracted&&item.comment)?.comment:null;
 return {author_id:request.requester_id,submitted_at:request.created_at,state,result:request.plan,remark:remark??null};
}

export function TaskWorkflowSummary({detail,activeApproval,result,readOnly,name,date,now,open}:{
 detail:TaskDetail;activeApproval?:Approval;result?:ResultPreview;readOnly:boolean;name:(id:string)=>string|undefined;
 date:(value:string|null,full?:boolean)=>string;now:Date;open:(tab:'approvals'|'result')=>void;
}){
 const progress=detail.approvalProgress;
 const edit=readOnly?undefined:detail.editAccess.request;
 const request=activeApproval??detail.approvals[0];
 const deadline=request?.approved_deadline??request?.proposed_deadline;
 const showApproval=!!request||edit?.state==='pending';
 const showResult=!!result||detail.bitrixLinked||detail.task.status==='review';
 if(!showApproval&&!showResult)return null;
 return <aside className="task-workflow-summary" aria-label="Результат и согласования задачи">
  {showApproval&&<section className="task-workflow-card" data-active={!!progress||edit?.state==='pending'}>
   <div className="task-workflow-heading"><GitPullRequest size={16} aria-hidden="true"/><h3>Согласования</h3>
    <button className="text-button" type="button" aria-label="Открыть согласования" onClick={()=>open('approvals')}>Открыть <ArrowRight size={14}/></button>
   </div>
   {progress?<>
    <strong>{progress.type==='deadline'?'Перенос крайнего срока':'Закрытие задачи'} · этап {progress.step} из {progress.total}</strong>
    {progress.clarificationBy?<p>Ответ на уточнение от <b>{progress.clarificationBy}</b></p>:
     <p>Согласует <b>{progress.approver??progress.label}</b></p>}
    {deadline&&<p>Предложенный срок <b>{date(deadline,true)} МСК</b></p>}
    {progress.deferredUntil&&Date.parse(progress.deferredUntil)>now.getTime()&&<p>Отложено до {date(progress.deferredUntil,true)} МСК</p>}
   </>:request&&<>
    <strong>{request.type==='deadline'?'Перенос срока':'Закрытие задачи'} · {request.canceled_at?'Отменён':approvalState[request.state]}</strong>
    {deadline&&!request.canceled_at&&<p>{request.state==='approved'?'Согласованный срок':'Запрошенный срок'} <b>{date(deadline,true)} МСК</b></p>}
   </>}
   {edit?.state==='pending'&&<p><b>Запрос на правку</b> · {name(edit.requesterId)??'Исполнитель'}</p>}
  </section>}
  {showResult&&<section className="task-workflow-card" data-active={result?.state==='review'}>
   <div className="task-workflow-heading"><ClipboardCheck size={16} aria-hidden="true"/><h3>Результат</h3>
    <button className="text-button" type="button" aria-label="Открыть результат" onClick={()=>open('result')}>Открыть <ArrowRight size={14}/></button>
   </div>
   {result?<>
    <strong>{submissionState[result.state]}</strong>
    <p className="task-workflow-date">{[name(result.author_id),date(result.submitted_at,true)+' МСК'].filter(Boolean).join(' · ')}</p>
    {result.result&&<p className="task-workflow-excerpt">{result.result}</p>}
    {result.remark&&<p className="task-workflow-excerpt"><b>Замечание</b> · {result.remark}</p>}
   </>:<p>{detail.bitrixLinked?'Результаты из Битрикс24':'Задача ожидает приёмки.'}</p>}
  </section>}
 </aside>;
}

export function TaskBranchReview({task,users,busy,act}:{task:Task;users:User[];busy:boolean;act:Act}){
 const [branch,setBranch]=useState('');
 const options=[...new Set(users.map(person=>person.branch_id).filter(id=>id&&id!==unassignedBranch))].sort((a,b)=>a.localeCompare(b,'ru'));
 return <form className="task-card-section" onSubmit={e=>{
  e.preventDefault();
  if(branch)void act('/tasks/'+encodeURIComponent(task.id)+'/branch',{branchId:branch,expectedVersion:task.version},'PUT','Филиал сохранён');
 }}>
  <label>Филиал требует сверки<select required value={branch} onChange={e=>setBranch(e.target.value)}>
   <option value="">Укажите филиал задачи</option>
   {options.map(id=><option key={id} value={id}>{id}</option>)}
  </select></label>
  <p className="muted">От филиала зависят доступ руководителя и маршрут новых согласований.</p>
  <button className="button secondary" disabled={busy||!branch}>Сохранить филиал</button>
 </form>;
}

export function TaskEditPanel({task,access,users,busy,act}:{task:Task;access:TaskEditAccess;users:User[];busy:boolean;act:Act}){
 const [reason,setReason]=useState(''),[comment,setComment]=useState('');
 const {request,canRequest,canDecide}=access;
 if(!request&&!canRequest)return null;
 const base='/tasks/'+encodeURIComponent(task.id)+'/edit-permissions';
 const labels={pending:'Ожидает решения',approved:'Разрешено одно сохранение',rejected:'Отклонён',used:'Использовано'};
 async function decide(decision:'approve'|'reject'){
  if(!request)return;
  if(await act(base+'/'+request.id+'/decision',{decision,comment},'POST',decision==='approve'?'Правка разрешена':'Запрос отклонён'))setComment('');
 }
 return <section className="task-card-section edit-permission-panel">
  <h3>Разрешение на редактирование</h3>
  {request&&<div className="edit-permission-summary">
   <strong>{labels[request.state]}</strong>
   <span>{users.find(person=>person.id===request.requesterId)?.name||'Исполнитель'}</span>
   <p>{request.reason}</p>
   {request.decisionComment&&<p className="muted">{request.decisionComment}</p>}
  </div>}
  {canDecide&&<>
   <label>Комментарий к решению<textarea value={comment} maxLength={4000} onChange={e=>setComment(e.target.value)}/></label>
   <div className="task-card-buttons"><button className="button primary" disabled={busy} onClick={()=>void decide('approve')}>Разрешить</button>
    <button className="button secondary" disabled={busy} onClick={()=>void decide('reject')}>Отклонить</button></div>
  </>}
  {canRequest&&<form onSubmit={async e=>{
   e.preventDefault();
   if(await act(base,{expectedVersion:task.version,reason},'POST','Запрос отправлен постановщику'))setReason('');
  }}>
   <label>Что нужно изменить<textarea value={reason} onChange={e=>setReason(e.target.value)} required minLength={5} maxLength={4000}/></label>
   <p className="muted">Постановщик получит запрос. Разрешение действует на одно сохранение текущей версии.</p>
   <div className="task-card-buttons"><button className="button primary" disabled={busy||reason.trim().length<5}>Отправить запрос</button></div>
  </form>}
 </section>;
}

const flag=(value:boolean|null)=>value===null?'Не указано':value?'Да':'Нет';
export function TaskCardFields({task,showPlanning,date}:{task:Task;showPlanning:boolean;date:(value:string|null,full?:boolean)=>string}){
 const source=Object.entries(task.source_fields??{}).filter(([key])=>showPlanning||!/план/iu.test(key));
 const {letter,sales}=taskApprovalPolicy(task);
 return <>
  <section className="task-card-section">
   <h3>Параметры</h3>
   <dl className="task-card-fields">
    <div><dt>Важная задача</dt><dd>{flag(task.important)}</dd></div>
    {(letter||sales)&&<div><dt>Перенос срока и закрытие</dt><dd>{letter==='П'?
     sales?'Постановщик → руководитель продаж':'Постановщик':sales?'Руководитель продаж':'Исполнитель'}{!letter&&' участвует в согласовании'}</dd></div>}
    {task.bitrix_id&&<div><dt>Приёмка результата постановщиком</dt><dd>{task.bitrix_task_control==null?'Флаг пока не получен':
     <label><input type="checkbox" aria-label="Приёмка результата постановщиком" checked={task.bitrix_task_control} disabled/> {task.bitrix_task_control?'Требуется по Битрикс24':'Выключена в Битрикс24'}</label>}
     {task.delegated_from_id&&task.bitrix_task_control===false&&<small>Поручение принимает руководитель.</small>}</dd></div>}
    <div><dt>Риск потери клиента</dt><dd>{flag(task.customer_risk)}</dd></div>
    <div><dt>Родительская задача</dt><dd>{task.parent_id?<TaskId number={task.parent_id}/>: 'Не указана'}</dd></div>
    <div><dt>Первоначальный крайний срок</dt><dd>{date(task.original_deadline,true)}</dd></div>
    {showPlanning&&<><div><dt>Плановое начало · МСК</dt><dd>{date(task.planned_start??null,true)}</dd></div>
     <div><dt>Плановое окончание · МСК</dt><dd>{date(task.planned_end,true)}</dd></div></>}
   </dl>
  </section>
  {!!task.custom_fields?.length&&<section className="task-card-section">
   <h3>Дополнительные поля</h3>
   <dl className="task-card-fields">{task.custom_fields.map(field=><div key={field.label}><dt>{field.label}</dt><dd>{field.value||'Не заполнено'}</dd></div>)}</dl>
  </section>}
  {source.length>0&&<details className="task-card-section source-fields"><summary>Исходные поля выгрузки</summary>
   <dl className="task-card-fields">{source.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value===null||value===''?'Не заполнено':String(value)}</dd></div>)}</dl>
  </details>}
  <TaskIntegration id={task.id} version={task.version}/>
 </>;
}
