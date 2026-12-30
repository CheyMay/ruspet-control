import {Fragment,useState,type ReactNode} from 'react';
import {MoveGrip,reorder} from './LayoutTools.js';
import {orderedItems} from './OrderedItems.js';
import {useRememberedFilter} from './remembered-filter.js';
import {dayOrder} from '../shared/day-order.js';
import {isWorkingUser} from '../shared/work-user.js';
import {taskNumber} from '../shared/task-number.js';
import type {Bootstrap} from '../shared/types.js';
import './home-layout.css';

const labels={summary:'Счётчики задач',day:'Порядок работы',planning:'Планирование',focus:'Задачи на сегодня',reminders:'Мои напоминания'};
type Block=keyof typeof labels;
const keys=Object.keys(labels) as Block[];
export function HomeLayout({userId,blocks}:{userId:string;blocks:Record<Block,ReactNode>}){
 const [saved,save]=useRememberedFilter(userId,'home-layout','',true);
 const [editing,edit]=useState(false);
 const [list,off='']=userId?saved.split('|'):[''];
 const order=orderedItems(keys,list),hidden=new Set(off.split(',').filter(Boolean));
 function update(next:Block[],disabled=hidden){save(next.join(',')+'|'+[...disabled].join(','));}
 return <>
  {!!userId&&<div className="home-custom">
   <button type="button" className="text-button" aria-expanded={editing} onClick={()=>edit(!editing)}>{editing?'Готово':'Настроить главную'}</button>
   {editing&&<div className="panel">
    <p>Потяните блок за маркер или используйте стрелки на клавиатуре. Снимите галочку, чтобы скрыть блок.</p>
    {order.map(id=><div key={id} data-place={id}>
     <MoveGrip block id={id} label={labels[id]} items={order} move={(from,to)=>update(reorder(order,order,from,to))}/>
     <label><input type="checkbox" checked={!hidden.has(id)} onChange={e=>{
      const disabled=new Set(hidden);if(e.target.checked)disabled.delete(id);else disabled.add(id);update(order,disabled);
     }}/>{labels[id]}</label>
    </div>)}
    <button className="text-button" onClick={()=>save('')}>Вернуть исходный вид</button>
   </div>}
  </div>}
  {order.map(id=>hidden.has(id)?null:<Fragment key={id}>{blocks[id]}</Fragment>)}
 </>;
}

const time=new Intl.DateTimeFormat('ru',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const date=new Intl.DateTimeFormat('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
export function DayOrder({data,now,pending,open}:{data:Bootstrap;now:Date;pending:Set<string>;open:(id:string,tab?:string)=>void}){
 const [more,setMore]=useState(false);
 const mine=data.tasks.filter(t=>isWorkingUser(data.user,t.assignee_id)&&t.status==='active'&&!t.workspace_read_only&&!pending.has(t.id));
 const {next,queue,planned,fixed,extra,until,conflict}=dayOrder(mine,data.workDays??{},now);
 if(!next&&!queue.length)return null;
 return <section className="panel home-order">
  <h3>С чего начать</h3>
  <p>В плане на сегодня · {planned+fixed}{fixed?'  ·  С фиксированным временем '+fixed:''}{extra?'  ·  Требуют внимания вне плана '+extra:''}</p>
  {next&&<button type="button" className="home-fixed" onClick={()=>open(next.id)}>
   {Date.parse(next.fixed_start!)<=+now?'Сейчас':'Ближайшая запись'} · {time.format(new Date(next.fixed_start!))} МСК · {next.title}
  </button>}
  {conflict?<button className="text-button" onClick={()=>open(conflict.task.id,'plan')}>
   До окончания записи наступит срок задачи #{taskNumber(conflict.task)}. Проверить план
  </button>:until!==null&&until>0&&<small>До следующей записи · {until>=60?Math.floor(until/60)+' ч ':''}{until%60} мин</small>}
  {queue.slice(0,more?10:3).map(({task,plan,priority,reason,rank},i)=><div className="home-step" key={task.id}>
   <span>{i+1}</span>
   <button className="text-button" onClick={()=>open(task.id)}>
    <strong>#{taskNumber(task)} · {task.title}</strong>
    <small data-late={rank===0||undefined}>{reason}{priority===2?' · Критичная':priority?' · Высокий приоритет':''}{task.deadline?' · До '+date.format(new Date(task.deadline)):''}</small>
   </button>
   <button className="button secondary" onClick={()=>open(task.id,'plan')}>{task.assignment_pending||data.pendingAssignmentIds?.includes(task.id)?'Ознакомиться':plan?'Изменить план':'Запланировать'}</button>
  </div>)}
  {queue.length>3&&<button className="text-button" onClick={()=>setMore(!more)}>{more?'Свернуть':'Показать первые '+Math.min(10,queue.length)}</button>}
  <small>Сначала просрочки и ближайшие сроки, затем личный план. В каждой группе учтён приоритет. План меняется только по вашему решению.</small>
 </section>;
}
