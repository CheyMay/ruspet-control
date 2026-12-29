import {FilterPresets} from './TaskFilterPresets.js';
import {DataTable} from './DataTable.js';
import {TeamPlanFact} from './DailyPlanFact.js';
import {BitrixExchangeQueue,exchangeLabels,type ExchangeQueue} from './BitrixExchangeQueue.js';
import {SearchFilter} from './SearchFilter.js';
import {useEffect,useState} from 'react';
import type {PilotMonitoringData} from '../server/pilot-monitoring.js';
import {businessDay} from '../shared/queues.js';
import {TaskId} from './TaskId.js';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import './pilot-monitoring.css';

const metrics=[
 ['active','В работе'],['awaiting','Не ознакомлены'],['unplanned','Без плана'],['today','В плане сегодня'],
 ['done','Закрыто сегодня'],['selfCreated','Поставил себе сегодня'],['overdue','Просрочено'],['pastDeadline','План после срока'],
] as const;
type Metric=typeof metrics[number][0];
const stamp=(value:string|null)=>value?moscowTimestamp(value):'Нет записей';

export function PilotMonitoring({open,refreshKey,canManageExchange}:{open:(id:string)=>void;refreshKey?:string|null;canManageExchange:boolean}){
 const [exchange,setExchange]=useState<ExchangeQueue|null>(null);
 const [managerSelection,selectManager]=useState<{id:string;metric:Metric}|null>(null);
 const [answerDay,setAnswerDay]=useState('');
 const [data,setData]=useState<PilotMonitoringData|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let current=true;
  const load=async()=>{
   setBusy(true);
   try{
    const result=await api<PilotMonitoringData>('/pilot/monitoring'+(answerDay?'?day='+answerDay:''),'GET',undefined,{timeout:8000});
    if(current){setData(result);setError('');}
   }catch(error){if(current)setError((error as Error).message);}
   finally{if(current)setBusy(false);}
  };
  void load();
  const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},60000);
  return()=>{current=false;clearInterval(timer);};
 },[refresh,answerDay,refreshKey]);
 const bitrix=data?.sync.bitrix;
 const [branch,setBranch]=useState(''),[delegationBranch,setDelegationBranch]=useState<string|null>(null);
 const delayed=(at:string|null)=>!!(data&&at&&Date.parse(data.checkedAt)-Date.parse(at)>15*60000);
 const branches=[...new Set(data?.managers.map(person=>person.branch)??[])];
 const selected=data?.managers.find(person=>person.id===managerSelection?.id&&(!branch||branch===person.branch));
 const selectedMetric=managerSelection?.metric;
 function exchangeCount(queue:ExchangeQueue){
  const count=Number(bitrix?.[queue]??0);
  return canManageExchange&&count>0?<button className="text-button" type="button" aria-expanded={exchange===queue}
   aria-label={exchangeLabels[queue]+' · '+count} onClick={()=>setExchange(exchange===queue?null:queue)}>{count}</button>:count;
 }
 return <section className="panel pilot-monitoring">
  <header className="panel-heading"><div><h2>Мониторинг</h2><p>{data?'Данные на '+stamp(data.checkedAt):'Обмен с Битрикс24 и работа по задачам'}</p></div>
   <button className="button secondary" type="button" disabled={busy} onClick={()=>setRefresh(count=>count+1)}>Обновить</button></header>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {!data&&!error&&<p role="status">Читаем состояние обмена и журнала…</p>}
  {data&&bitrix&&<>
   <h3>Обмен с Битрикс24</h3>
   <div className="pilot-monitor-grid">
    <section><h4>Битрикс → РУСПЭТ · {bitrix.eventsEnabled?'Приём включён':'Приём выключен'}</h4><dl>
     <dt>Последнее полученное событие</dt><dd>{stamp(bitrix.lastEvent)}</dd>
     <dt>Последнее обработанное обновление</dt><dd>{stamp(bitrix.lastInbound)}</dd>
     <dt>Ожидают / ошибки</dt><dd>{exchangeCount('inboundWaiting')} / {exchangeCount('inboundErrors')}</dd>
     <dt>Состояние обработки</dt><dd>{!bitrix.eventsEnabled?'Приём выключен':bitrix.inboundErrors?'Есть ошибки обработки':delayed(bitrix.oldestTaskRefresh)?'Очередь старше 15 мин':bitrix.inboundWaiting?'Есть очередь':bitrix.lastInbound?'Очередь пуста':'Обработанных событий пока нет'}</dd>
     <dt>Самая ранняя запись в очереди</dt><dd>{stamp(bitrix.oldestTaskRefresh)}</dd>
    </dl></section>
    <section><h4>РУСПЭТ → Битрикс · {bitrix.writesEnabled?'Запись включена':'Запись выключена'}</h4><dl>
     <dt>Последний успешный ответ REST</dt><dd>{stamp(bitrix.lastSuccess)}</dd>
     <dt>Последняя подтверждённая запись</dt><dd>{stamp(bitrix.lastWrite)}</dd>
     <dt>Ожидают / ошибки / исход неизвестен</dt><dd>{exchangeCount('outboundWaiting')} / {exchangeCount('outboundErrors')} / {exchangeCount('outboundUncertain')}</dd>
     <dt>Самая ранняя запись в очереди</dt><dd>{stamp(bitrix.oldestOutbound)}</dd>
     <dt>Состояние записи</dt><dd>{!bitrix.writesEnabled?'Запись выключена':bitrix.outboundErrors?'Есть ошибки записи':bitrix.outboundUncertain?'Нужно проверить исход записи':delayed(bitrix.oldestOutbound)?'Очередь старше 15 мин':bitrix.outboundWaiting?'Есть очередь':bitrix.lastWrite?'Очередь пуста':'Подтверждённых записей пока нет'}</dd>
     <dt>Последняя проверка связанной задачи</dt><dd>{stamp(bitrix.lastCheck)}</dd>
    </dl></section>
    <section><h4>Сверка</h4><dl>
     <dt>Последняя загрузка выгрузки</dt><dd>{stamp(data.archive.importedAt)}{data.archive.fileName&&' · '+data.archive.fileName}</dd>
     <dt>Строк в последней выгрузке</dt><dd>{data.archive.sourceRows??'—'}</dd>
     <dt>Снимки задач / связаны / без связи</dt><dd>{bitrix.staged} / {bitrix.linked} / {data.archive.unlinked}</dd>
     <dt>Конфликты по связанным задачам</dt><dd>{exchangeCount('conflicts')}</dd>
     <dt>Последний снимок Битрикса</dt><dd>{stamp(data.archive.lastSnapshot)}</dd>
    </dl></section>
   </div>
   {canManageExchange&&exchange&&<BitrixExchangeQueue key={exchange} queue={exchange} open={open}
    refreshKey={data.checkedAt} close={()=>setExchange(null)} updated={()=>setRefresh(count=>count+1)}/>}
   <div className="panel-heading pilot-monitor-heading"><h3>Работа менеджеров</h3>{branches.length>1&&<SearchFilter label="Филиал" value={branch} onChange={setBranch}
    empty={{value:'',label:'Все филиалы'}} options={branches.map(value=>({value,label:value}))}/>}</div>
   <FilterPresets scope="monitoring" current={{branch}} active={!!branch} reset={()=>setBranch('')} apply={p=>setBranch(p.branch)}/>
   <div className="pilot-monitor-table" role="region" aria-label="Работа менеджеров" tabIndex={0}><DataTable name="monitor" labels={['Менеджер','Последнее действие',...metrics.map(([,label])=>label)]} defaults={[195,198]}>{data.managers.filter(person=>!branch||branch===person.branch).map(person=><tr key={person.id}>
    <th scope="row">{person.name}<small>{person.branch}</small></th>
    <td>{person.lastAction??'Нет действий'}{person.lastAt&&<small>{stamp(person.lastAt)}</small>}</td>
    {metrics.map(([metric,label])=><td key={metric}>{person[metric]>0?<button className="text-button" type="button"
     aria-label={person.name+' · '+label+' · '+person[metric]} aria-expanded={selected?.id===person.id&&selectedMetric===metric}
     onClick={()=>selectManager(selected?.id===person.id&&selectedMetric===metric?null:{id:person.id,metric})}>{person[metric]}</button>:0}</td>)}
   </tr>)}</DataTable></div>
   {selected&&selectedMetric&&<section aria-label="Задачи по показателю">
    <h4>{selected.name} · {metrics.find(([key])=>key===selectedMetric)?.[1]}</h4>
    {selected[selectedMetric]===0&&<p>В этой выборке задач больше нет.</p>}
    <ul>{selected.tasks.filter(task=>task.metrics.includes(selectedMetric)).map(task=><li key={task.id}>
     <TaskId number={task.number}/> · <button className="text-button" onClick={()=>open(task.id)}>{task.title}</button>
     {task.deadline&&<small> · Крайний срок {stamp(task.deadline)}</small>}
    </li>)}</ul>
   </section>}
   <TeamPlanFact people={data.managers.filter(person=>!branch||branch===person.branch)} open={open} refreshKey={data.checkedAt}/>
   <h3>Делегирование задач аналитиков</h3>
   <div className="pilot-monitor-table" role="region" aria-label="Делегирование задач аналитиков" tabIndex={0}><DataTable name="delegation" labels={['Филиал','Рукфил','Без поручения','Самая ранняя без поручения','Последнее делегирование']} defaults={[160,150,170,170,180]}>{data.delegation.filter(item=>!branch||branch===item.branch).map(item=><tr key={item.branch}><th scope="row">{item.branch}</th><td>{item.lead??'Не назначен'}</td>
    <td>{item.pending?<button className="text-button" aria-expanded={delegationBranch===item.branch} onClick={()=>setDelegationBranch(delegationBranch===item.branch?null:item.branch)}>{item.pending}</button>:0}</td><td>{stamp(item.oldestAt)}</td><td>{stamp(item.lastAt)}</td></tr>)}</DataTable></div>
   {delegationBranch!==null&&<section><h4>Без поручения · {delegationBranch}</h4>
    {data.delegation.find(row=>row.branch===delegationBranch)?.items.map(task=><p key={task.id}>
     <button className="text-button" onClick={()=>open(task.id)}>#{task.number} · {task.title}</button>
     <br/><small>{task.reason} · Поставлена {stamp(task.createdAt)} · Крайний срок {task.deadline?stamp(task.deadline):'не задан'}</small>
     {task.clarification&&<><br/><small>{task.clarification}</small></>}
    </p>)}
   </section>}
   <h3>Точки контроля</h3>
   <div className="pilot-monitor-grid">
    {([['Утро · просрочки',data.controls.morning],['День · ознакомление',data.controls.day],['План · повторная проверка',data.controls.planning]] as const).map(([label,items])=><section key={label}>
     <h4>{label}</h4>{items.filter(task=>!branch||branch===task.branch).length?<ul>{items.filter(task=>!branch||branch===task.branch).map(task=><li key={task.id}>
      <button className="text-button" onClick={()=>open(task.id)}>#{task.number} · {task.title}</button><br/><small>{task.reason} · Проверка {stamp(task.nextAt)}</small>
     </li>)}</ul>:<p>Открытых действий нет.</p>}
    </section>)}
    <section><h4>Вечер · просьбы клиентов</h4>
     <label>День ответов <input type="date" max={businessDay(new Date())} value={answerDay||data.answerDay} onChange={event=>setAnswerDay(event.target.value)}/></label>
     {!data.checks.length?<p>За выбранный день вопросов нет.</p>:<ul>
     {data.checks.filter(row=>!branch||branch===row.branch).map(row=><li key={row.id}><strong>{row.name}</strong> · {row.hasRequests===null?'Не ответил':row.hasRequests?row.taskIds.length?'Есть задачи':'Нужно связать задачи':'Новых просьб нет'}
      {row.answeredAt&&<small> · {stamp(row.answeredAt)}</small>}
      {data.controls.evening.filter(check=>check.id===row.id).map(check=><small key={check.id}> · Проверка {stamp(check.nextAt)}</small>)}
      {row.tasks.map(task=><div key={task.id}><button className="text-button" onClick={()=>open(task.id)}>#{task.number} · {task.title}</button></div>)}
     </li>)}</ul>}</section>
   </div>
  </>}
 </section>;
}
