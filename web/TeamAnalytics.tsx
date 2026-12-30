import {TableNavigation} from './TableNavigation.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {PlanStrip,Heatmap,Hourly,CustomReport} from './AnalyticsInsights.js';
import {orderedItems} from './OrderedItems.js';
import {MoveGrip,ResizeGrip,reorder} from './LayoutTools.js';
import {AnalyticsTile,parseTileSizes} from './AnalyticsTile.js';
import {readFilterSelection,useRememberedFilter,writeFilterSelection} from './remembered-filter.js';
import {AnalyticsPeople} from './AnalyticsPeople.js';
import {ClientPortfolio} from './Crm.js';
import {HelpHint} from './Management.js';
import {useEffect,useState} from 'react';
import {ChartNoAxesCombined,ChevronRight,RefreshCw} from 'lucide-react';
import {analyticsColumns,analyticsDeadlineParts,analyticsMorningProgressParts,type AnalyticsMorning,type AnalyticsColumn,type AnalyticsDay,type AnalyticsLayout,type AnalyticsMetric,
 type AnalyticsOverview,type AnalyticsRow,type AnalyticsWait,type CompletedWork,type RemainingWork} from '../shared/team-analytics.js';
import {useSectionParam,pushSectionStep} from './section-history.js';
import {api} from './api.js';
import {TeamScopeSwitch} from './TeamScopeSwitch.js';
import type {WorkspaceLabelKey} from '../shared/workspace-labels.js';
import './team-analytics.css';

type Period='day'|'week';
const dateLong=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',weekday:'long',day:'numeric',month:'long'});
const dateShort=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short'});
const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'});
const dayDate=(iso:string)=>new Date(iso+'T12:00:00+03:00');
type OpenMetric=(metric:AnalyticsMetric,group?:string|string[],wait?:AnalyticsWait)=>void;
const deadlineParts=analyticsDeadlineParts;
type DeadlinePart=typeof deadlineParts[number];

function Summary({title,total,children,bar,positive=false,open}:{
 title:React.ReactNode;total:number;children:React.ReactNode;bar?:React.ReactNode;positive?:boolean;open:()=>void;
}){
 return <section className={'panel bi-summary'+(positive?' bi-positive':'')}>
  <div className="bi-summary-title"><h2>{title}</h2><strong>{total>0?<button type="button" className="bi-number-link" onClick={open}>{total}</button>:total}</strong></div>
  {bar}
  <dl>{children}</dl>
 </section>;
}

function DeadlineBar({work}:{work:RemainingWork}){
 return <div className="bi-deadline-bar" aria-hidden="true">
  {deadlineParts.filter(part=>work[part]>0).map(part=><span key={part} data-tone={part} style={{flexGrow:work[part]}}/>)}
 </div>;
}
function CompletedBar({work}:{work:CompletedWork}){
 return <DeadlineBar work={work}/>;
}
function Measure({label,value,urgent=false,tone,open}:{label:string;value:number;urgent?:boolean;tone?:DeadlinePart;open?:()=>void}){
 return <div className={urgent&&value?'bi-urgent':undefined}>
  <dt>{tone&&<i className="bi-deadline-dot" data-tone={tone} aria-hidden="true"/>}
   {open&&value>0?<button type="button" className="bi-measure-link" onClick={open}>{label}</button>:label}</dt><dd>{value}</dd>
 </div>;
}
function Remaining({title,work,nextLabel,open}:{title:React.ReactNode;work:RemainingWork;nextLabel:string;open:OpenMetric}){
 const labels=['Просрочено','Крайний срок сегодня',nextLabel,'Позднее','Без крайнего срока'];
 return <Summary title={title} total={work.total} open={()=>open('remaining')} bar={<DeadlineBar work={work}/>}>
  {deadlineParts.map((part,i)=><Measure key={part} label={labels[i]} value={work[part]} tone={part} urgent={part==='overdue'} open={()=>open(`remaining:${part}`)}/>)}
 </Summary>;
}
function Completed({title,work,period,nextLabel,open}:{title:React.ReactNode;work:CompletedWork;period:Period;nextLabel:string;open:OpenMetric}){
 const week=period==='week';
 const labels=['Выполнено после крайнего срока',week?'Со сроком в день выполнения':'Крайний срок сегодня',
  week?'Со сроком до следующего рабочего дня':nextLabel,'Позднее','Без крайнего срока'];
 return <Summary title={title} total={work.total} open={()=>open('completed')} bar={<CompletedBar work={work}/>} positive>
  {deadlineParts.map((part,i)=><Measure key={part} label={labels[i]} value={work[part]} tone={part} open={()=>open(`completed:${part}`)}/>)}
 </Summary>;
}

function Morning({work,nextLabel,open}:{work:AnalyticsMorning;nextLabel:string;open:OpenMetric}){
 const deadlineLabels=['Просрочено к 09:00','Крайний срок сегодня',nextLabel,'Позднее','Без крайнего срока'];
 const progressLabels={completed:'Выполнено',review:'На приёмке',rescheduled:'Изменён крайний срок',
  discussed:'Комментарии и объяснения',other:'Другие действия',untouched:'Без действий с 09:00'};
 const percent=work.total?Math.round(work.worked/work.total*100):0;
 return <>
  <dl className="bi-morning">
   <Measure label="Было в 09:00" value={work.total} open={()=>open('morning')}/>
   <Measure label="Проработано с 09:00" value={work.worked} open={()=>open('worked')}/>
   <Measure label="Из утренних без действий" value={work.untouched} open={()=>open('untouched')}/>
  </dl>
  <div className="bi-morning-details">
   <div className="bi-morning-detail">
    <h3>Крайние сроки на 09:00</h3>
    <DeadlineBar work={work.deadlines}/>
    <dl className="bi-morning-legend">{deadlineParts.map((part,i)=><Measure key={part} label={deadlineLabels[i]}
     value={work.deadlines[part]} tone={part} urgent={part==='overdue'} open={()=>open(`morning:${part}`)}/>)}</dl>
   </div>
   <div className="bi-morning-detail">
    <div className="bi-section-heading"><h3>Работа с утренними задачами</h3><span className="bi-morning-percent">{percent}% проработано</span></div>
    <div className="bi-deadline-bar bi-progress-bar" aria-hidden="true">{analyticsMorningProgressParts.filter(part=>work.progress[part]>0)
     .map(part=><span key={part} data-progress={part} style={{flexGrow:work.progress[part]}}/>)}</div>
    <dl className="bi-morning-legend">{analyticsMorningProgressParts.map(part=><div key={part}>
     <dt><i className="bi-deadline-dot" data-progress={part} aria-hidden="true"/>
      {work.progress[part]>0?<button type="button" className="bi-measure-link" onClick={()=>open(`morning-progress:${part}`)}>{progressLabels[part]}</button>:progressLabels[part]}</dt>
     <dd>{work.progress[part]}</dd>
    </div>)}</dl>
   </div>
  </div>
  <p className="bi-morning-note">Каждая утренняя задача учитывается один раз. Завершение и приёмка показаны отдельно от переноса срока и обсуждения.
   Другие действия — ознакомление, планирование, редактирование и решения по согласованиям. Нажмите на показатель, чтобы открыть задачи.</p>
 </>;
}

function WeekChart({days,date}:{days:AnalyticsDay[];date:string}){
 const top=Math.max(1,...days.map(day=>day.completed));
 return <section className="panel bi-section">
  <h2>Выполнено по дням</h2>
  <ul className="bi-chart">{days.map(day=><li key={day.date} aria-label={dateLong.format(dayDate(day.date))+' · выполнено '+day.completed}>
   <strong>{day.completed}</strong>
   <div className="bi-bar-track" aria-hidden="true"><span style={{height:day.completed/top*100+'%'}}/></div>
   <span>{day.date===date?'Сегодня':dateShort.format(dayDate(day.date))}</span>
  </li>)}</ul>
 </section>;
}

const defaultWidths:Record<AnalyticsColumn,number>={person:225,remaining:145,overdue:124,today:116,next:135,later:100,
 withoutDeadline:117,completed:145,approvals:150,review:122,unplanned:155,planOverdue:161,planToday:160};
function Teams({userId,rows,breakdown,period,nextLabel,onGroup,open,widths,resize,title}:{userId:string;
 rows:AnalyticsRow[];breakdown:AnalyticsRow[];period:Period;nextLabel:string;onGroup:(path:string[])=>void;open:OpenMetric;
 widths:AnalyticsLayout;resize:(column:AnalyticsColumn|null,width:number|null,commit?:boolean)=>void;title:React.ReactNode;
}){
 const [expanded,setExpanded]=useState(false),[byPerson,setByPerson]=useState(false);
 const [opened,setOpened]=useState<string[]>([]);
 const [columnOrder,setColumnOrder]=useRememberedFilter(userId,'analytics-columns-order','',true);
 const ids=orderedItems(analyticsColumns,columnOrder);
 const children=new Map<string,AnalyticsRow[]>(),names=new Map<string,string>();
 const rowId=(path:string[])=>path.join('|');
 for(const row of breakdown){
  const parent=rowId(row.path.slice(0,-1));
  children.set(parent,[...(children.get(parent)??[]),row]);
  names.set(rowId(row.path),row.label);
 }
 const available=byPerson?breakdown.filter(row=>row.key.startsWith('person:')):rows;
 const roots=expanded?available:available.slice(0,8);
 const childrenOf=(row:AnalyticsRow)=>children.get(rowId(row.path))??[];
 const flatten=(items:AnalyticsRow[],depth=0):{row:AnalyticsRow;depth:number}[]=>items.flatMap(row=>[
  {row,depth},...(opened.includes(rowId(row.path))?flatten(childrenOf(row),depth+1):[]),
 ]);
 const shown=byPerson?roots.map(row=>({row,depth:0})):flatten(roots);
 const labels=['Сотрудник или подразделение','Осталось к выполнению','Просрочено','Срок сегодня',nextLabel,
  'Позднее','Без срока',period==='week'?'Выполнено за неделю':'Выполнено сегодня','На согласовании','Ждёт приёмки',
  'Без планируемого дня работы','Планируемый день работы прошёл','Запланировано на сегодня'];
 const columns=ids.map(id=>{
  const index=analyticsColumns.indexOf(id);
  return {id,index,label:labels[index],width:widths[id]??defaultWidths[id]};
 });
 const tones=[null,'overdue','today','nextWorkday',null,null,'completed'];
 const metrics:AnalyticsMetric[]=['remaining',...deadlineParts.map(part=>`remaining:${part}` as const),'completed','approvals','review',
  'plan:unplanned','plan:overdue','plan:today'];
 return <section className="panel bi-section">
  <div className="bi-section-heading"><h2>{title}</h2>
   <div className="bi-segmented" role="group" aria-label="Группировка аналитики">
    <button type="button" aria-pressed={!byPerson} onClick={()=>{setByPerson(false);setExpanded(false);}}>По подразделениям</button>
    <button type="button" aria-pressed={byPerson} onClick={()=>{setByPerson(true);setExpanded(false);}}>По сотрудникам</button>
   </div>
   {(columnOrder||Object.keys(widths).length>0)&&<button type="button" className="text-button" onClick={()=>{setColumnOrder('');resize(null,null,true);}}>Сбросить столбцы</button>}
  </div>
  <div className="bi-table-wrap"><TableNavigation/><table className="bi-table layout-table" style={{width:columns.reduce((sum,column)=>sum+column.width,0)}}>
   <colgroup>{columns.map(column=><col key={column.id} style={{width:column.width}}/>)}</colgroup>
   <thead><tr>{columns.map(column=><th scope="col" key={column.id} data-place={column.id}>
    <MoveGrip id={column.id} label={column.label} items={ids}
     move={(from,to)=>setColumnOrder(reorder(ids,ids,from,to).join(','))}>{column.label}</MoveGrip>
    <ResizeGrip label={column.label} min={column.id==='person'?115:64} max={600} value={column.width}
     save={width=>resize(column.id,width,true)} reset={()=>resize(column.id,defaultWidths[column.id],true)}/>
   </th>)}</tr></thead>
   <tbody>{shown.map(({row,depth})=>{
    const {remaining,completed,approvals,review,planning}=row.numbers;
    const values=[remaining.total,...deadlineParts.map(part=>remaining[part]),completed.total,approvals,review,
     planning?.unplanned??0,planning?.overdue??0,planning?.today??0];
    const key=rowId(row.path),expandedRow=opened.includes(key);
    const caption=[byPerson?names.get(rowId(row.path.slice(0,-1))):null,row.caption].filter(Boolean).join(' · ');
    return <tr key={key}>
     {columns.map(({id,index:position})=>{
      if(id==='person')return <th key={id} scope="row"><div className="bi-team-row" style={{paddingInlineStart:depth*14}}>
      {!byPerson&&childrenOf(row).length>0&&<button type="button" className="text-button bi-team-expand" aria-expanded={expandedRow}
       aria-label={(expandedRow?'Свернуть ':'Раскрыть ')+row.label} onClick={()=>setOpened(keys=>expandedRow?keys.filter(item=>item!==key):[...keys,key])}>
       <ChevronRight size={15} aria-hidden="true"/></button>}
      <button type="button" className="bi-team-name" onClick={()=>onGroup(row.path)}>
       <span>{row.label}{caption&&<small>{caption}</small>}</span>
      </button></div><PlanStrip n={row.numbers}/></th>
     const index=position-1,value=values[index];
     return <td key={id} data-metric={value?tones[index]??undefined:undefined}>
      {value>0?<button className="bi-number-link" type="button" aria-label={row.label+' · '+labels[index+1]+' · '+value}
       onClick={()=>open(metrics[index],row.path)}>{value}</button>:0}
      {index===0&&<DeadlineBar work={remaining}/>}{index===6&&<CompletedBar work={completed}/>}
     </td>;})}
    </tr>;
   })}</tbody>
  </table></div>
  {!shown.length&&<p className="muted">Сотрудники в этой выборке не найдены.</p>}
  {available.length>8&&<button type="button" className="text-button bi-expand" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
   {expanded?'Свернуть':'Показать все · '+available.length}
  </button>}
 </section>;
}

const waitingLabels={approval:'Согласование',clarification:'Ответ на уточнение',review:'Приёмка результата',assignment:'Планирование'};
function age(since:string|null,now:string){
 if(!since)return 'Время ожидания неизвестно';
 const minutes=Math.max(0,Math.floor((Date.parse(now)-Date.parse(since))/60000));
 const hours=Math.floor(minutes/60);
 return hours>=24?`Ждёт ${Math.floor(hours/24)} д ${hours%24} ч`:hours?`Ждёт ${hours} ч ${minutes%60} мин`:
  minutes?`Ждёт ${minutes} мин`:'Меньше минуты';
}

const blockLabels={remaining:'Осталось к выполнению',completed:'Выполнено',review:'Согласование и приёмка',planning:'Планирование',
 morning:'Срез на 09:00',waiting:'Где ждут следующего шага',week:'Динамика за неделю',teams:'Подразделения и сотрудники',heat:'Загрузка на 14 дней',hourly:'Сегодня по часам',report:'Мои отчёты',clients:'Клиенты'} as const;
const analyticsBlocks=Object.keys(blockLabels) as (keyof typeof blockLabels)[];
export function TeamAnalytics({userId,splitTeams=false,onTasks,renderTitle,editButton}:{
 userId:string;splitTeams?:boolean;onTasks:(params:Record<string,string>)=>void;
 renderTitle:(key:WorkspaceLabelKey,fallback:string)=>React.ReactNode;editButton?:React.ReactNode;
}){
 const [blockOrder,setBlockOrder]=useRememberedFilter(userId,'analytics-block-order','',true);
 const order=orderedItems(analyticsBlocks,blockOrder);
 const [savedTiles,setTiles]=useRememberedFilter(userId,'analytics-tile-sizes','{}',true);
 const tiles=parseTileSizes(savedTiles);
 const [periodParam,changePeriod]=useSectionParam('period'),[group,changeGroup]=useSectionParam('analytics-group');
 const [people,changePeople]=useSectionParam('analytics-people');
 const selectedPeople=readFilterSelection(people);
 const period:Period=periodParam==='week'?'week':'day';
 const selection=group.split('|').filter(Boolean);
 const setPeriod=(value:Period)=>changePeriod(value==='day'?'':value);
 const setSelection=(path:string[])=>changeGroup(path.join('|'));
 const [loaded,setLoaded]=useState<{key:string;data:AnalyticsOverview}|null>(null);
 const [error,setError]=useState(''),[refreshing,setRefreshing]=useState(true),[request,setRequest]=useState(0);
 const [widths,setWidths]=useState<AnalyticsLayout>({}),[layoutError,setLayoutError]=useState('');
 const [showAllWaiting,setShowAllWaiting]=useState(false);
 const query=new URLSearchParams({period});selection.forEach(part=>query.append('group',part));
 selectedPeople.forEach(person=>query.append('employee',person));
 const key=query.toString();
 const open:OpenMetric=(metric,part,wait)=>onTasks({
  'analytics-metric':metric,'analytics-period':period,'analytics-group':(Array.isArray(part)?part:part?[...selection,part]:selection).join('|'),
  ...(people?{'analytics-people':people}:{}),
  ...(wait?{'analytics-person':wait.userId,'analytics-stage':wait.stage}:{})
 });
 useEffect(()=>{
  let active=true;
  void api<AnalyticsLayout>('/analytics/layout').then(layout=>{if(active)setWidths(layout);}).catch(()=>{});
  return()=>{active=false;};
 },[]);
 function resize(column:AnalyticsColumn|null,width:number|null,commit=false){
  setWidths(old=>column&&width?{...old,[column]:width}:{});
  if(commit){
   setLayoutError('');
   void api('/analytics/layout','PUT',{column,width}).catch(()=>setLayoutError('Не удалось сохранить ширину столбцов. Повторите изменение.'));
  }
 }
 useEffect(()=>{
  const timer=setInterval(()=>{if(document.visibilityState==='visible')setRequest(n=>n+1)},60000);
  return()=>clearInterval(timer);
 },[]);
 useEffect(()=>{
  let alive=true;
  setRefreshing(true);setError('');
  api<AnalyticsOverview>('/analytics/overview?'+key,'GET',undefined,{timeout:12000})
   .then(data=>{if(alive)setLoaded({key,data})}).catch(e=>{if(alive)setError(e.message)})
   .finally(()=>{if(alive)setRefreshing(false)});
  return()=>{alive=false};
 },[key,request]);

 const data=loaded?.key===key?loaded.data:null;
 const scope=data?.scope??loaded?.data.scope??'Аналитика';
 const weekend=data?+dayDate(data.nextWorkday)-(+dayDate(data.date))>86400000:false;
 const nextLabel=weekend?'Крайний срок до конца понедельника':'Крайний срок завтра';
 const dateSpan=data&&period==='week'&&data.days.length>1?
  dateShort.format(dayDate(data.days[0].date))+' — '+dateShort.format(dayDate(data.date)):data?dateLong.format(dayDate(data.date)):'';
 return <div className="bi-workspace">
  <header className="panel bi-header">
   <div className="bi-header-left"><ChartNoAxesCombined size={23} aria-hidden="true"/><div>
    <h1>{data?.path.at(-1)?.label??renderTitle('analytics','Аналитика')}</h1>{dateSpan&&<p>{dateSpan} · МСК</p>}
   </div></div>
   <div className="bi-header-actions">
    <div className="bi-segmented" role="group" aria-label="Период аналитики">
     <button type="button" aria-pressed={period==='day'} onClick={()=>setPeriod('day')}>Сегодня</button>
     <button type="button" aria-pressed={period==='week'} onClick={()=>setPeriod('week')}>Неделя</button>
    </div>
    <button type="button" className="icon-button" onClick={()=>setRequest(n=>n+1)} disabled={refreshing} aria-label="Обновить аналитику">
     <RefreshCw size={17}/>
    </button>
    {editButton}
   </div>
  </header>
  {splitTeams&&<TeamScopeSwitch
   value={selection[0]==='sales:my-team'?'team':selection[0]==='sales:branches'?'sales':'all'}
   base={{id:'all',label:'Общая сводка'}}
   onChange={team=>setSelection(team==='all'?[]:[team==='team'?'sales:my-team':'sales:branches'])}/>}
  <FilterPresets scope="analytics" current={{period,group,people}} active={!!(group||people||period==='week')}
   apply={p=>pushSectionStep({period:p.period,'analytics-group':p.group,'analytics-people':p.people})}
   reset={()=>pushSectionStep({period:null,'analytics-group':null,'analytics-people':null})}/>
  {data&&<div className="bi-context-line">
   {data.path.length>0&&<nav aria-label="Текущая область">
    <button type="button" onClick={()=>setSelection([])}>{scope}</button>
    {data.path.map((group,i)=><span key={group.key}><ChevronRight size={13} aria-hidden="true"/>
     {i<data.path.length-1?<button type="button" onClick={()=>setSelection(selection.slice(0,i+1))}>{group.label}</button>:group.label}
    </span>)}
   </nav>}
   <span>Данные на {clock.format(new Date(data.generatedAt))} МСК</span>
  </div>}
  {error&&<p className="alert error" role="alert">{error}{selection.length>0&&<button type="button" className="text-button" onClick={()=>setSelection([])}>К общей сводке</button>}</p>}
  {!data&&!error&&<p className="panel bi-section" role="status">Загружаем аналитику…</p>}
  {data&&<>
   <AnalyticsPeople userId={userId} directory={data.directory} selected={selectedPeople}
    change={ids=>changePeople(ids.length?writeFilterSelection(ids):'')} open={setSelection}/>
   <div className="layout-help">
    <span>Перетаскивайте блоки за точки, меняйте размер за угол</span>
    <HelpHint text="В таблице потяните заголовок, чтобы переставить столбец, или его правый край, чтобы изменить ширину. Двойной щелчок по границе или углу вернёт исходный размер. Esc отменяет перетаскивание."/>
    {(blockOrder||savedTiles!=='{}')&&<button type="button" className="text-button" onClick={()=>{setBlockOrder('');setTiles('{}');}}>Вернуть исходный вид блоков</button>}
   </div>
   {layoutError&&<p role="alert" className="alert error">{layoutError}</p>}
   <div className="bi-block-order">
   {order.filter(id=>id==='morning'?period==='day':id==='week'?period==='week':id==='teams'?data.rows.length>0:id==='clients'?data.path.length===0:true)
    .map((id,index,visible)=>{
     const pair=id==='remaining'?'completed':id==='completed'?'remaining':null;
     const paired=pair&&Math.abs(index-visible.indexOf(pair))===1&&visible.includes(pair);
     const size=tiles[id]??{};
     return <AnalyticsTile key={id} id={id} label={blockLabels[id]} items={visible}
      move={(from,to)=>setBlockOrder(reorder(order,visible,from,to).join(','))}
      size={{...size,span:size.span??(paired?6:12)}}
      save={next=>{
       const sizes={...tiles,[id]:next};
       if(pair&&paired&&next.span!==size.span){
        sizes[pair]={...tiles[pair],span:next.span==null?undefined:next.span<=8?12-next.span:12};
       }
       setTiles(JSON.stringify(sizes));
      }}>
    {id==='remaining'&&<Remaining title={renderTitle('analytics.remaining','Осталось к выполнению')} work={data.numbers.remaining} nextLabel={nextLabel} open={open}/>}
    {id==='completed'&&<Completed title={period==='week'?renderTitle('analytics.completedWeek','Выполнено за неделю'):renderTitle('analytics.completedDay','Выполнено сегодня')}
     work={data.numbers.completed} period={period} nextLabel={nextLabel} open={open}/>}
    {id==='review'&&<dl className="panel bi-waiting" aria-label="Задачи, по которым ждут решения">
    <Measure label="На согласовании" value={data.numbers.approvals} open={()=>open('approvals')}/>
    <Measure label="Ждёт приёмки" value={data.numbers.review} open={()=>open('review')}/>
    <HelpHint text="В «Осталось к выполнению» входят будущие задачи и задачи без срока. Задачи на согласовании и приёмке показаны отдельно."/>
   </dl>}
   {id==='planning'&&<section className="panel bi-section">
    <div className="bi-section-heading"><h2>Планирование</h2>
     <button type="button" className="bi-number-link" onClick={()=>open('remaining')}>Осталось к выполнению · {data.numbers.remaining.total}</button>
    </div>
    <PlanStrip n={data.numbers} open={open}/>
   </section>}
   {id==='morning'&&period==='day'&&<section className="panel bi-section">
    <div className="bi-section-heading"><h2>{renderTitle('analytics.morning','Срез на 09:00 МСК')}</h2>
     <HelpHint text="Состав и крайние сроки зафиксированы на 09:00 по истории незавершённых задач. Полоска справа показывает текущее состояние проработанных утренних задач. Новые задачи после 09:00 в срез не входят; отменённые действия не засчитываются."/>
    </div>
    {data.morning?<Morning work={data.morning} nextLabel={nextLabel} open={open}/>:<p className="muted">Срез на 09:00 пока недоступен.</p>}
   </section>}
   {id==='waiting'&&<section className="panel bi-section">
    <h2>{renderTitle('analytics.waiting','Где ждут следующего шага')}</h2>
    {data.waiting.length===0?<p className="muted">В этой области сейчас нет задач в ожидании.</p>:
     <ul className="bi-wait-list">{(showAllWaiting?data.waiting:data.waiting.slice(0,6)).map(wait=><li key={wait.stage+':'+wait.userId}>
      <button type="button" onClick={()=>open('waiting',undefined,wait)}><strong>{wait.name}</strong><span>{waitingLabels[wait.stage]} · {wait.count}</span>
       <small>{age(wait.oldest,data.generatedAt)}</small><ChevronRight size={15} aria-hidden="true"/></button>
     </li>)}</ul>}
    {data.waiting.length>6&&<button type="button" className="text-button bi-expand" onClick={()=>setShowAllWaiting(!showAllWaiting)}>
     {showAllWaiting?'Свернуть':'Показать все · '+data.waiting.length}</button>}
   </section>}
   {id==='week'&&period==='week'&&<WeekChart days={data.days} date={data.date}/>}
   {id==='teams'&&data.rows.length>0&&<Teams userId={userId} key={key} rows={data.rows} breakdown={data.breakdown??data.rows} period={period} nextLabel={nextLabel} onGroup={setSelection}
    widths={widths} resize={resize} title={renderTitle('analytics.teams','По подразделениям и сотрудникам')} open={open}/>}
   {id==='heat'&&<Heatmap data={data} choose={setSelection}/>}
   {id==='hourly'&&<Hourly data={data}/>}
   {id==='report'&&<CustomReport userId={userId} data={data} scope={{period,group,people}} open={open}
     apply={p=>pushSectionStep({period:p.period,'analytics-group':p.group,'analytics-people':p.people})}/>}
   {id==='clients'&&data.path.length===0&&<ClientPortfolio/>}
   </AnalyticsTile>;})}
   </div>
   {data.rows.length===0&&data.path.length===0&&<p className="panel bi-section muted">В вашей области сейчас нет задач для этой сводки.</p>}
   {period==='week'&&data.partialHistory&&<small className="bi-coverage">История за неделю покрыта частично{data.historyFrom?' · учёт с '+dateShort.format(new Date(data.historyFrom)):''}.</small>}
  </>}
 </div>;
}
