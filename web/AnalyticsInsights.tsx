import {useState} from 'react';
import {useRememberedFilter} from './remembered-filter.js';
import type {AnalyticsMetric,AnalyticsNumbers,AnalyticsOverview} from '../shared/team-analytics.js';
import './analytics-insights.css';

const plans=[
 ['unplanned','Без планируемого дня работы','#cf9030'],['overdue','Планируемый день работы прошёл','var(--theme-danger,#af4740)'],['today','Запланировано на сегодня','var(--bi-today)'],
 ['later','Позже','var(--bi-next)'],['fixed','Фиксированное время','var(--bi-rescheduled)'],['deferred','Планирование отложено','#9199a6']
] as const;
type Open=(metric:AnalyticsMetric,path?:string[])=>void;
export function PlanStrip({n,open}:{n:AnalyticsNumbers;open?:Open}){
 const parts=plans.map(([key,label,color])=>({key,label,color,value:key==='today'||key==='overdue'||key==='unplanned'?n.planning?.[key]??0:n.otherPlans?.[key]??0}));
 const title=parts.map(p=>p.label+' · '+p.value).join(', ');
 return <>
  <span className="plan-strip bi-deadline-bar" role="img" aria-label={title} title={title}>
   {parts.map(p=>p.value?<span key={p.key} style={{flexGrow:p.value,background:p.color}}/>:null)}
  </span>
  {open&&<div className="plan-key" aria-label="Планируемые дни работы">{parts.map(p=><button type="button" disabled={!p.value} key={p.key} onClick={()=>open(('plan:'+p.key) as AnalyticsMetric)}>
   <i className="bi-deadline-dot" style={{background:p.color}}/>{p.label} <b>{p.value}</b>
  </button>)}</div>}
 </>;
}

const personRows=(data:AnalyticsOverview)=>data.breakdown.filter(r=>r.key.startsWith('person:'));
const oneRow=(data:AnalyticsOverview)=>({label:data.path.at(-1)?.label??data.scope,path:data.path.map(p=>p.key),numbers:data.numbers});
function fullName(data:AnalyticsOverview,path:string[],label:string){
 if(path.length<2)return label;
 const parent=data.breakdown.find(r=>r.path.length===path.length-1&&r.path.every((p,i)=>path[i]===p));
 return parent?label+' · '+parent.label:label;
}
export function Heatmap({data,choose}:{data:AnalyticsOverview;choose:(path:string[])=>void}){
 const [mode,set]=useState<'plan'|'due'>('plan');
 const days=Array.from({length:14},(_,i)=>new Date(Date.parse(data.date+'T12:00Z')+86400000*i));
 const rows=data.path.at(-1)?.key.startsWith('person:')?[oneRow(data)]:personRows(data);
 const fmt=new Intl.DateTimeFormat('ru',{day:'numeric',month:'short',timeZone:'UTC'});
 const dayName=new Intl.DateTimeFormat('ru',{weekday:'short',timeZone:'UTC'});
 const items=rows.map(({label,path})=>{
  const cells=data.workload?.[JSON.stringify(path)]?.[mode]??days.map(()=>0);
  return {label:fullName(data,path,label),path,cells,total:cells.reduce((a,b)=>a+b,0)};
 }).sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label,'ru'));
 return <section className="panel bi-section insight">
  <h2>Загрузка на 14 дней</h2>
  <div className="insight-tools">
   <button aria-pressed={mode==='plan'} onClick={()=>set('plan')}>Планируемый день</button>
   <button aria-pressed={mode==='due'} onClick={()=>set('due')}>Крайний срок</button>
  </div>
  <p>Число открытых задач на дату, начиная с {fmt.format(days[0])}. {mode==='plan'?'Включены задачи с фиксированным временем. Без плана · '+data.planning.unplanned:'Без крайнего срока · '+data.numbers.remaining.withoutDeadline}</p>
  {items.length?<div className="insight-scroll"><table className="heat-grid">
   <thead><tr><th>Сотрудник</th>{days.map(d=><th key={+d} title={fmt.format(d)} data-weekend={d.getUTCDay()%6===0||undefined}>{dayName.format(d)}<br/>{d.getUTCDate()}</th>)}<th>Всего</th></tr></thead>
   <tbody>{items.map(row=><tr key={JSON.stringify(row.path)}>
    <th scope="row"><button onClick={()=>choose(row.path)}>{row.label}</button></th>
    {row.cells.map((v,i)=><td key={i} title={row.label+' · '+fmt.format(days[i])+' · '+v}
     style={{background:v?'color-mix(in srgb,var(--theme-accent) '+Math.min(50,9+v*5)+'%,transparent)':undefined}}>{v||'·'}</td>)}
    <td>{row.total}</td>
   </tr>)}</tbody>
  </table></div>:<p>В выбранной группе нет сотрудников.</p>}
 </section>;
}
const hourLabels={completed:'Закрыли',planned:'Запланировали',review:'Сдали на приёмку',discussion:'Обсудили'};
export function Hourly({data}:{data:AnalyticsOverview}){
 const [key,set]=useState<keyof typeof hourLabels>('completed');
 const hours=data.hourly??[],max=Math.max(1,...hours.map(h=>h[key]));
 return <section className="panel bi-section insight">
  <h2>Сегодня по часам</h2>
  <div className="insight-tools">{(Object.keys(hourLabels) as (keyof typeof hourLabels)[]).map(k=><button key={k} aria-pressed={key===k} onClick={()=>set(k)}>{hourLabels[k]}</button>)}</div>
  <div className="hourly">{hours.map(h=><div key={h.hour} title={h.hour+':00 МСК · '+h[key]}>
   <b>{h[key]||''}</b><i style={{height:(h[key]/max*74+1)+'px'}}/>{String(h.hour).padStart(2,'0')}
  </div>)}</div>
  <p>Часы по Москве. {key==='completed'?'Завершённые задачи по времени закрытия.':'Учитываются действия в РУСПЭТ. За час задача считается один раз.'} {hours.some(h=>h[key])?'':'Сегодня пока нет таких действий.'}</p>
 </section>;
}

const fields=[
 ['remaining','Осталось',(n:AnalyticsNumbers)=>n.remaining.total],
 ['remaining:overdue','Просрочено',(n:AnalyticsNumbers)=>n.remaining.overdue],
 ['remaining:today','Срок сегодня',(n:AnalyticsNumbers)=>n.remaining.today],
 ['remaining:nextWorkday','Следующий рабочий день',(n:AnalyticsNumbers)=>n.remaining.nextWorkday],
 ['remaining:withoutDeadline','Без срока',(n:AnalyticsNumbers)=>n.remaining.withoutDeadline],
 ['plan:unplanned','Без плана',(n:AnalyticsNumbers)=>n.planning.unplanned],
 ['plan:overdue','План просрочен',(n:AnalyticsNumbers)=>n.planning.overdue],
 ['plan:today','План на сегодня',(n:AnalyticsNumbers)=>n.planning.today],
 ['approvals','Согласование',(n:AnalyticsNumbers)=>n.approvals],
 ['review','Ждёт приёмки',(n:AnalyticsNumbers)=>n.review],
 ['completed','Выполнено',(n:AnalyticsNumbers)=>n.completed.total],
 ['completed:overdue','Закрыли с опозданием',(n:AnalyticsNumbers)=>n.completed.overdue]
] as const;
type Scope={period:string;group:string;people:string};
type Report=Scope&{name:string;cols:string[];persons:boolean};
function parse(raw:string):Report[]{
 try{
  const list=JSON.parse(raw);
  return Array.isArray(list)?list.filter(r=>r&&typeof r.name==='string'&&Array.isArray(r.cols)&&
   r.cols.some((k:unknown)=>fields.some(f=>f[0]===k))&&typeof r.people==='string'&&typeof r.group==='string'&&['week','day'].includes(r.period)):[];
 }catch{return [];}
}
export function CustomReport({data,userId,scope,apply,open}:{data:AnalyticsOverview;userId:string;scope:Scope;apply:(v:Scope)=>void;open:Open}){
 const [stored,save]=useRememberedFilter(userId,'analytics-reports','[]',true);
 const reports=parse(stored);
 const [active,setActive]=useRememberedFilter(userId,'analytics-report-active','',true);
 const chosen=reports.find(r=>r.name===active);
 const [name,rename]=useState(chosen?.name??'');
 const [cols,select]=useState<string[]>(chosen?.cols??['remaining','remaining:overdue','plan:unplanned','completed']);
 const [persons,split]=useState(chosen?.persons??true);
 const rows=persons?personRows(data):data.rows;
 const visible=fields.filter(([k])=>cols.includes(k));
 const rest=reports.filter(r=>r.name!==name.trim());
 const persist=()=>{
  const title=name.trim();
  save(JSON.stringify([...rest,{...scope,name:title,cols,persons}]));setActive(title);rename(title);
 };
 return <section className="panel bi-section insight">
  <h2>Мои отчёты</h2>
  <p>Остаток и планы на текущий момент. Выполнено за {scope.period==='week'?'неделю':'сегодня'}. С отчётом сохраняются выбранные сотрудники, подразделение и период.</p>
  <div className="insight-tools">{reports.map(r=><button key={r.name} aria-pressed={r.name===active&&r.period===scope.period&&r.people===scope.people&&r.group===scope.group&&r.persons===persons&&r.cols.join()===cols.join()} onClick={()=>{
   setActive(r.name);rename(r.name);select(r.cols);split(r.persons);apply(r);
  }}>{r.name}</button>)}</div>
  <details><summary>Настроить показатели и сохранить отчёт</summary>
   <div className="insight-choices">{fields.map(([id,label])=><label key={id}><input type="checkbox" checked={cols.includes(id)}
    disabled={cols.includes(id)&&visible.length===1} onChange={e=>select(e.target.checked?[...cols,id]:cols.filter(k=>k!==id))}/>{label}</label>)}</div>
   <div className="insight-tools">
    <button aria-pressed={persons} onClick={()=>split(true)}>По сотрудникам</button>
    <button aria-pressed={!persons} onClick={()=>split(false)}>По структуре</button>
    <input aria-label="Название отчёта" placeholder="Название отчёта" maxLength={54} value={name} onChange={e=>rename(e.target.value)}/>
    <button disabled={!name.trim()||rest.length>=20} onClick={persist}>{rest.length<reports.length?'Обновить отчёт':'Сохранить отчёт'}</button>
    {rest.length>=20&&<small>Сохранено 20 отчётов. Для нового удалите один из сохранённых или обновите существующий.</small>}
    {rest.length<reports.length&&<button onClick={()=>{if(window.confirm('Удалить отчёт «'+name.trim()+'»?')){save(JSON.stringify(rest));rename('');setActive('');}}}>Удалить</button>}
   </div>
  </details>
  <div className="insight-scroll"><table>
   <thead><tr><th>{persons?'Сотрудник':'Подразделение или сотрудник'}</th>{visible.map(([id,label])=><th key={id}>{label}</th>)}</tr></thead>
   <tbody>{[...rows,oneRow(data)].map(({path,numbers,label},i)=><tr key={JSON.stringify(path)}>
    <th scope="row">{i===rows.length?'Итого':fullName(data,path,label)}</th>
    {visible.map(([k,,read])=><td key={k}>{read(numbers)?<button onClick={()=>open(k,path)}>{read(numbers)}</button>:0}</td>)}
   </tr>)}</tbody>
  </table></div>
 </section>;
}
