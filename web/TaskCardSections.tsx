import {useState,type ReactNode} from 'react';
import {ChevronRight,GitPullRequest} from 'lucide-react';
import {ResultFileLinks} from './TaskWorkflow.js';
import {activeTaskApproval} from '../shared/actions.js';
import {taskApprovalPolicy} from '../shared/approval-policy.js';
import type {Submission,Task,TaskDetail,User} from '../shared/types.js';
import type {TaskEditAccess} from '../shared/task-edit.js';
import {unassignedBranch} from '../shared/branches.js';

type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;

export function taskCardPage(section:string){
 switch(section){
  case 'decisions':case 'approvals':case 'result':case 'result-review':case 'edit-approval':return 'decisions';
  case 'discussion':return 'discussion';
  case 'history':return 'history';
  case 'details':case 'fixed-time':case 'links':case 'delegate':case 'fields':case 'exchange':case 'branch-notice':return 'details';
  default:return 'info';
 }
}

export function TaskDecisionSummary({title,summary,open}:{title:string;summary?:string|null;open?:()=>void}){
 const content=<>
  <GitPullRequest size={17} aria-hidden="true"/>
  <span><strong>{title}</strong>{summary&&<small>{summary}</small>}</span>
  {open&&<ChevronRight size={17} aria-hidden="true"/>}
 </>;
 return open?<button type="button" className="task-decision-link" onClick={open}>{content}</button>:
  <div className="task-decision-link">{content}</div>;
}

export function TaskCardDisclosure({section,label,children,initiallyOpen=false}:{section?:string;label:ReactNode;children:ReactNode;initiallyOpen?:boolean}){
 const [open,setOpen]=useState(initiallyOpen);
 return <details className="card-disclosure" data-task-section={section} open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{label}</summary>
  {open&&<div className="card-disclosure-content">{children}</div>}
 </details>;
}

export const submissionState={review:'Ожидает приёмки',returned:'Возвращена на доработку',accepted:'Принята',withdrawn:'Отозвана',recorded:'Промежуточный результат'} as const;
export function TaskSubmissionRecord({submission,name,date,remarkFirst=false}:{
 submission:Submission;remarkFirst?:boolean;name:(id:string)=>string|undefined;date:(value:string|null,full?:boolean)=>string;
}){
 const title=submission.restored_from?'Приёмка восстановлена после отмены':
  submission.automatic?'Сдача после приёмки поручений':submission.state==='recorded'?'Результат №'+submission.round:'Сдача №'+submission.round;
 const remark=submission.remark&&<blockquote>
  <strong>{submission.reviewer_id?name(submission.reviewer_id)??'Замечание':'Замечание'}</strong>
  {submission.remark}
 </blockquote>;
 return <article className="task-submission" data-state={submission.state}>
  <strong>{title} · {submissionState[submission.state]}</strong>
  <small>{[name(submission.author_id),date(submission.submitted_at,true)+' МСК'].filter(Boolean).join(' · ')}</small>
  {remarkFirst&&remark}
  {submission.result&&<p>{submission.result}</p>}
  <ResultFileLinks taskId={submission.task_id} files={submission.files}/>
  {!remarkFirst&&remark}
 </article>;
}
const completionResultState={pending:'review',approved:'accepted',rejected:'returned',stale:null} as const;
type ResultPreview=Pick<Submission,'author_id'|'submitted_at'|'state'|'result'|'remark'>;

export function approvalResult(detail:TaskDetail):ResultPreview|undefined{
 const submission=detail.submissions.find(item=>item.state!=='recorded');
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
export function TaskCardFields({task,showPlanning,date,facts}:{task:Task;showPlanning:boolean;date:(value:string|null,full?:boolean)=>string;facts?:ReactNode}){
 const source=Object.entries(task.source_fields??{}).filter(([key])=>showPlanning||!/план/iu.test(key));
 const {letter,sales}=taskApprovalPolicy(task);
 return <>
  <section className="task-card-section">
   <dl className="task-card-fields">
    {facts}
    <div><dt>Важная задача</dt><dd>{flag(task.important)}</dd></div>
    {(letter||sales)&&<div><dt>Перенос срока и закрытие</dt><dd>{letter==='П'?
     sales?'Постановщик → руководитель продаж':'Постановщик':sales?'Руководитель продаж':'Исполнитель'}{!letter&&' участвует в согласовании'}</dd></div>}
    {task.bitrix_id&&<div><dt>Приёмка результата постановщиком</dt><dd>{task.bitrix_task_control==null?'Флаг пока не получен':
     <label><input type="checkbox" aria-label="Приёмка результата постановщиком" checked={task.bitrix_task_control} disabled/> {task.bitrix_task_control?'Требуется по Битрикс24':'Выключена в Битрикс24'}</label>}
     {task.delegated_from_id&&task.bitrix_task_control===false&&<small>Поручение принимает руководитель.</small>}</dd></div>}
    <div><dt>Риск потери клиента</dt><dd>{flag(task.customer_risk)}</dd></div>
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
 </>;
}
