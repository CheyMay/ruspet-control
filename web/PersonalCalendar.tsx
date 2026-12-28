import type {ReactNode} from 'react';
import {DailyPlanFact} from './DailyPlanFact.js';
import {TaskBatchActions} from './TaskBatchActions.js';
import {TaskId} from './TaskId.js';
import {useEffect,useRef,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {taskNumber} from '../shared/task-number.js';
import {lastDeferralDay,moscowClock,type CalendarDeadline,type CalendarTask,type PersonalCalendarMonth,type StaffWorkDay,type TaskPersonalPlan} from '../shared/personal-calendar.js';
import {businessDay} from '../shared/queues.js';
import {delegatedDeadlineLimit,needsDelegationDeadlineReason} from '../shared/deadline-policy.js';
import type {Task} from '../shared/types.js';
import {api} from './api.js';
import './personal-calendar.css';

const dayTitle=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',weekday:'long',day:'numeric',month:'long'});
const monthTitle=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',month:'long',year:'numeric'});
const planTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'});
const workTime=(minutes:number)=>Math.floor(minutes/60)+' ч '+String(minutes%60).padStart(2,'0')+' мин';
const dateOf=(day:string)=>new Date(day+'T12:00:00+03:00');
const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;

export function PersonalTaskPlan({task,plan,busy,error,act,deadlineAction,immediate=false}:{task:Task;plan:TaskPersonalPlan;busy:boolean;error:string;act:Act;immediate?:boolean;deadlineAction?:{label:string;run:(plannedDay?:string)=>void}}){
 const today=businessDay(new Date());
 const [chooseDeadline,setChooseDeadline]=useState(false),[newDeadline,setNewDeadline]=useState('');
 const [deadlineReason,setDeadlineReason]=useState('');
 const base=plan.needsAcceptance?plan.delegatedDeadlineBase:null;
 const maxDeadline=base?delegatedDeadlineLimit(base):null;
 const moscowDeadline=(value:string)=>new Date(Date.parse(value)+10800000).toISOString().slice(0,16);
 const customDeadline=base&&chooseDeadline&&newDeadline?newDeadline+':00+03:00':null;
 const actualDeadline=customDeadline??task.deadline;
 const lastDay=actualDeadline?businessDay(actualDeadline):undefined;
 const fixedDay=task.fixed_start?businessDay(task.fixed_start):undefined;
 const expired=!!actualDeadline&&Date.parse(actualDeadline)<=Date.now()||!!task.fixed_end&&Date.parse(task.fixed_end)<=Date.now();
 const deadlineNeedsReason=!!base&&!!customDeadline&&needsDelegationDeadlineReason(base,customDeadline);
 const initialDay=fixedDay??(plan.plannedDay&&plan.plannedDay>=today&&(!lastDay||plan.plannedDay<=lastDay)?plan.plannedDay:plan.suggestedDay??today);
 const [editing,setEditing]=useState(false),[submitted,setSubmitted]=useState(false);
 const [value,setValue]=useState(initialDay),[defer,setDefer]=useState(false);
 const [reason,setReason]=useState(''),[reviewOn,setReviewOn]=useState(today);
 const limit=lastDeferralDay(plan.deferredFrom??today,task.deadline);
 const reviewDue=!!plan.reviewOn&&plan.reviewOn<=today;
 const path='/tasks/'+encodeURIComponent(task.id)+'/personal-plan';
 const chooseAfterExpiry=immediate&&!!deadlineAction&&!fixedDay;
 const showForm=task.status==='active'&&(plan.needsAcceptance||editing||immediate);
 const fixedTimePassed=!!task.fixed_end&&Date.parse(task.fixed_end)<=Date.now();
 const saveLabel=defer?'Сохранить проверку':fixedDay?(fixedTimePassed?'Взять в работу':'Подтвердить время'):
  expired||lastDay&&value>lastDay?'Запросить перенос':plan.needsAcceptance?'Запланировать':'Сохранить день';
 return <section className={'task-card-section personal-task-plan'+(plan.needsAcceptance?' awaiting-acceptance':'')} aria-label="Мой план задачи">
  <h3><CalendarDays size={16}/> {plan.needsAcceptance&&fixedDay?'Фиксированное время':'Мой план'}</h3>
  {plan.plannedDay&&!fixedDay&&<p><strong>{dayTitle.format(dateOf(plan.plannedDay))}</strong></p>}
  {task.status==='active'&&!fixedDay&&plan.plannedDay&&lastDay&&plan.plannedDay>lastDay&&
   <p className="calendar-warning">Запланированный день позже крайнего срока. Выберите новый день.</p>}
  {reviewDue&&task.status==='active'&&<p className="alert error" role="status">Пора вернуться к задаче. Выберите планируемый день работы или завершите её.</p>}
  {plan.planReason&&<p className="calendar-warning">{plan.planReason}{plan.reviewOn&&' Проверка '+dayTitle.format(dateOf(plan.reviewOn))+'.'}</p>}
  {plan.suggestedDay&&(!plan.plannedDay||immediate)&&!expired&&!fixedDay&&
   <p className="muted">{plan.suggestedByManager?'Предложенный день':'Рекомендуемый день'} · {dayTitle.format(dateOf(plan.suggestedDay))}</p>}
  {showForm&&<form onSubmit={async e=>{
   e.preventDefault();setSubmitted(true);
   if(!customDeadline&&!defer&&!fixedDay&&deadlineAction&&(lastDay&&value>lastDay||chooseAfterExpiry&&expired)){deadlineAction.run(value);return;}
   const body={epoch:plan.epoch,revision:plan.revision,accept:plan.needsAcceptance,
    ...(customDeadline?{delegatedDeadline:customDeadline,delegatedDeadlineReason:deadlineReason}:{}),
    ...(defer?{deferral:{reason,reviewOn}}:!expired?{plannedDay:fixedDay??value}:{})};
   const message=defer?'Причина и дата проверки сохранены.':fixedDay?(fixedTimePassed?'Задача взята в работу.':'Время подтверждено.'):'Планируемый день работы сохранён.';
   if(await act(path,body,'PUT',message))setEditing(false);
  }}>
   {!defer&&!fixedDay&&base&&maxDeadline&&Date.parse(maxDeadline)>Date.now()&&<>
    <label><input type="checkbox" checked={chooseDeadline} onChange={e=>{
     setChooseDeadline(e.target.checked);
     if(e.target.checked&&!newDeadline)setNewDeadline(moscowDeadline(task.deadline&&!expired?task.deadline:maxDeadline));
    }}/> Выбрать крайний срок поручения</label>
    {chooseDeadline&&<>
     <label>Крайний срок поручения · МСК<input type="datetime-local" value={newDeadline} required
      min={moscowDeadline(new Date().toISOString())} max={moscowDeadline(maxDeadline)} onChange={e=>setNewDeadline(e.target.value)}/></label>
     <small>При необходимости изменится срок основной задачи. Постановщику придёт уведомление.</small>
     {deadlineNeedsReason&&<label>Причина переноса больше чем на пять дней<textarea maxLength={1000} value={deadlineReason}
      required onChange={e=>setDeadlineReason(e.target.value)}/></label>}
    </>}
   </>}
   {defer?<><label>Почему пока нельзя выбрать день<textarea minLength={5} maxLength={500} required value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <label>День повторной проверки · до {dayTitle.format(dateOf(limit))}<input type="date" max={limit} min={today} required value={reviewOn} onChange={e=>setReviewOn(e.target.value)}/></label></>:expired&&!chooseAfterExpiry?<p className="calendar-warning">{fixedDay?'Фиксированная дата уже прошла.':'Крайний срок прошёл. Новый день можно выбрать после согласования переноса.'}</p>:fixedDay?<p>{planTime.format(new Date(task.fixed_start!))}{task.fixed_end&&' — '+planTime.format(new Date(task.fixed_end))} МСК</p>:
    <label>Планируемый день работы · МСК<input type="date" required min={today} max={deadlineAction&&!customDeadline?undefined:lastDay} value={value}
     onChange={e=>setValue(e.target.value)}/></label>}
   <div className="calendar-actions">
    {(defer||!expired||chooseAfterExpiry||fixedDay&&plan.needsAcceptance&&fixedTimePassed)&&<button type="submit" className="button primary" disabled={busy}>
     {saveLabel}</button>}
    {!customDeadline&&!fixedDay&&!expired&&!immediate&&(!reviewDue||!plan.deferredFrom)&&<button type="button" className="button secondary" disabled={busy} onClick={()=>setDefer(!defer)}>{defer?'Выбрать планируемый день работы':'Пока без плана'}</button>}
    {deadlineAction&&!chooseAfterExpiry&&(expired||submitted&&error)&&<button type="button" className="button secondary" disabled={busy} onClick={()=>deadlineAction.run()}>{deadlineAction.label}</button>}
    {!immediate&&!plan.needsAcceptance&&<button type="button" className="button secondary" disabled={busy} onClick={()=>setEditing(false)}>Отмена</button>}
   </div>
  </form>}
  {task.status==='active'&&!showForm&&!fixedDay&&<button type="button" className="button secondary" disabled={busy} onClick={()=>{
   setValue(initialDay);setSubmitted(false);setDefer(false);setEditing(true);
  }}>{plan.plannedDay?'Изменить день':'Запланировать'}</button>}
  {submitted&&error&&<p className="calendar-warning" role="alert">{error}</p>}
 </section>;
}

function WorkLog({day,work,saved}:{day:string;work?:StaffWorkDay;saved:(entry:StaffWorkDay)=>void}){
 const initial=work?.minutes;
 const [hours,setHours]=useState(initial==null?'':Math.floor(initial/60)+':'+String(initial%60).padStart(2,'0'));
 const [note,setNote]=useState(work?.note??''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
 return <form className="calendar-work-log" onSubmit={async e=>{
  e.preventDefault();setBusy(true);setFailed(false);setMessage('');
  const match=/^(\d{1,2}):([0-5]\d)$/.exec(hours.trim());
  const total=match?Number(match[1])*60+Number(match[2]):null;
  try{
   if(hours.trim()&&(!match||total!>1440))throw new Error('Укажите время в формате 7:30, максимум 24:00.');
   const result=await api<StaffWorkDay>('/personal-calendar/work/'+day,'PUT',{minutes:total,note,revision:work?.revision??0});
   saved(result);setMessage('Запись сохранена.');
  }catch(error){setFailed(true);setMessage((error as Error).message);}
  finally{setBusy(false);}
 }}>
  <h3>Отработанное время</h3>
  <label>Часы и минуты<input value={hours} onChange={e=>setHours(e.target.value)} placeholder="7:30" maxLength={5}/></label>
  <label>Что сделано<textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={2000} rows={2}/></label>
  <button type="submit" className="button secondary" disabled={busy}>Сохранить часы</button>
  {message&&<p className={failed?'calendar-warning':'muted'} role={failed?'alert':'status'}>{message}</p>}
 </form>;
}

export function PersonalCalendar({open,refreshKey,showFact=false,actions,changed,deadlineRequest,deadlineTime='18:00'}:{open?:(id:string)=>void;refreshKey?:string;showFact?:boolean;actions?:(id:string)=>ReactNode;changed?:()=>Promise<unknown>;deadlineRequest?:(id:string,day:string)=>void;deadlineTime?:string}){
 const [day,setDay]=useState(()=>{const date=new URLSearchParams(location.search).get('date');return date&&/^20\d{2}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(+dateOf(date))?date:businessDay(new Date());});
 const month=day.slice(0,7);
 const [loaded,setLoaded]=useState<{month:string;data:PersonalCalendarMonth}|null>(null);
 const [failure,setFailure]=useState<string|null>(null);
 const [attempt,setAttempt]=useState(0);
 const [bulk,setBulk]=useState(false),[selected,setSelected]=useState<string[]>([]);
 const [bulkDay,setBulkDay]=useState(day),[bulkBusy,setBulkBusy]=useState(false);
 const [bulkFeedback,setBulkFeedback]=useState<string[]>([]);
 const [extendedBatch,setExtendedBatch]=useState(false);
 const [addingReminder,setAddingReminder]=useState(false),[reminderBusy,setReminderBusy]=useState(false);
 const [reminderError,setReminderError]=useState('');
 const reminderDraft=useRef<{value:string;id:string}|null>(null);
 const planDate=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  let current=true;
  setFailure(null);
  api<PersonalCalendarMonth>('/personal-calendar?month='+month,'GET',undefined,{timeout:8000}).then(data=>{
   if(current)setLoaded({month,data});
  }).catch(error=>{if(current)setFailure(error.message);});
  return()=>{current=false};
 },[month,refreshKey,attempt]);
 const data=loaded?.month===month?loaded.data:null;
 const monthTasks=new Map([...data?.awaiting??[],...data?.scheduled??[],...data?.deadlines??[],...data?.fixed??[]].map(task=>[task.id,task]));
 const chosen=selected.flatMap(id=>{const task=monthTasks.get(id);return task?.version?[{...task,version:task.version}]:[];});
 const checkbox=(task:CalendarDeadline)=>bulk&&<input type="checkbox" aria-label={'Выбрать '+task.title} checked={selected.includes(task.id)}
  disabled={bulkBusy||selected.length>=30&&!selected.includes(task.id)} onChange={event=>setSelected(current=>event.target.checked?[...current,task.id]:current.filter(id=>id!==task.id))}/>;
 const today=data?.today??businessDay(new Date());
 const first=dateOf(month+'-01'),year=first.getUTCFullYear(),m=first.getUTCMonth();
 const pad=(first.getUTCDay()+6)%7,days=new Date(Date.UTC(year,m+1,0)).getUTCDate();
 const iso=(n:number)=>month+'-'+String(n).padStart(2,'0');
 const scheduledByDay=new Map<string,CalendarTask[]>();
 for(const task of data?.scheduled??[]){
  const date=task.plan.plannedDay!,previous=scheduledByDay.get(date)??[];
  previous.push(task);scheduledByDay.set(date,previous);
 }
 const deadlinesByDay=new Map<string,CalendarDeadline[]>();
 for(const task of data?.deadlines??[]){
  const date=businessDay(task.deadline!),previous=deadlinesByDay.get(date)??[];
  previous.push(task);deadlinesByDay.set(date,previous);
 }
 const scheduled=scheduledByDay.get(day)??[];
 const deadlines=deadlinesByDay.get(day)??[];
 const separateDeadlines=deadlines.filter(task=>!scheduled.some(plan=>plan.id===task.id));
 const shift=(delta:number)=>{
  const target=new Date(Date.UTC(year,m+delta,1)).toISOString().slice(0,7);
  setDay(target===today.slice(0,7)?today:target+'-01');
 };
 const taskLink=(task:CalendarDeadline)=><><TaskId number={taskNumber(task)}/> {open?
  <button type="button" className="text-button" onClick={()=>open(task.id)}>{task.title}</button>:
  <a className="text-button" href={'/?view=tasks&scope=mine&full=1&task='+encodeURIComponent(task.id)}>{task.title}</a>}</>;
 return <section className="personal-calendar panel">
  <div className="panel-heading calendar-title">
   <div><h2>Мой календарь</h2><p>{data?[
    'В плане · '+data.scheduled.filter(task=>task.status==='active').length,
    'Фиксированное время · '+(data.fixed?.length??0),'Крайние сроки · '+(data.deadlines?.length??0),
   ].join('   /   '):'Планируемые дни работы, фиксированное время и крайние сроки · МСК'}</p></div>
   <div className="calendar-header-actions">
    <button className="button secondary" type="button" onClick={()=>setDay(today)}>Сегодня</button>
    {data&&<details className="calendar-menu task-card-more">
     <summary className="button secondary" aria-label="Действия в календаре">≡</summary>
     <div className="task-card-more-actions">
      <button type="button" onClick={event=>{
      event.currentTarget.closest('details')?.removeAttribute('open');setReminderError('');setAddingReminder(true);
      }}>Добавить напоминание</button>
      {(bulk||monthTasks.size>0)&&<button type="button" disabled={bulkBusy} onClick={event=>{
      event.currentTarget.closest('details')?.removeAttribute('open');
      setBulk(!bulk);setExtendedBatch(false);setSelected([]);setBulkDay(day<today?today:day);setBulkFeedback([]);
     }}>{bulk?'Отменить выбор':'Массовые действия'}</button>}</div>
    </details>}
   </div>
  </div>
  {addingReminder&&<form className="calendar-actions" onSubmit={async event=>{
   event.preventDefault();
   const fields=new FormData(event.currentTarget);
   const dueAt=String(fields.get('dueAt'));
   const title=String(fields.get('title')).trim();
   const value=JSON.stringify([title,dueAt]);
   if(reminderDraft.current?.value!==value)reminderDraft.current={value,id:crypto.randomUUID()};
   setReminderBusy(true);setReminderError('');
   try{
    await api('/personal-calendar/reminders','POST',{id:reminderDraft.current.id,title,dueAt:dueAt+':00+03:00'});
    reminderDraft.current=null;
    setAddingReminder(false);setDay(dueAt.slice(0,10));setAttempt(previous=>previous+1);
   }catch(error){setReminderError((error as Error).message);}
   finally{setReminderBusy(false);}
  }}>
   <label>О чём напомнить<input name="title" autoFocus required minLength={2} maxLength={400}/></label>
   <label>Дата и время · МСК<input name="dueAt" type="datetime-local" required defaultValue={(day<today?today:day)+'T18:00'}/></label>
   <button className="button primary" disabled={reminderBusy}>Сохранить</button>
   <button className="button secondary" type="button" disabled={reminderBusy} onClick={()=>setAddingReminder(false)}>Отмена</button>
  </form>}
  {reminderError&&<p role="alert" className="alert error">{reminderError}</p>}
  {failure&&<div className="alert error" role="alert">{failure} <button className="text-button" onClick={()=>setAttempt(attempt+1)}>Повторить</button></div>}
  {data&&(data.awaiting.length>0||bulk||bulkFeedback.length>0)&&<section className="calendar-new">
   {data.awaiting.length>0&&<>
    <div className="calendar-actions"><h3>Новые задачи · {data.awaiting.length}</h3></div>
    <ul>{data.awaiting.map(task=><li key={task.id}>
     {checkbox(task)} {taskLink(task)}
     {task.deadline&&<small>Крайний срок {planTime.format(new Date(task.deadline))} МСК</small>}</li>)}</ul>
   </>}
    {bulk&&<form className="calendar-actions" onSubmit={async e=>{
     e.preventDefault();
     if(!selected.length||selected.length>30||bulkBusy)return;
     setBulkBusy(true);setBulkFeedback([]);
     try {
      const row=selected.length===1?monthTasks.get(selected[0]):undefined;
      if(row?.deadline&&deadlineRequest&&(businessDay(row.deadline)<bulkDay||Date.parse(row.deadline)<=Date.now())){
       deadlineRequest(row.id,bulkDay);return;
      }
      const result=await api<{results:Array<{id:string;plannedDay?:string|null;error?:string}>}>('/personal-calendar/bulk-plan','POST',{ids:selected,plannedDay:bulkDay,reschedule:true});
      const succeeded=result.results.filter(item=>!item.error).length;
      setBulkFeedback(['Запланировано '+succeeded+' из '+result.results.length,...result.results.filter(item=>!!item.error)
       .map(item=>(monthTasks.get(item.id)?.title??item.id)+' · '+item.error)]);
      if(succeeded)setDay(bulkDay);
      setSelected(result.results.filter(item=>!!item.error).map(item=>item.id));setAttempt(previous=>previous+1);
      await changed?.();
     }catch(error){setBulkFeedback([(error as Error).message]);}
     finally{setBulkBusy(false);}
    }}>
     {selected.length>0&&<>
      <label>Планируемый день работы · МСК<input ref={planDate} type="date" min={today} required value={bulkDay} onChange={e=>setBulkDay(e.target.value)}/></label>
      <button type="submit" className="button primary" disabled={bulkBusy}>Сохранить день · {selected.length}</button>
      {selected.some(id=>data.awaiting.some(t=>t.id===id))&&<small>Вы подтвердите ознакомление с выбранными новыми задачами.</small>}
     </>}
     <button type="button" className="button secondary" disabled={bulkBusy||!selected.length||selected.length>30} onClick={async()=>{
      setBulkBusy(true);setBulkFeedback([]);
      try{
       const {results}=await api<{results:{id:string;state?:string;error?:string}[]}>('/personal-calendar/bulk-complete','POST',selected);
       const failures=results.filter(item=>item.error);
       setBulkFeedback([
        'Завершено · '+results.filter(item=>item.state==='completed').length,
        'Передано на приёмку · '+results.filter(item=>item.state==='review').length,
        ...failures.map(item=>(monthTasks.get(item.id)?.title??item.id)+' · '+item.error)
       ]);
       setSelected(failures.map(item=>item.id));setAttempt(previous=>previous+1);
       await changed?.();
      }catch(error){setBulkFeedback([(error as Error).message]);}
      finally{setBulkBusy(false);}
     }}>Завершить или сдать · {selected.length}</button>
     {!extendedBatch&&<button type="button" className="button secondary" disabled={!chosen.length||bulkBusy}
      onClick={()=>setExtendedBatch(true)}>Срок и участники</button>}
     {selected.length>30&&<p className="calendar-warning">Выберите до 30 задач за раз.</p>}
    </form>}
   {bulk&&extendedBatch&&<TaskBatchActions tasks={chosen} deadlineTime={deadlineTime} close={()=>setExtendedBatch(false)}
    applied={async failed=>{setSelected(failed);setAttempt(previous=>previous+1);await changed?.();}}/>}
   {!!bulkFeedback.length&&<ul aria-live="polite">{bulkFeedback.map((line,index)=><li key={index}>{line}</li>)}</ul>}
  </section>}
  <div className="personal-calendar-grid">
   <section className="calendar-month" aria-label="Даты месяца">
    <div className="calendar-actions calendar-month-nav">
     <button className="icon-button" type="button" aria-label="Предыдущий месяц" onClick={()=>shift(-1)}><ChevronLeft size={20}/></button>
     <strong>{monthTitle.format(first)}</strong>
     <button className="icon-button" type="button" aria-label="Следующий месяц" onClick={()=>shift(1)}><ChevronRight size={20}/></button>
    </div>
    <div className="calendar-days">
     {weekdays.map(w=><small key={w}>{w}</small>)}
     {Array.from({length:pad},(_,i)=><span key={'pad'+i}/>)}
     {Array.from({length:days},(_,i)=>{
      const date=iso(i+1),count=scheduledByDay.get(date)?.length??0;
      const fixed=data?.fixed?.filter(task=>businessDay(task.start)===date).length??0;
      const due=deadlinesByDay.get(date)?.length??0;
      const both=scheduledByDay.get(date)?.filter(task=>task.deadline&&businessDay(task.deadline)===date).length??0;
      const worked=data?.work.some(w=>w.date===date&&w.minutes!==null);
      return <button key={date} type="button" className={date===day?'selected':''} aria-pressed={date===day}
       aria-current={date===today?'date':undefined} aria-label={dayTitle.format(dateOf(date))+(count?', в плане '+count:'')+(due?', крайних сроков '+due:'')+(fixed?', фиксированных задач '+fixed:'')} onClick={()=>setDay(date)}>
       <span>{i+1}</span>{(!!count||!!due||!!fixed)&&<span className="calendar-counts">{!!count&&<small className="calendar-plan-count" title="Планируемый день работы">П {count}</small>}{!!due&&<small className="calendar-deadline-count" title="Крайние сроки">С {due}</small>}{!!both&&<small className="calendar-both-count" title="Планируемый день работы совпадает с крайним сроком">П+С {both}</small>}{!!fixed&&<small title="Фиксированные задачи">{fixed} ⏱</small>}</span>}{worked&&<i aria-hidden="true"/>}
      </button>;
     })}
    </div>
    {data?.canLogWork&&<div className="calendar-actions calendar-month-total"><span>За месяц · {workTime(data.work.reduce((sum,w)=>sum+(w.minutes??0),0))}</span>
     <a className="text-button" href={'/api/personal-calendar/work.csv?month='+month}>Скачать CSV</a>
    </div>}
   </section>
   <section className="calendar-day" aria-label="План на день">
    <h3>{dayTitle.format(dateOf(day))}</h3>
    {!data&&!failure&&<p role="status" className="muted">Загружаем календарь…</p>}
    {!!data?.fixed?.some(task=>businessDay(task.start)===day)&&<><h4>Фиксированное время</h4>
     <ul className="calendar-task-list">{data.fixed.filter(task=>businessDay(task.start)===day).map(task=><li className="calendar-task-row" key={task.id}>
      <div>{checkbox(task)} <time>{moscowClock(task.start).slice(11)}–{moscowClock(task.end).slice(11)}</time> {taskLink(task)}</div>
      <div className="calendar-entry-actions">{actions?.(task.id)}</div>
     </li>)}</ul></>}
    {data&&<h4>Личный план</h4>}
    {data&&!scheduled.length&&<p className="muted">На этот день задач в плане пока нет.</p>}
    <ul className="calendar-task-list">{scheduled.map(task=><li key={task.id}
     className={'calendar-task-row '+(task.deadline&&businessDay(task.deadline)===day?'calendar-entry-both':'calendar-entry-plan')}>
     <div>{!task.plan.needsAcceptance&&checkbox(task)} {taskLink(task)}
      <small>{task.deadline?(businessDay(task.deadline)===day?'План и крайний срок · ':'Крайний срок ')+planTime.format(new Date(task.deadline))+' МСК':'Без крайнего срока'}</small>
     </div>
     <div className="calendar-entry-actions">
      {open&&!task.plan.needsAcceptance&&<button type="button" className="button secondary" disabled={bulkBusy}
       title="Перенести планируемый день работы" onClick={()=>{
        setBulk(true);setSelected([task.id]);setBulkDay(day<today?today:day);setBulkFeedback([]);
        requestAnimationFrame(()=>planDate.current?.focus());
       }}>Перенести план</button>}
      {actions?.(task.id)}
     </div>
    </li>)}</ul>
    {data&&(!deadlines.length||separateDeadlines.length>0)&&<h4>Крайние сроки</h4>}
    {data&&!deadlines.length&&<p className="muted">На этот день крайних сроков нет.</p>}
    <ul className="calendar-task-list calendar-deadline-list">{separateDeadlines.map(task=><li key={task.id} className="calendar-task-row">
     <div>{checkbox(task)} <time>{moscowClock(task.deadline!).slice(11)}</time> {taskLink(task)}</div>
     <div className="calendar-entry-actions">{actions?.(task.id)}</div>
    </li>)}</ul>
    {showFact&&data&&day<=today&&<><h4>План–факт</h4>
     <DailyPlanFact day={day} refreshKey={refreshKey+':'+attempt} open={open}/>
    </>}
    {!!data?.reminders?.some(reminder=>businessDay(reminder.dueAt)===day)&&<>
     <h4>Личные напоминания</h4>
     <ul className="calendar-task-list">{data.reminders.filter(reminder=>businessDay(reminder.dueAt)===day).map(reminder=><li key={reminder.id}>
      <time dateTime={reminder.dueAt}>{moscowClock(reminder.dueAt).slice(11)}</time><div>{reminder.title}
       <div><button type="button" className="text-button" disabled={reminderBusy} onClick={async()=>{
        setReminderBusy(true);setReminderError('');
        try{await api('/personal-calendar/reminders/'+reminder.id,'DELETE');setAttempt(previous=>previous+1);}
        catch(error){setReminderError((error as Error).message);}
        finally{setReminderBusy(false);}
       }}>Убрать напоминание</button></div>
      </div>
     </li>)}</ul>
    </>}
    {data?.canLogWork&&day<=today&&<WorkLog key={day} day={day} work={data.work.find(w=>w.date===day)} saved={entry=>{
     setLoaded(previous=>previous?.month===month?{month,data:{...previous.data,work:[...previous.data.work.filter(w=>w.date!==entry.date),entry]}}:previous);
    }}/>}
   </section>
  </div>
 </section>;
}
