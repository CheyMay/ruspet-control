import type {ReactNode} from 'react';
import {HomeLayout} from './HomeLayout.js';
import {useState} from 'react';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {ArrowRight,CalendarDays,Clock3,ListTodo} from 'lucide-react';
import {canComplete} from '../shared/actions.js';
import {TaskPeople} from './TaskPeople.js';
import {TaskMeta} from './TaskMeta.js';
import {workLabels,type WorkBucket,type WorkQueue} from '../shared/work-queue.js';
import type {Bootstrap,Task} from '../shared/types.js';
import {teamScopeLabels} from '../shared/team-scopes.js';

type Props={userId?:string;planning?:ReactNode;reminders?:ReactNode;day?:ReactNode;data:Bootstrap;queue:WorkQueue;open:(id:string,tab?:string)=>void;tasks:(filter:string)=>void;placed:()=>void;
 actions:(bucket?:WorkBucket)=>void;team?:()=>void;sales?:()=>void;calendar?:()=>void;complete?:(task:Task)=>void;busy?:boolean;legacy?:boolean};
const timestamp=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

export function ManagerHome({userId="",planning,reminders,day,data,queue,open,tasks,placed,actions,team,sales,calendar,complete,busy=false,legacy=false}:Props){
 const [waitingOpen,setWaitingOpen]=useState(false),[waitingLimit,setWaitingLimit]=useState(3);
 const own=data.tasks.filter(task=>task.assignee_id===data.user.id&&(task.status==='active'||task.status==='review'));
 const focus=[...new Map([...queue.overdue,...queue.today,...queue.next].map(item=>[item.task.id,item])).values()];
 const metrics=[{bucket:'overdue',Icon:Clock3},{bucket:'today',Icon:CalendarDays},{bucket:'next',Icon:ListTodo},{bucket:'waiting',Icon:Clock3},{bucket:'planned',Icon:ListTodo}] as const;
 return <div className="personal-workspace">
  <section className="panel personal-intro">
   <div><h2>Мой рабочий день</h2><p>Незавершённые задачи: {own.length}</p></div>
   <div className="task-scope-actions">
    <button className="button secondary" onClick={()=>tasks('all')}>Мои задачи <ArrowRight size={16}/></button>
    <button className="button secondary" onClick={placed}>Я постановщик</button>
    {team&&<button className="button secondary" onClick={team}>{sales?teamScopeLabels.team:'Задачи команды'}</button>}
    {sales&&<button className="button secondary" onClick={sales}>{teamScopeLabels.sales}</button>}
    {calendar&&!!data.pendingAssignments&&<button className="button primary" onClick={calendar}>Новые задачи · {data.pendingAssignments}</button>}
   </div>
  </section>
  <HomeLayout userId={userId} blocks={{planning,reminders,day,summary:<>
  <div className="personal-metrics">
   {metrics.filter(({bucket})=>legacy||bucket==='overdue'||bucket==='today'||bucket==='waiting').map(({bucket,Icon})=><button type="button" key={bucket} aria-expanded={!legacy&&bucket==='waiting'?waitingOpen:undefined}
    onClick={()=>{if(!legacy&&bucket==='waiting'){setWaitingOpen(!waitingOpen);setWaitingLimit(3);}else actions(bucket);}}>
    <Icon size={19}/><strong>{queue[bucket].length}</strong><span>{workLabels[bucket]}</span><ArrowRight size={15}/></button>)}
  </div>
  {!legacy&&waitingOpen&&<section className="panel personal-focus" aria-label="Ждут действия коллеги">
   <div className="panel-heading"><h2>Ждут действия коллеги</h2></div>
   {queue.waiting.slice(0,waitingLimit).map(item=><div className="personal-task-row" key={item.task.id}>
    <TaskId number={taskNumber(item.task)} className="home-task-number"/>
    <button type="button" className="focus-task" onClick={()=>open(item.task.id,item.tab)}>
     <div><strong>{item.task.title}</strong><small>{[item.label,data.users.find(person=>person.id===item.ownerId)?.name].filter(Boolean).join(' · ')}</small></div>
     <ArrowRight size={17}/>
    </button>
   </div>)}
   {!queue.waiting.length&&<p className="personal-empty">Задач в ожидании нет.</p>}
   {queue.waiting.length>waitingLimit&&<button type="button" className="text-button" onClick={()=>setWaitingLimit(waitingLimit+5)}>Показать ещё</button>}
  </section>}
  </>,focus:
  <section className="panel personal-focus">
   <div className="panel-heading"><div><h2>С чего начать</h2><p>Ближайшие задачи, по которым сейчас ход за вами.</p></div>
    {legacy&&<button type="button" className="text-button" onClick={()=>actions()}>Все сроки и действия <ArrowRight size={15}/></button>}</div>
   {focus.length?focus.slice(0,3).map(item=>{
    const task=item.task;
    const label=item.needsAcceptance?item.label:item.action?.label??(item.deadlineState==='earlier'?'Просрочена':item.deadlineState==='expired'?'Срок истёк сегодня':'Крайний срок сегодня');
    return <div className="personal-task-row" key={task.id}><TaskId number={taskNumber(task)} className="home-task-number"/><button type="button" className="focus-task" onClick={()=>open(task.id,item.tab)}>
     <div><strong>{task.title}</strong><TaskPeople task={task} users={data.users}/><small>{label}{task.deadline?' · '+timestamp.format(new Date(task.deadline))+' МСК':''}</small><TaskMeta task={task}/></div>
     <ArrowRight size={17}/>
    </button>{complete&&canComplete(data.user,task,data.approvalScope)&&!item.pendingApproval&&!item.needsAcceptance&&!item.action&&
     <button type="button" className="button secondary" disabled={busy} onClick={()=>complete(task)}>Завершить</button>}</div>;
   }):<p className="personal-empty">На сегодня по вашим срокам действий нет.</p>}
  </section>
  }}/>

 </div>;
}
