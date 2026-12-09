import {useState} from 'react';
import type {Approval,Task,TaskDetail,User} from '../shared/types.js';
import {isWorkingUser} from '../shared/work-user.js';
import {activeTaskApproval} from '../shared/actions.js';
import {moscowClock} from '../shared/personal-calendar.js';

type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;
type ReviewerSettings=NonNullable<TaskDetail['reviewerSettings']>;

function ReviewerList({title,ids,people,editable,change}:{title:string;ids:string[];people:ReviewerSettings['people'];editable:boolean;change:(ids:string[])=>void}){
 const [person,setPerson]=useState('');
 const move=(index:number,delta:number)=>{
  const next=ids.slice();[next[index],next[index+delta]]=[next[index+delta],next[index]];change(next);
 };
 return <fieldset className="task-reviewer-list"><legend>{title}</legend>
  {!ids.length&&<p className="muted">Дополнительных согласующих нет.</p>}
  {!!ids.length&&<ol>{ids.map((id,index)=><li key={id}>{people.find(item=>item.id===id)?.name??id}
   {editable&&<div className="calendar-actions">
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
 const changed=deadline.join()!==settings.deadline.join()||completion.join()!==settings.completion.join();
 return <section className="task-card-section">
  <h3>Дополнительные согласующие</h3>
  <p className="muted">Для следующих запросов по этой задаче. Действующие согласования сохраняют свои этапы.</p>
  <form onSubmit={event=>{event.preventDefault();void act('/tasks/'+encodeURIComponent(task.id)+'/reviewers',{deadline,completion,revision:settings.revision},'PUT','Согласующие сохранены.');}}>
   <ReviewerList title="Перенос крайнего срока" ids={deadline} people={settings.people} editable={settings.editable&&!busy} change={setDeadline}/>
   <ReviewerList title="Приёмка результата" ids={completion} people={settings.people.filter(person=>person.id!==task.creator_id&&person.id!==task.assignee_id||completion.includes(person.id))} editable={settings.editable&&!busy} change={setCompletion}/>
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
  {editable&&<details><summary>{task.fixed_start?'Изменить фиксированное время':'Закрепить время'}</summary>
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
 const people=detail.reviewerSettings?.people.filter(person=>person.available&&person.id!==approval.requester_id&&
  person.id!==detail.task.assignee_id&&!approval.route.some(step=>step.userId===person.id));
 if(!activeTaskApproval(detail.task,approval)||!people?.length)return null;
 return <details className="task-card-section"><summary>Заменить согласующего на текущем этапе</summary>
  <form onSubmit={async event=>{
   event.preventDefault();
   if(await act('/approvals/'+approval.id+'/reviewer',{userId,reason,revision:approval.action_revision,step:approval.current_step},'PUT','Согласующий заменён.')){
    setUserId('');setReason('');
   }
  }}>
   <label>Кому передать<select required value={userId} onChange={event=>setUserId(event.target.value)}>
    <option value="">Выберите сотрудника</option>{people.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
   </select></label>
   <label>Причина замены<textarea required minLength={5} maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
   <button className="button secondary" disabled={busy||!userId}>Передать этап</button>
  </form>
 </details>;
}

const lifecycleLabels={withdraw:'Отозвать сдачу',cancel:'Отменить задачу',reopen:'Открыть задачу повторно'} as const;
export function TaskLifecycle({detail,user,busy,act}:{detail:TaskDetail;user:User;busy:boolean;act:Act}){
 const [action,setAction]=useState<keyof typeof lifecycleLabels|null>(null),[reason,setReason]=useState('');
 const {task,submissions,approvals}=detail;
 const submission=submissions.find(item=>item.state==='review');
 const approval=approvals.find(item=>activeTaskApproval(task,item));
 const manage=user.role==='admin'||isWorkingUser(user,task.creator_id);
 const actions:(keyof typeof lifecycleLabels)[]=[];
 if(task.status==='review'&&submission&&!submission.automatic&&(user.role==='admin'||isWorkingUser(user,submission.author_id))&&
  (!approval||approval.type==='completion'&&approval.current_step===0))actions.push('withdraw');
 if(manage)actions.push(task.status==='active'||task.status==='review'?'cancel':'reopen');
 if(!actions.length)return null;
 return <div className="calendar-actions">
  {actions.map(item=><button type="button" className="text-button" key={item} disabled={busy}
   onClick={()=>{setAction(item);setReason('');}}>{lifecycleLabels[item]}</button>)}
  {action&&actions.includes(action)&&<form onSubmit={async event=>{
   event.preventDefault();
   if(await act('/tasks/'+encodeURIComponent(task.id)+'/lifecycle',{action,reason,version:task.version},'POST','Изменение сохранено.'))setAction(null);
  }}>
   <label>{lifecycleLabels[action]}<textarea required minLength={5} maxLength={2000} value={reason}
    placeholder={action==='reopen'?'Что нужно сделать и какой результат ожидается?':'Укажите причину'} onChange={event=>setReason(event.target.value)}/></label>
   <button className="button primary" disabled={busy}>Подтвердить</button>
   <button type="button" className="button secondary" disabled={busy} onClick={()=>setAction(null)}>Назад</button>
  </form>}
 </div>;
}
