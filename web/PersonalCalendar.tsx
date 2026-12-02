import {TaskId} from './TaskId.js';
import {useEffect,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {taskNumber} from '../shared/task-number.js';
import {moscowClock,type CalendarDeadline,type CalendarTask,type PersonalCalendarMonth,type StaffWorkDay,type TaskPersonalPlan} from '../shared/personal-calendar.js';
import {businessDay} from '../shared/queues.js';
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

export function PersonalTaskPlan({task,plan,busy,error,act,deadlineAction}:{task:Task;plan:TaskPersonalPlan;busy:boolean;error:string;act:Act;deadlineAction?:{label:string;run:()=>void}}){
 const [editing,setEditing]=useState(false),[submitted,setSubmitted]=useState(false);
 const [duration,setDuration]=useState(plan.durationMinutes?.toString()??'');
 const [nextStep,setNextStep]=useState(plan.nextStep??'');
 const [manual,setManual]=useState(false);
 const [value,setValue]=useState(plan.plannedAt?moscowClock(plan.plannedAt):'');
 const [steps,setSteps]=useState(()=>plan.steps??[]);
 const [split,setSplit]=useState(steps.length>0);
 const path='/tasks/'+encodeURIComponent(task.id)+'/personal-plan';
 const addStep=()=>{setSplit(true);setSteps(previous=>[...previous,{id:crypto.randomUUID(),title:'',durationMinutes:30,plannedAt:'',completedAt:null}]);};
 const missedDeadline=task.deadline&&Date.parse(task.deadline)<=Date.now();
 const showForm=task.status==='active'&&(plan.needsAcceptance||editing);
 return <section className={'task-card-section personal-task-plan'+(plan.needsAcceptance?' awaiting-acceptance':'')} aria-label="Мой план задачи">
  <h3><CalendarDays size={16}/> {plan.needsAcceptance?'Ознакомление с задачей':'Мой план'}</h3>
  {plan.plannedAt&&<p><strong>{planTime.format(new Date(plan.plannedAt))} МСК</strong>{plan.acceptedAt?' · ознакомление подтверждено':''}
   {!!plan.durationMinutes&&' · '+workTime(plan.durationMinutes)}</p>}
  {plan.nextStep&&!plan.steps?.length&&<p>Следующий шаг · <strong>{plan.nextStep}</strong></p>}
  {!!plan.steps?.length&&!showForm&&<ul className="calendar-task-list">{plan.steps.map(step=><li key={step.id}>
   <label className="calendar-step-check"><input type="checkbox" checked={!!step.completedAt} disabled={busy||task.status!=='active'}
    onChange={e=>{setSubmitted(true);void act(path+'/steps/'+step.id,{revision:plan.revision,done:e.target.checked},'PUT');}}/>
    <span>{step.title}<small>{planTime.format(new Date(step.plannedAt))} МСК · {workTime(step.durationMinutes)}</small></span>
   </label>
  </li>)}</ul>}
  {showForm&&<form onSubmit={async e=>{
   e.preventDefault();setSubmitted(true);
   const body={epoch:plan.epoch,revision:plan.revision,accept:plan.needsAcceptance,nextStep,
    ...(split?{steps:steps.map(({id,title,durationMinutes})=>({id,title,durationMinutes}))}:{durationMinutes:Number(duration)}),
    ...(!split&&manual&&value?{plannedAt:new Date(value+':00+03:00').toISOString()}:{}),
   };
   if(await act(path,body,'PUT',plan.needsAcceptance?'Ознакомление подтверждено, время внесено в календарь.':'План обновлён.'))setEditing(false);
  }}>
   <p className="muted">{plan.needsAcceptance?'Укажите длительность задачи или её шагов. Система подберёт свободное время до крайнего срока.':'Уточните длительность, шаги или время начала.'}</p>
   {missedDeadline&&<p className="calendar-warning">{plan.needsAcceptance?'Крайний срок прошёл. Готовую работу можно сдать в разделе «Результат».':'Крайний срок прошёл. Для сохранения нового плана согласуйте перенос срока.'}</p>}
   {!split&&<>
    <label>Длительность, мин<input type="number" min={5} max={540} required value={duration} onChange={e=>setDuration(e.target.value)}/></label>
    <label>Следующий шаг<input value={nextStep} maxLength={500} onChange={e=>setNextStep(e.target.value)}/></label>
    {!plan.needsAcceptance&&<label className="calendar-step-check"><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/> Указать время вручную</label>}
    {manual&&<label>Дата и время · МСК<input type="datetime-local" required value={value} onChange={e=>setValue(e.target.value)}/></label>}
   </>}
   {split&&steps.map((step,index)=><div className="calendar-plan-step" key={step.id}>
    <label>Шаг {index+1}<input required maxLength={200} value={step.title} readOnly={!!step.completedAt}
     onChange={e=>setSteps(steps.map(item=>item.id===step.id?{...item,title:e.target.value}:item))}/></label>
    <label>Минут<input type="number" min={5} max={540} required value={step.durationMinutes||''} readOnly={!!step.completedAt}
     onChange={e=>setSteps(steps.map(item=>item.id===step.id?{...item,durationMinutes:Number(e.target.value)}:item))}/></label>
    {!step.completedAt&&<button type="button" className="text-button" onClick={()=>{setSteps(steps.filter(item=>item.id!==step.id));if(steps.length===1)setSplit(false);}}>Убрать</button>}
   </div>)}
   <div className="calendar-actions">
    <button type="button" className="button secondary" disabled={busy||steps.length>=20} onClick={addStep}>{split?'Добавить шаг':'Разбить на шаги'}</button>
    <button type="submit" className="button primary" disabled={busy||!!missedDeadline}>{plan.needsAcceptance?'Ознакомиться и запланировать':'Сохранить план'}</button>
    {deadlineAction&&(missedDeadline||submitted&&error)&&<button type="button" className="button secondary" disabled={busy} onClick={deadlineAction.run}>{deadlineAction.label}</button>}
    {!plan.needsAcceptance&&<button type="button" className="button secondary" disabled={busy} onClick={()=>setEditing(false)}>Отмена</button>}
   </div>
  </form>}
  {task.status==='active'&&!showForm&&<button type="button" className="button secondary" disabled={busy} onClick={()=>{
   setSteps(plan.steps??[]);setSplit(!!plan.steps?.length);setDuration(plan.durationMinutes?.toString()??'');
   setNextStep(plan.nextStep??'');setValue(plan.plannedAt?moscowClock(plan.plannedAt):'');setSubmitted(false);setEditing(true);
  }}>{plan.plannedAt?'Изменить план':'Запланировать'}</button>}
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

export function PersonalCalendar({open,refreshKey}:{open?:(id:string)=>void;refreshKey?:string}){
 const [day,setDay]=useState(()=>businessDay(new Date()));
 const month=day.slice(0,7);
 const [loaded,setLoaded]=useState<{month:string;data:PersonalCalendarMonth}|null>(null);
 const [failure,setFailure]=useState<string|null>(null);
 const [attempt,setAttempt]=useState(0);
 const [bulk,setBulk]=useState(false),[selected,setSelected]=useState<string[]>([]);
 const [duration,setDuration]=useState(''),[bulkBusy,setBulkBusy]=useState(false);
 const [bulkFeedback,setBulkFeedback]=useState<string[]>([]);
 useEffect(()=>{
  let current=true;
  setFailure(null);
  api<PersonalCalendarMonth>('/personal-calendar?month='+month,'GET',undefined,{timeout:8000}).then(data=>{
   if(current)setLoaded({month,data});
  }).catch(error=>{if(current)setFailure(error.message);});
  return()=>{current=false};
 },[month,refreshKey,attempt]);
 const data=loaded?.month===month?loaded.data:null;
 const today=data?.today??businessDay(new Date());
 const first=dateOf(month+'-01'),year=first.getUTCFullYear(),m=first.getUTCMonth();
 const pad=(first.getUTCDay()+6)%7,days=new Date(Date.UTC(year,m+1,0)).getUTCDate();
 const iso=(n:number)=>month+'-'+String(n).padStart(2,'0');
 const scheduledByDay=new Map<string,CalendarTask[]>();
 for(const task of data?.scheduled??[]){
  const date=businessDay(task.plan.plannedAt!),previous=scheduledByDay.get(date)??[];
  previous.push(task);scheduledByDay.set(date,previous);
 }
 const deadlinesByDay=new Map<string,CalendarDeadline[]>();
 for(const task of data?.deadlines??[]){
  const date=businessDay(task.deadline!),previous=deadlinesByDay.get(date)??[];
  previous.push(task);deadlinesByDay.set(date,previous);
 }
 const shift=(delta:number)=>{
  const target=new Date(Date.UTC(year,m+delta,1)).toISOString().slice(0,7);
  setDay(target===today.slice(0,7)?today:target+'-01');
 };
 const taskLink=(task:CalendarDeadline)=><><TaskId number={taskNumber(task)}/> · {open?
  <button type="button" className="text-button" onClick={()=>open(task.id)}>{task.title}</button>:
  <a className="text-button" href={'/?view=tasks&scope=mine&full=1&task='+encodeURIComponent(task.id)}>{task.title}</a>}</>;
 return <section className="personal-calendar panel">
  <div className="panel-heading calendar-title">
   <div><h2>Мой календарь</h2><p>Личный план и крайние сроки · МСК</p></div>
   <button className="button secondary" type="button" onClick={()=>setDay(today)}>Сегодня</button>
  </div>
  {failure&&<div className="alert error" role="alert">{failure} <button className="text-button" onClick={()=>setAttempt(attempt+1)}>Повторить</button></div>}
  {data&&<section className="calendar-new">
   {data.awaiting.length>0&&<>
    <div className="calendar-actions"><h3>К ознакомлению · {data.awaiting.length}</h3>
     <button type="button" className="button secondary" disabled={bulkBusy} onClick={()=>{setBulk(!bulk);setSelected([]);setBulkFeedback([]);}}>{bulk?'Отменить выбор':'Массовое планирование'}</button></div>
    <ul>{data.awaiting.map(task=><li key={task.id}>
     {bulk&&<input type="checkbox" aria-label={'Выбрать '+task.title} checked={selected.includes(task.id)} disabled={bulkBusy}
      onChange={e=>setSelected(e.target.checked?[...selected,task.id]:selected.filter(id=>id!==task.id))}/>} {taskLink(task)}
     {task.deadline&&<small>Крайний срок {planTime.format(new Date(task.deadline))} МСК</small>}</li>)}</ul>
    {bulk&&<form className="calendar-actions" onSubmit={async e=>{
     e.preventDefault();setBulkBusy(true);setBulkFeedback([]);
     try {
      const result=await api<{results:Array<{id:string;plannedAt?:string|null;error?:string}>}>('/personal-calendar/bulk-plan','POST',{ids:selected,durationMinutes:Number(duration)});
      const succeeded=result.results.filter(item=>!item.error).length;
      setBulkFeedback(['Запланировано '+succeeded+' из '+result.results.length,...result.results.filter(item=>!!item.error)
       .map(item=>(data.awaiting.find(task=>task.id===item.id)?.title??item.id)+' · '+item.error)]);
      setSelected(result.results.filter(item=>!!item.error).map(item=>item.id));setAttempt(previous=>previous+1);
     }catch(error){setBulkFeedback([(error as Error).message]);}
     finally{setBulkBusy(false);}
    }}>
     <label>Минут на каждую задачу<input type="number" min={5} max={540} required value={duration} onChange={e=>setDuration(e.target.value)}/></label>
     <button type="submit" className="button primary" disabled={bulkBusy||!selected.length||selected.length>30}>Ознакомиться и запланировать · {selected.length}</button>
     {selected.length>30&&<p className="calendar-warning">Выберите до 30 задач за раз.</p>}
    </form>}
   </>}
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
      const due=deadlinesByDay.get(date)?.length??0;
      const worked=data?.work.some(w=>w.date===date&&w.minutes!==null);
      return <button key={date} type="button" className={date===day?'selected':''} aria-pressed={date===day}
       aria-current={date===today?'date':undefined} aria-label={dayTitle.format(dateOf(date))+(count?', в плане '+count:'')+(due?', крайних сроков '+due:'')} onClick={()=>setDay(date)}>
       <span>{i+1}</span>{(!!count||!!due)&&<span className="calendar-counts">{!!count&&<small title="В личном плане">{count}</small>}{!!due&&<small className="calendar-deadline-count" title="Крайние сроки">{due}</small>}</span>}{worked&&<i aria-hidden="true"/>}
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
    {data&&<h4>Личный план</h4>}
    {data&&!(scheduledByDay.get(day)?.length)&&<p className="muted">На этот день задач в плане пока нет.</p>}
    <ul className="calendar-task-list">{scheduledByDay.get(day)?.map(task=><li key={task.slotKey??task.id}>
     <time>{moscowClock(task.plan.plannedAt!).slice(11)}</time>
     <div>{taskLink(task)}
      {task.plan.nextStep&&<strong>{task.plan.nextStep}</strong>}
      <small>{task.status==='completed'?'Завершена':task.status==='review'?'Ждёт приёмки':
       task.deadline?'Крайний срок '+planTime.format(new Date(task.deadline))+' МСК':'Без крайнего срока'}</small></div>
    </li>)}</ul>
    {data&&<h4>Крайние сроки</h4>}
    {data&&!(deadlinesByDay.get(day)?.length)&&<p className="muted">На этот день крайних сроков нет.</p>}
    <ul className="calendar-task-list">{deadlinesByDay.get(day)?.map(task=><li key={task.id}>
     <time>{moscowClock(task.deadline!).slice(11)}</time><div>{taskLink(task)}
     {task.status==='review'&&<small>Ждёт приёмки</small>}</div>
    </li>)}</ul>
    {data?.canLogWork&&day<=today&&<WorkLog key={day} day={day} work={data.work.find(w=>w.date===day)} saved={entry=>{
     setLoaded(previous=>previous?.month===month?{month,data:{...previous.data,work:[...previous.data.work.filter(w=>w.date!==entry.date),entry]}}:previous);
    }}/>}
   </section>
  </div>
 </section>;
}
