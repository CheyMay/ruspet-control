import {ActiveFilters,one,many,shortDate as filterDate} from './ActiveFilters.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {ArrowRight,CalendarClock,Clock3,ListChecks,Search,SlidersHorizontal} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {businessDay} from '../shared/queues.js';
import {quickWorkActions} from '../shared/work-actions.js';
import {workBuckets as buckets,workLabels,workQueue,type WorkBucket,type WorkScope,type WorkTask} from '../shared/work-queue.js';
import type {Approval,Bootstrap,Task} from '../shared/types.js';
import {pushSectionStep} from './section-history.js';
import {readFilterSelection,writeFilterSelection} from './remembered-filter.js';
import {EmployeeFilter,SearchFilter,matchesFilter} from './SearchFilter.js';
import {TeamScopeSwitch} from './TeamScopeSwitch.js';
import './work-queue.css';

const icons={overdue:Clock3,today:CalendarClock,next:ListChecks,waiting:Clock3,planned:ListChecks};
const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'});
const shortDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const labels={answer:'Ответить',decision:'К согласованию',review:'Проверить результат',clarification:'К уточнению',delegation_clarification:'Уточнить постановку',
 edit_permission:'К запросу',rework:'К замечаниям'};
const kinds={all:'Любой шаг',execution:'Работа по задаче',assignment:'Новые задачи',decision:'Согласование',
 review:'Приёмка результата',answer:'Объяснение',clarification:'Уточнение',delegation_clarification:'Уточнение постановки',edit_permission:'Редактирование',rework:'Доработка'};
type Filter='all'|WorkBucket;
type Props={data:Bootstrap;open:(id:string,tab?:string)=>Promise<void>;complete?:(task:Task)=>void;
 deadline?:(task:Task)=>void;accept?:(task:Task,approval?:Approval)=>void;approve?:(task:Task,approval:Approval,forward?:boolean)=>void;
 busy?:boolean;initial?:Filter;queue?:ReturnType<typeof workQueue>};

export function ActionWorkspace({data,open,complete,deadline:moveDeadline,accept,approve,busy=false,initial='all',queue:personal}:Props){
 const [scope,setScope]=useState<WorkScope>('mine'),[bucket,setBucket]=useState<Filter>(initial);
 const [expanded,setExpanded]=useState(false);
 const [query,setQuery]=useState(''),[kind,setKind]=useState('all'),[owner,setOwner]=useState('all');
 const [dateField,setDateField]=useState<'deadline'|'since'>('deadline'),[from,setFrom]=useState(''),[to,setTo]=useState('');
 useEffect(()=>{setBucket(initial);},[initial]);
 const [limits,setLimits]=useState<Partial<Record<WorkBucket,number>>>({});
 const queue=useMemo(()=>scope==='mine'&&personal?personal:workQueue(data,scope),[data,scope,personal]);
 const people=useMemo(()=>new Map(data.users.map(user=>[user.id,user.name])),[data.users]);
 const name=(id:string|null)=>id?people.get(id)??'Сотрудник':'';
 const all=buckets.flatMap(key=>queue[key]);
 const responsible=new Set(all.map(row=>row.ownerId));
 const hasFilters=!!(query||kind!=='all'||owner!=='all'||from||to);
 const criteria={owner,kind,dateField,from,to,query};
 const matchRows=({owner,kind,dateField,from,to,query}:typeof criteria)=>{
 const owners=new Set(readFilterSelection(owner)),steps=new Set(readFilterSelection(kind));
 return (row:WorkTask)=>{
  const t=row.task,date=dateField==='deadline'?t.deadline:row.action?.since;
  return (!steps.size||steps.has(row.needsAcceptance?'assignment':row.action?.kind??'execution'))&&
   (!owners.size||!!row.ownerId&&owners.has(row.ownerId))&&(!from||!!date&&businessDay(date)>=from)&&(!to||!!date&&businessDay(date)<=to)&&
   matchesFilter([t.title,t.id,name(t.assignee_id),name(t.creator_id),name(row.ownerId)].join(' '),query.replace(/#/g,''));
 };
 };
 const owners=new Set(readFilterSelection(owner)),steps=new Set(readFilterSelection(kind));
 const matches=matchRows(criteria);
 const cache=new Map([[scope,queue]]);
 const displayed=Object.fromEntries(buckets.map(key=>[key,queue[key].filter(matches)])) as typeof queue;
 const chosen:readonly WorkBucket[]=bucket==='all'?buckets:[bucket];
 const total=buckets.reduce((count,key)=>count+displayed[key].length,0);
 const active=bucket==='all'?total:displayed[bucket].length;
 const earlier=displayed.overdue.filter(row=>row.deadlineState==='earlier').length;
 const expired=displayed.overdue.length-earlier;
 const bucketLabels=scope==='mine'?workLabels:{...workLabels,next:'Нужно действие',waiting:'Ждут решения'};
 function changeScope(next:WorkScope){setScope(next);setOwner('all');setBucket('all');setLimits({});}
 function show(next:Filter){pushSectionStep({view:'actions',queue:next==='all'?null:next});setBucket(next);setLimits({});}
 function clear(){setQuery('');setKind('all');setOwner('all');setFrom('');setTo('');setDateField('deadline');show('all');}
 const queueLabels={overdue:'С прошлых дней · '+earlier+' / Истекло сегодня · '+expired,
  today:'Крайний срок ещё впереди',next:'Новые задачи, ответы и решения',
  waiting:scope==='mine'?'По вашим задачам ход за другим участником':'Ждёт приёмки или согласовании',
  planned:'Со сроком позже или без крайнего срока'};
 function row(item:WorkTask){
  const task=item.task,myStep=item.ownerId===data.user.id;
  const quick=quickWorkActions(data,item);
  const button=item.action?labels[item.action.kind]:item.tab==='approvals'?'К согласованию':item.tab==='result'?'К результату':null;
  const deadline=task.deadline,clock=deadline?item.deadlineState==='today'?'До '+time.format(new Date(deadline))+' МСК':
   (item.deadlineState==='expired'?'Истёк сегодня в '+time.format(new Date(deadline)):'Крайний срок '+shortDate.format(new Date(deadline)))+' МСК':'';
  return <article className="work-row" key={task.id}>
   <div className="work-row-content">
    <div className="work-row-meta"><TaskId number={taskNumber(task)}/>{clock&&<span className={item.deadlineState==='expired'||item.deadlineState==='earlier'?'urgent':''}>{clock}</span>}</div>
    <button type="button" className="work-task-title" onClick={()=>void open(task.id)}>{task.title}</button>
    <div className="work-row-people"><span>Исполнитель · {name(task.assignee_id)}</span><span>Постановщик · {name(task.creator_id)}</span></div>
    {(item.label!=='Выполнить задачу'||!myStep)&&<p className="work-step">{myStep?'Ваш шаг':name(item.ownerId)||'Следующий шаг'} · {item.label}</p>}
   </div>
   <div className="work-row-action">
    {quick.finish&&complete&&<button type="button" className="button primary" disabled={busy} onClick={()=>complete(task)}>Закрыть задачу</button>}
    {quick.deadline&&moveDeadline&&<button type="button" className="button secondary" disabled={busy} onClick={()=>moveDeadline(task)}>Перенести крайний срок</button>}
    {quick.accept&&accept&&<button type="button" className="button primary" disabled={busy} onClick={()=>accept(task)}>Принять задачу</button>}
    {quick.approval&&(quick.approval.type==='completion'?accept&&<button type="button" className="button primary" disabled={busy} onClick={()=>accept(task,quick.approval!)}>Принять задачу</button>:
     approve&&<button type="button" className="button primary" disabled={busy} onClick={()=>approve(task,quick.approval!)}>Согласовать</button>)}
    {quick.forward&&approve&&<span className="approval-branch-forward"><button type="button" className="button secondary" disabled={busy||!quick.branchLead}
     title={quick.branchLead?'Следующий этап: '+quick.branchLead.name:'Руководитель филиала не настроен или совпадает с участником запроса'}
     onClick={()=>approve(task,quick.approval!,true)}>Согласовать и передать рукфилу</button>
     <small>{quick.branchLead?quick.branchLead.name:'Проверьте назначение рукфила в настройках согласований'}</small></span>}
    {button&&item.tab!=='info'&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void open(task.id,item.tab)}>{quick.approval||quick.accept?'Подробнее':button}<ArrowRight size={15}/></button>}
   </div>
  </article>;
 }
 return <div className="work-queue">
  <div className="work-toolbar">
   {data.salesTeams?<TeamScopeSwitch value={scope} base={{id:'mine',label:'Мои'}} onChange={changeScope}/>:
   data.user.role!=='employee'&&<div className="task-role-switch" role="group" aria-label="Область задач">
    <button type="button" aria-pressed={scope==='mine'} onClick={()=>changeScope('mine')}>Мои</button>
    <button type="button" aria-pressed={scope==='team'} onClick={()=>changeScope('team')}>{data.user.role==='admin'?'Доступная команда':'Команда'}</button>
   </div>}
   <label className="search-input work-search"><Search size={17}/>
    <input aria-label="Поиск в сроках и действиях" placeholder="Номер, название или сотрудник" value={query} onChange={e=>{setQuery(e.target.value);setLimits({});}}/>
   </label>
   <button type="button" className="button secondary" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
    <SlidersHorizontal size={16}/>{expanded?'Скрыть фильтры':'Фильтры'}{(kind!=='all'||owner!=='all'||from||to)&&' · активны'}</button>
  </div>
  {expanded&&<div className="panel work-filter-panel inline-filters">
     {scope!=='mine'||responsible.size>1||owners.size>0?<EmployeeFilter caption="Следующий шаг у" label="У кого следующий шаг" departments departmentTree={data.bitrixDepartments} values={[...owners]} onChange={ids=>{setOwner(writeFilterSelection(ids));setLimits({});}}
      empty={{value:'all',label:'У любого сотрудника'}} people={data.users.filter(user=>responsible.has(user.id)||owners.has(user.id))}/>:null}
     <SearchFilter caption="Что нужно сделать" label="Что нужно сделать" values={[...steps]} onChange={ids=>{setKind(writeFilterSelection(ids));setLimits({});}}
      empty={{value:'all',label:kinds.all}} options={Object.entries(kinds).filter(([id])=>id!=='all').map(([value,label])=>({value,label}))}/>
     <label>Какая дата<select value={dateField} onChange={e=>setDateField(e.target.value==='since'?'since':'deadline')}><option value="deadline">Крайний срок задачи</option><option value="since">Когда поступил запрос</option></select></label>
     <div className="work-filter-dates"><label>С<input aria-label="Дата от" type="date" max={to||undefined} value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>По<input aria-label="Дата до" type="date" min={from||undefined} value={to} onChange={e=>setTo(e.target.value)}/></label></div>
    </div>}
  <div className="work-cards" aria-label="Быстрый выбор списка">
   {buckets.map(key=>{const Icon=icons[key];return <button type="button" key={key}
    className={'work-card '+key} aria-pressed={bucket===key} onClick={()=>show(bucket===key?'all':key)}>
    <Icon size={18} aria-hidden="true"/><strong>{displayed[key].length}</strong><span>{bucketLabels[key]}</span><small>{queueLabels[key]}</small>
   </button>;})}
  </div>
  <div className="work-results-bar">
   {bucket!=='all'?<button type="button" className="text-button" onClick={()=>show('all')}>Все группы · {total}</button>:
    <span>{total} {total%100>=11&&total%100<=14?'задач':total%10===1?'задача':total%10>=2&&total%10<=4?'задачи':'задач'}</span>}
  </div>
  <FilterPresets scope="actions"
   valid={p=>(buckets.some(k=>k===p.bucket)||p.bucket==='all')&&(p.scope==='mine'||!!data.salesTeams||p.scope==='team'&&data.user.role!=='employee')}
   count={p=>{
    const list=cache.get(p.scope)??workQueue(data,p.scope);cache.set(p.scope,list);
    const matches=matchRows(p);
    return buckets.reduce((n,k)=>p.bucket==='all'||p.bucket===k?n+list[k].filter(matches).length:n,0);
   }}
   current={{scope,bucket,query,kind,owner,dateField,from,to}} active={hasFilters||bucket!=='all'} reset={clear}
   apply={p=>{setExpanded(!!(p.kind!=='all'||p.owner!=='all'||p.from||p.to));setScope(p.scope);show(p.bucket);setQuery(p.query);setKind(p.kind);setOwner(p.owner);setDateField(p.dateField);setFrom(p.from);setTo(p.to);}}/>
  <ActiveFilters changed={()=>setLimits({})} items={[
   ...one('Поиск',query,()=>setQuery('')),...many('Сотрудник',owner,setOwner,name),
   ...many('Шаг',kind,setKind,id=>kinds[id as keyof typeof kinds]??id),
   ...one(dateField==='deadline'?'Крайний срок с':'Ожидание с',filterDate(from),()=>setFrom('')),
   ...one('По',filterDate(to),()=>setTo(''))
  ]}/>
  {!active&&<section className="panel work-empty"><h2>{hasFilters?'По этим фильтрам задач нет':bucket==='all'?'Срочных задач и запросов нет':
   bucket==='waiting'?'Никого не ждём':bucket==='next'?'Новых запросов и решений нет':bucket==='overdue'?'Просрочек нет':'Сегодня больше нет срочных сроков'}</h2>
   <p>{hasFilters?'Измените поиск, дату или сотрудника.':bucket==='all'?'Новые назначения и запросы появятся здесь.':queueLabels[bucket]}</p></section>}
  {chosen.map(key=>{
   const tasks=displayed[key];if(!tasks.length)return null;
   const limit=limits[key]??(bucket==='all'?3:12),rows=tasks.slice(0,limit);
   return <section className={'panel work-group '+key} key={key}>
    <div className="work-group-heading"><h2>{bucketLabels[key]} <span>{tasks.length}</span></h2>
     {key==='overdue'&&<small>{queueLabels.overdue}</small>}</div>
    {rows.map(row)}
    {tasks.length>limit&&<button type="button" className="text-button work-more" onClick={()=>setLimits(previous=>({...previous,[key]:limit+12}))}>Показать ещё · {Math.min(tasks.length-limit,12)}</button>}
   </section>;
  })}
 </div>;
}
