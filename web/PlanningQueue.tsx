import {useEffect,useState} from 'react';
import {api} from './api.js';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {businessDay} from '../shared/queues.js';
import {planningQueueLabels,type CalendarTask,type PlanningQueues} from '../shared/personal-calendar.js';

type Bucket=keyof PlanningQueues;
const empty:PlanningQueues={unplanned:[],overdue:[],today:[]};

export function PlanningQueue({queues,loadError,retry,compact=false,open,deadline,changed,review,initial='unplanned'}:{
 queues?:PlanningQueues;loadError?:string;retry:()=>void;compact?:boolean;open:(id:string)=>void;deadline:(id:string,day:string)=>void;changed:()=>void;
 review:(bucket:Bucket)=>void;initial?:Bucket;
}){
 const [queue,setQueue]=useState<PlanningQueues>(queues??empty),[bucket,setBucket]=useState<Bucket>(initial);
 const [multi,setMulti]=useState(false),[selected,setSelected]=useState<string[]>([]);
 const today=businessDay(new Date());
 const [day,setDay]=useState(today),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [blocked,setBlocked]=useState<CalendarTask[]>([]);
 function pick(value:Bucket){
  setBucket(value);setSelected([]);setMessage('');setBlocked([]);
 }
 useEffect(()=>{pick(initial);},[initial]);
 useEffect(()=>{if(queues)setQueue(queues);},[queues]);
 const due=queue.unplanned.filter(t=>t.plan.reviewOn&&t.plan.reviewOn<=today);
 const rows=queue[bucket],chosen=rows.filter(task=>selected.includes(task.id));
 const pastDeadline=(task:CalendarTask)=>!!task.deadline&&(day>businessDay(task.deadline)||Date.parse(task.deadline)<=Date.now());
 async function save(){
  const invalid=chosen.filter(pastDeadline);
  setBlocked(invalid);
  const timeAllowed=chosen.filter(task=>!pastDeadline(task));
  if(!timeAllowed.length){
   setMessage('Для выбранных задач нужен перенос крайнего срока.');return;
  }
  setBusy(true);setMessage('');
  try{
   const response=await api<{results:{id:string;error?:string}[]}>('/personal-calendar/bulk-plan','POST',
    {ids:timeAllowed.map(task=>task.id),plannedDay:day,reschedule:bucket!=='unplanned'});
   const done=new Set(response.results.filter(result=>!result.error).map(result=>result.id));
   const errors=response.results.filter(result=>result.error).map(result=>chosen.find(task=>task.id===result.id)?.title+' · '+result.error);
   setQueue(previous=>({...previous,[bucket]:previous[bucket].filter(task=>!done.has(task.id))}));
   setSelected(previous=>previous.filter(id=>!done.has(id)));
   setMessage(['Сохранено '+done.size+' из '+chosen.length+'.',...errors].join(' '));
   if(done.size)changed();
  }catch(e){setMessage(e instanceof Error?e.message:'Планируемый день работы не сохранён.');}
  finally{setBusy(false);}
 }
 if(compact&&!Object.values(queue).some(tasks=>tasks.length)&&!message&&!loadError)return null;
 const link=(task:CalendarTask)=><button type="button" className="text-button" onClick={()=>open(task.id)}>{task.title}</button>;
 return <section className="panel personal-task-plan planning-queue" aria-label="Очередь планирования">
  <div className="panel-heading"><h2>Планирование задач</h2>
   {!compact&&Object.values(queue).some(tasks=>tasks.length>0)&&<button type="button" className="button secondary" disabled={busy}
    onClick={()=>{setMulti(!multi);pick(bucket);}}>
    {multi?'Отменить выбор':'Выбрать несколько'}</button>}
  </div>
  {loadError&&<p role="alert">Не удалось обновить планирование. {loadError} <button type="button" className="text-button" onClick={retry}>Повторить</button></p>}
  <div className="calendar-actions planning-queue-tabs" role="group" aria-label="Задачи для планирования">
   {(Object.keys(planningQueueLabels) as Bucket[]).map(key=><button type="button" className={multi&&bucket===key?'button primary':'button secondary'}
    disabled={busy||!queue[key].length} key={key} aria-pressed={multi?bucket===key:undefined}
    onClick={()=>multi?pick(key):review(key)}>{planningQueueLabels[key]} <strong>{queue[key].length}</strong></button>)}
  </div>
  {due.length>0&&<div className="alert error" role="status">
   <strong>Пора запланировать отложенные задачи · {due.length}</strong>{' '}
   <button type="button" className="text-button" onClick={()=>review('unplanned')}>Разобрать</button>
  </div>}
  {(multi||message)&&<div className="planning-queue-content">
  {multi&&!rows.length&&<p className="planning-queue-empty">В этой очереди задач нет.</p>}
  {multi&&rows.length>0&&<ul className="calendar-task-list">{rows.map(task=><li key={task.id}>
   <label><input type="checkbox" aria-label={task.title} checked={selected.includes(task.id)}
    disabled={busy||selected.length>=30&&!selected.includes(task.id)}
    onChange={event=>setSelected(prev=>event.target.checked?[...prev,task.id]:prev.filter(id=>id!==task.id))}/></label>
   <div><TaskId number={taskNumber(task)}/> · {link(task)}{task.plan.reviewOn&&task.plan.reviewOn<=today&&<strong className="red-text"> · Пора запланировать</strong>}</div>
  </li>)}</ul>}
  {multi&&rows.length>0&&<form className="calendar-actions" onSubmit={event=>{event.preventDefault();void save();}}>
   <label>Планируемый день работы<input type="date" min={today} value={day} onChange={event=>{setDay(event.target.value);setBlocked([]);}} required/></label>
   <button type="submit" className="button primary" disabled={busy||!chosen.length}>
    {busy?'Сохраняем…':bucket==='unplanned'?'Запланировать':'Перепланировать'}</button>
  </form>}
  {message&&<p role="status">{message}</p>}
  {!!blocked.length&&multi&&<ul className="calendar-task-list">{blocked.map(task=><li key={task.id}>{link(task)}
   <button type="button" className="text-button" disabled={busy} onClick={()=>deadline(task.id,day)}>Запросить перенос срока</button>
  </li>)}</ul>}
  </div>}
 </section>;
}
