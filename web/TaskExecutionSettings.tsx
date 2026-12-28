import {useState} from 'react';
import type {Approval,Task,TaskDetail,User} from '../shared/types.js';
import {isWorkingUser} from '../shared/work-user.js';
import {activeTaskApproval} from '../shared/actions.js';
import {moscowClock} from '../shared/personal-calendar.js';
import {approvalLetter} from '../shared/approval-policy.js';

type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;
type ReviewerSettings=NonNullable<TaskDetail['reviewerSettings']>;
type Person={id:string;name:string};

export function AdditionalReviewerPicker({people,ids,change,limit,disabled=false}:{
 people:Person[];ids:string[];change:(ids:string[])=>void;limit:number;disabled?:boolean;
}){
 const available=people.filter(person=>!ids.includes(person.id));
 if(!ids.length&&(!available.length||limit<=0))return null;
 return <fieldset className="task-reviewer-list">
  <legend>Дополнительные согласующие</legend>
  {ids.length>0&&<ol>{ids.map(id=><li key={id}>{people.find(person=>person.id===id)?.name??id}
   <button type="button" className="text-button" disabled={disabled} onClick={()=>change(ids.filter(other=>other!==id))}>Убрать</button>
  </li>)}</ol>}
  {available.length>0&&ids.length<limit&&<label>Добавить согласующего
   <select value="" disabled={disabled} onChange={event=>{const id=event.target.value;if(id)change([...ids,id]);}}>
    <option value="">Выберите сотрудника</option>{available.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
   </select>
  </label>}
 </fieldset>;
}

function ReviewerList({title,ids,people,editable,replace,change}:{title:string;ids:string[];people:ReviewerSettings['people'];editable:boolean;
 replace:boolean;change:(ids:string[])=>void}){
 const [person,setPerson]=useState('');
 const move=(index:number,delta:number)=>{
  const next=ids.slice();[next[index],next[index+delta]]=[next[index+delta],next[index]];change(next);
 };
 return <fieldset className="task-reviewer-list"><legend>{title}</legend>

  {!!ids.length&&<ol>{ids.map((id,index)=><li key={id}>{people.find(item=>item.id===id)?.name??id}
   {editable&&replace&&<div className="calendar-actions">
    <button className="text-button" type="button" disabled={!index} onClick={()=>move(index,-1)}>Выше</button>
    <button className="text-button" type="button" disabled={index===ids.length-1} onClick={()=>move(index,1)}>Ниже</button>
    <button className="text-button" type="button" onClick={()=>change(ids.filter(other=>other!==id))}>Убрать</button>
   </div>}
  </li>)}</ol>}
  {editable&&<div className="calendar-actions">
   <select aria-label={'Добавить · '+title} value={person} onChange={event=>setPerson(event.target.value)}>
    <option value="">Выберите сотрудника</option>
    {people.filter(item=>item.available&&!ids.includes(item.id)).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
   </select>
   <button type="button" className="button secondary" disabled={!person||ids.length>=8} onClick={()=>{change([...ids,person]);setPerson('');}}>Добавить</button>
  </div>}
 </fieldset>;
}

export function TaskReviewers({task,settings,act,busy}:{task:Task;settings:ReviewerSettings;act:Act;busy:boolean}){
 const [deadline,setDeadline]=useState(settings.deadline),[completion,setCompletion]=useState(settings.completion);
 const [assigned,setAssigned]=useState(settings.completionReviewerId??'');
 const changed=deadline.join()!==settings.deadline.join()||completion.join()!==settings.completion.join()||assigned!==(settings.completionReviewerId??'');
 return <section className="task-card-section">

  <form onSubmit={event=>{event.preventDefault();void act('/tasks/'+encodeURIComponent(task.id)+'/reviewers',{deadline,completion,
   ...(settings.canReplace?{completionReviewerId:assigned||null}:{}),revision:settings.revision},'PUT','Согласующие сохранены.');}}>
   {settings.canReplace&&settings.editable&&!approvalLetter(task)&&<label>Кто принимает вместо постановщика<select value={assigned} disabled={busy} onChange={event=>setAssigned(event.target.value)}>
    <option value="">Постановщик</option>{settings.people.filter(person=>person.available&&person.id!==task.creator_id&&person.id!==task.assignee_id&&!completion.includes(person.id))
     .map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
   </select></label>}
   <ReviewerList title="Перенос крайнего срока" ids={deadline} people={settings.people.filter(person=>person.id!==task.assignee_id||deadline.includes(person.id))} editable={settings.editable&&!busy} replace={!!settings.canReplace} change={setDeadline}/>
   <ReviewerList title="Приёмка задачи" ids={completion} people={settings.people.filter(person=>person.id!==task.creator_id&&person.id!==task.assignee_id&&person.id!==assigned||completion.includes(person.id))} editable={settings.editable&&!busy} replace={!!settings.canReplace} change={setCompletion}/>
   {settings.editable&&<button type="submit" className="button primary" disabled={!changed||busy}>Сохранить согласующих</button>}
  </form>
 </section>;
}

const inputDate=(value?:string|null)=>value?moscowClock(value).replace(' ','T').slice(0,16):'';
export function FixedTaskTime({task,editable,act,busy}:{task:Task;editable:boolean;act:Act;busy:boolean}){
 const [start,setStart]=useState(inputDate(task.fixed_start)),[end,setEnd]=useState(inputDate(task.fixed_end));
 if(!editable&&!task.fixed_start)return null;
 const save=(value:{start:string|null;end:string|null})=>act('/tasks/'+encodeURIComponent(task.id)+'/fixed-time',
  {...value,version:task.version,revision:task.fixed_revision??0},'PUT',value.start?'Время закреплено.':'Фиксация снята.');
 return <section className="task-card-section">
  <h3>Фиксированное время</h3>
  {task.fixed_start&&task.fixed_end&&<p><strong>{moscowClock(task.fixed_start).replace('T',' ')} — {moscowClock(task.fixed_end).slice(11)} МСК</strong></p>}
  {editable&&<details data-task-section="fixed-time"><summary>{task.fixed_start?'Изменить фиксированное время':'Закрепить время'}</summary>
   <form onSubmit={event=>{event.preventDefault();void save({start:start+':00+03:00',end:end+':00+03:00'});}}>
    <div className="calendar-actions">
     <label>Начало · МСК<input type="datetime-local" required value={start} onChange={event=>setStart(event.target.value)}/></label>
     <label>Конец · МСК<input type="datetime-local" required value={end} onChange={event=>setEnd(event.target.value)}/></label>
    </div>
    <div className="calendar-actions"><button className="button primary" type="submit" disabled={busy}>Сохранить время</button>
    {task.fixed_start&&<button className="button secondary" type="button" disabled={busy} onClick={()=>void save({start:null,end:null})}>Снять фиксацию</button>}</div>
   </form>
  </details>}
 </section>;
}

export function ReviewerReplacement({approval,detail,busy,act}:{approval:Approval;detail:TaskDetail;busy:boolean;act:Act}){
 const [userId,setUserId]=useState(''),[reason,setReason]=useState('');
 const replaceable=approval.route.flatMap((step,index)=>index>=approval.current_step&&!step.requiredByPolicy?[index]:[]);
 const [selected,setSelected]=useState<string[]>([]);
 const [action,setAction]=useState<'append'|'replace'>('append'),[targetStep,setTargetStep]=useState(replaceable[0]??approval.current_step);
 const people=detail.reviewerSettings?.people.filter(person=>person.available&&person.id!==approval.requester_id&&
  person.id!==detail.task.assignee_id&&!approval.route.some(step=>step.userId===person.id));
 if(!activeTaskApproval(detail.task,approval)||!people?.length)return null;
 const replaceLabel=detail.reviewerSettings?.canReplace?'Заменить согласующего':'Запросить замену';
 return <details className="task-card-section"><summary>Изменить маршрут согласования</summary>
  <form onSubmit={async event=>{
   event.preventDefault();
   if(await act('/approvals/'+approval.id+'/reviewer',{...(action==='append'?{userIds:selected}:{userId}),reason,revision:approval.action_revision,step:approval.current_step,
    action,targetStep},'PUT',action==='append'?'Дополнительные согласующие добавлены.':detail.reviewerSettings?.canReplace?'Согласующий заменён.':'Запрос замены отправлен.')){
    setUserId('');setSelected([]);setReason('');
   }
  }}>
   <label>Действие<select value={action} onChange={event=>setAction(event.target.value==='replace'?'replace':'append')}>
    <option value="append">Добавить согласующих</option>{replaceable.length>0&&<option value="replace">{replaceLabel}</option>}
   </select></label>
   {action==='replace'&&<label>Этап<select value={targetStep} onChange={event=>setTargetStep(Number(event.target.value))}>
    {replaceable.map(index=>{const step=approval.route[index];return <option key={index} value={index}>{index+1}. {detail.reviewerSettings?.people.find(person=>person.id===step.userId)?.name??step.label}</option>;})}
   </select></label>}
   {action==='append'?<AdditionalReviewerPicker people={people} ids={selected} change={setSelected} disabled={busy}
    limit={8-(approval.additional_reviewers??[]).length}/>:<label>Сотрудник<select required value={userId} onChange={event=>setUserId(event.target.value)}>
    <option value="">Выберите сотрудника</option>{people.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
   </select></label>}
   <label>Причина<textarea required minLength={5} maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
   <button className="button secondary" disabled={busy||(action==='append'?!selected.length:!userId||!replaceable.includes(targetStep))}>{action==='append'?'Добавить согласующих':replaceLabel}</button>
  </form>
 </details>;
}

export const lifecycleLabels={withdraw:'Отозвать сдачу',cancel:'Отменить задачу',reopen:'Открыть задачу повторно'} as const;
export type LifecycleAction=keyof typeof lifecycleLabels;
export function lifecycleActions(detail:TaskDetail,user:User){
 const {task,submissions,approvals}=detail;
 const submission=submissions.find(item=>item.state==='review');
 const approval=approvals.find(item=>activeTaskApproval(task,item));
 const manage=user.role==='admin'||isWorkingUser(user,task.creator_id);
 const actions:LifecycleAction[]=[];
 if(task.status==='review'&&submission&&!submission.automatic&&(user.role==='admin'||isWorkingUser(user,submission.author_id))&&
  (!approval||approval.type==='completion'&&!approval.cancel_task&&approval.current_step===0))actions.push('withdraw');
 if(manage)actions.push(task.status==='active'||task.status==='review'?'cancel':'reopen');
 return actions;
}
export function TaskLifecycle({detail,action,busy,error,act,close}:{detail:TaskDetail;action:LifecycleAction;busy:boolean;error:string;act:Act;close:()=>void}){
 const [reason,setReason]=useState('');
 const {task}=detail;
 return <div className="modal-backdrop">
  <form className="modal task-editor task-action-dialog" role="dialog" aria-modal="true" aria-label={lifecycleLabels[action]} onSubmit={async event=>{
   event.preventDefault();
   if(await act('/tasks/'+encodeURIComponent(task.id)+'/lifecycle',{action,reason,version:task.version},'POST',action==='cancel'?'Запрос на отмену обработан.':'Изменение сохранено.'))close();
  }}>
   <h2>{lifecycleLabels[action]}</h2>
   <label>Причина<textarea autoFocus required minLength={5} maxLength={2000} value={reason}
    placeholder={action==='reopen'?'Что нужно сделать и какой результат ожидается?':'Укажите причину'} onChange={event=>setReason(event.target.value)}/></label>
   {error&&<p role="alert" className="alert error">{error}</p>}
   <div className="calendar-actions">
    <button className="button primary" disabled={busy}>Подтвердить</button>
    <button type="button" className="button secondary" disabled={busy} onClick={close}>Назад</button>
   </div>
  </form>
 </div>;
}
