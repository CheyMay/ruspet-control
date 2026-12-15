import {useEffect,useState} from 'react';
import {api} from './api.js';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {businessDay} from '../shared/queues.js';
import type {CalendarTask,PlanningQueues} from '../shared/personal-calendar.js';

type Bucket=keyof PlanningQueues;
const labels={unplanned:'Без плана',overdue:'План просрочен',today:'Осталось по плану сегодня'};
const empty:PlanningQueues={unplanned:[],overdue:[],today:[]};

export function PlanningQueue({refreshKey,compact=false,open,deadline,changed,initial='unplanned'}:{
 refreshKey:string;compact?:boolean;open:(id:string)=>void;deadline:(id:string,day:string)=>void;changed:()=>void;initial?:Bucket;
}){
 const [queue,setQueue]=useState<PlanningQueues>(empty),[bucket,setBucket]=useState<Bucket>(initial);
 const [multi,setMulti]=useState(false),[selected,setSelected]=useState<string[]>([]),[index,setIndex]=useState(0);
 const today=businessDay(new Date());
 const [day,setDay]=useState(today),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [blocked,setBlocked]=useState<CalendarTask[]>([]);
 function pick(value:Bucket){
  setBucket(value);setSelected([]);setIndex(0);setMessage('');setBlocked([]);
 }
 useEffect(()=>{pick(initial);},[initial]);
 useEffect(()=>{
  let live=true;
  void api<PlanningQueues>('/personal-calendar/queues','GET',undefined,{timeout:8000})
   .then(value=>{if(live)setQueue(value);}).catch(e=>{if(live)setMessage(e.message);});
  return()=>{live=false;};
 },[refreshKey]);
 const rows=queue[bucket],current=rows[index%rows.length];
 const chosen=multi?rows.filter(task=>selected.includes(task.id)):current?[current]:[];
 const pastDeadline=(task:CalendarTask)=>!!task.deadline&&(day>businessDay(task.deadline)||Date.parse(task.deadline)<=Date.now());
 async function save(){
  const invalid=chosen.filter(pastDeadline);
  setBlocked(invalid);
  if(!multi&&invalid[0]){deadline(invalid[0].id,day);return;}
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
  }catch(e){setMessage(e instanceof Error?e.message:'День работы не сохранён.');}
  finally{setBusy(false);}
 }
 if(compact&&!Object.values(queue).some(tasks=>tasks.length)&&!message)return null;
 const link=(task:CalendarTask)=><button type="button" className="text-button" onClick={()=>open(task.id)}>{task.title}</button>;
 return <section className="panel personal-task-plan planning-queue" aria-label="Очередь планирования">
  <div className="panel-heading"><h2>Планирование задач</h2>
   <button type="button" className="button secondary" disabled={busy} onClick={()=>{setMulti(!multi);setSelected([]);setBlocked([]);}}>
    {multi?'По одной задаче':'Выбрать несколько'}</button>
  </div>
  <div className="calendar-actions planning-queue-tabs" role="group" aria-label="Задачи для планирования">
   {(Object.keys(labels) as Bucket[]).map(key=><button type="button" className={bucket===key?'button primary':'button secondary'}
    disabled={busy} key={key} aria-pressed={bucket===key} onClick={()=>pick(key)}>{labels[key]} · {queue[key].length}</button>)}
  </div>
  <div className="planning-queue-content">
  {!current&&<p className="planning-queue-empty">В этой очереди задач нет.</p>}
  {multi&&rows.length>0&&<ul className="calendar-task-list">{rows.map(task=><li key={task.id}>
   <label><input type="checkbox" aria-label={task.title} checked={selected.includes(task.id)}
    disabled={busy||selected.length>=30&&!selected.includes(task.id)}
    onChange={event=>setSelected(prev=>event.target.checked?[...prev,task.id]:prev.filter(id=>id!==task.id))}/></label>
   <div><TaskId number={taskNumber(task)}/> · {link(task)}</div>
  </li>)}</ul>}
  {!multi&&current&&<article className="work-row">
   <div className="work-row-content"><TaskId number={taskNumber(current)}/> · {link(current)}
    <p>Крайний срок · {current.deadline?new Date(current.deadline).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})+' МСК':'Без срока'}
     {current.plan.plannedDay?' · День работы '+current.plan.plannedDay.split('-').reverse().join('.'):''}</p>
   </div>
   {rows.length>1&&<button type="button" className="button secondary" disabled={busy} onClick={()=>{setIndex(index+1);setMessage('');setBlocked([]);}}>Следующая задача</button>}
  </article>}
  {!!current&&<form className="calendar-actions" onSubmit={event=>{event.preventDefault();void save();}}>
   <label>День работы<input type="date" min={today} value={day} onChange={event=>{setDay(event.target.value);setBlocked([]);}} required/></label>
   <button type="submit" className="button primary" disabled={busy||!chosen.length}>
    {busy?'Сохраняем…':!multi&&pastDeadline(current)?'Запросить перенос срока':bucket==='unplanned'?'Запланировать':'Перепланировать'}</button>
  </form>}
  {message&&<p role="status">{message}</p>}
  {!!blocked.length&&multi&&<ul className="calendar-task-list">{blocked.map(task=><li key={task.id}>{link(task)}
   <button type="button" className="text-button" disabled={busy} onClick={()=>deadline(task.id,day)}>Запросить перенос срока</button>
  </li>)}</ul>}
  </div>
 </section>;
}
