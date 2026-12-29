import {FilterPresets} from './TaskFilterPresets.js';
import {useEffect,useState} from 'react';
import {api} from './api.js';
import {TaskId} from './TaskId.js';
import {businessDay} from '../shared/queues.js';
import type {DailyPlanFact as PlanFact,PlanFactTask} from '../shared/personal-calendar.js';

const labels={plan:'В плане',completed:'Завершено',review:'На приёмке',moved:'Перенесено',
 returned:'Возвращено',pending:'Осталось',canceled:'Отменено'} as const;
const stateKeys=Object.keys(labels) as (keyof typeof labels)[];
const shortDay=(day:string)=>day.split('-').reverse().join('.');
import {SearchFilter} from './SearchFilter.js';
type Person={id:string;name:string};

export function DailyPlanFact({day,person,open,refreshKey}:{day:string;person?:string;open?:(id:string)=>void;refreshKey?:string|null}){
 const params=new URLSearchParams({day,...(person?{person}:{})});
 const key=params.toString();
 const [value,setValue]=useState<{key:string;result:PlanFact}>();
 const [filter,setFilter]=useState<keyof typeof labels>('plan');
 const [failure,setFailure]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  setFailure('');
  void api<PlanFact>('/personal-calendar/fact?'+key,'GET',undefined,{timeout:10000})
   .then(result=>{if(active)setValue({key,result});}).catch(error=>{if(active)setFailure(error.message);});
  return()=>{active=false;};
 },[key,refreshKey,retry]);
 const current=value?.key===key?value.result:null;
 const matches=(task:PlanFactTask,group:keyof typeof labels)=>group==='plan'?task.planned:task.outcome===group;
 return <section className="daily-plan-fact" aria-label="План–факт">
  {failure&&<p className="red-text" role="alert">{failure} <button type="button" className="text-button" onClick={()=>setRetry(n=>n+1)}>Повторить</button></p>}
  {!current&&!failure&&<p role="status">Загружаем план–факт…</p>}
  {current&&<>
   <div role="group" aria-label="Показатели план–факта" className="calendar-actions">
    {stateKeys.map(group=><button type="button" className={'button '+(filter===group?'primary':'secondary')} key={group}
     aria-pressed={filter===group} onClick={()=>setFilter(group)}>{labels[group]} · {current.tasks.filter(task=>matches(task,group)).length}</button>)}
   </div>
   {current.tasks.some(task=>matches(task,filter))?<ul className="calendar-task-list">
    {current.tasks.filter(task=>matches(task,filter)).map(task=><li key={task.id}>
     <div><TaskId number={task.number}/> · {open?<button type="button" className="text-button" onClick={()=>open(task.id)}>{task.title}</button>:
      <a className="text-button" href={'/?view=tasks&scope=mine&full=1&task='+encodeURIComponent(task.id)}>{task.title}</a>}
      <small>{[labels[task.outcome],!task.planned?'вне плана':task.outcome==='moved'?
       task.nextDay?'новый день '+shortDay(task.nextDay):'новый день не выбран':task.fixed?'фиксированное время':null].filter(Boolean).join(' · ')}</small>
      {task.outcome==='moved'&&task.nextReason&&<small>{task.nextReason}</small>}
     </div>
    </li>)}
   </ul>:<p className="muted">По этому показателю задач нет.</p>}
  </>}
 </section>;
}

export function TeamPlanFact({people,open,refreshKey}:{people:Person[];open:(id:string)=>void;refreshKey?:string|null}){
 const today=businessDay(new Date());
 const [day,setDay]=useState(today),[person,setPerson]=useState('');
 const selected=people.some(row=>row.id===person)?person:'';
 return <section className="pilot-plan-fact" aria-label="План–факт сотрудников">
  <h3>План–факт сотрудников</h3>
  <div className="calendar-actions">
   <label>День <input type="date" max={today} value={day} onChange={event=>setDay(event.target.value)}/></label>
   <SearchFilter label="Сотрудник" caption="Сотрудник" value={selected} onChange={setPerson}
    empty={{value:'',label:'Выберите сотрудника'}} options={people.map(p=>({value:p.id,label:p.name}))}/>
  </div>
  <FilterPresets scope="plan-fact" current={{person:selected,day:day===today?'today':day}} active={!!selected||day!==today}
   reset={()=>{setDay(today);setPerson('');}} apply={p=>{setDay(p.day==='today'?today:p.day);setPerson(p.person);}}/>
  {selected&&day&&day<=today&&<DailyPlanFact key={selected} day={day} person={selected} open={open} refreshKey={refreshKey}/>}
 </section>;
}
