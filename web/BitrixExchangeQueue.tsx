import {Fragment,useEffect,useState} from 'react';
import type {ExchangeComparison,ExchangeOperations,exchangeQueues} from '../server/bitrix-monitoring.js';
import {api} from './api.js';
import {TaskId} from './TaskId.js';
import {moscowTimestamp} from './SystemHealth.js';
import {useBitrixReconciliation} from './bitrix-reconciliation.js';

export type ExchangeQueue=typeof exchangeQueues[number];
type Row=ExchangeOperations['rows'][number];
export const exchangeLabels:Record<ExchangeQueue,string>={
 inboundWaiting:'Ожидают обработки из Битрикс24',inboundErrors:'Ошибки приёма из Битрикс24',
 outboundWaiting:'Ожидают записи в Битрикс24',outboundErrors:'Ошибки записи в Битрикс24',
 outboundUncertain:'Исход записи неизвестен',conflicts:'Конфликты по связанным задачам',
};
const states:Record<string,string>={pending:'В очереди',processing:'В обработке',failed:'Ошибка',
 blocked:'Заблокировано',uncertain:'Исход неизвестен',conflict:'Нужна сверка'};
const inboundResources:Record<string,string>={
 task_inbound:'Поля задачи',task_inbound_new:'Новая задача',task_inbound_comments:'Комментарии',task_inbound_results:'Результаты',
 task_inbound_checklist:'Чек-листы',task_inbound_file:'Файлы',task_inbound_preferences:'Настройки задачи',
 'tasks.task.update':'Изменение задачи','tasks.task.result.add':'Запись результата','tasks.task.complete':'Завершение задачи',
 'tasks.task.approve':'Приёмка задачи','tasks.task.add':'Создание задачи',
};
const outboundKinds:Record<string,string>={
 created:'Создание задачи',task_edited:'Изменение задачи',deadline_changed:'Перенос крайнего срока',
 review_submitted:'Отправка на приёмку',task_completed:'Завершение задачи',approval_requested:'Запрос согласования',
 comment:'Добавление комментария',comment_edited:'Изменение комментария',comment_deleted:'Удаление комментария',
 bitrix_checklist_change:'Изменение чек-листа',bitrix_members_change:'Изменение состава участников',
};
const fieldLabels:Record<string,string>={title:'название',description:'описание',deadline:'крайний срок',
 status:'статус',assignee_id:'исполнитель',creator_id:'постановщик',price:'цена',
 bitrix_task_control:'приёмка',result_required:'обязательный результат'};
const plainError=(value:string)=>value.replace(/\b[a-z_]+\b/g,part=>Object.hasOwn(fieldLabels,part)?fieldLabels[part]:part);
const fieldValue=(value:unknown)=>value===null||value===undefined?'—':typeof value==='object'?JSON.stringify(value):String(value);

export function BitrixExchangeQueue({queue,open,updated,refreshKey,close,readOnly=false}:{
 queue:ExchangeQueue;open:(id:string)=>void;updated:()=>void;refreshKey:string;close:()=>void;readOnly?:boolean;
}){
 const [page,setPage]=useState(0),[result,setResult]=useState<ExchangeOperations>();
 const [selection,setSelection]=useState<Row>(),[comparison,setComparison]=useState<ExchangeComparison>();
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [compareError,setCompareError]=useState(''),[reload,setReload]=useState(0);
 const taskRefresh=useBitrixReconciliation();
 const [refreshRow,setRefreshRow]=useState<Row>();
 useEffect(()=>{
  let active=true;
  setLoading(true);
  void api<ExchangeOperations>('/pilot/monitoring/exchange?queue='+queue+'&page='+page).then(value=>{
   if(active){setResult(value);setError('');}
  }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[queue,page,refreshKey,reload]);
 const taskId=selection?.task_id;
 useEffect(()=>{
  let active=true;
  setComparison(undefined);setCompareError('');
  if(taskId)void api<ExchangeComparison>('/pilot/monitoring/exchange/tasks/'+encodeURIComponent(taskId))
   .then(value=>{if(active)setComparison(value);}).catch(e=>{if(active)setCompareError(e.message);});
  return()=>{active=false;};
 },[taskId,reload]);
 async function act(row:Row,action:'verify'|'retry'|'refresh'){
  setBusy(true);setError('');setNotice('');
  try{
   if(row.task_id&&(action==='refresh'||action==='retry'&&queue==='inboundErrors'&&row.phase==='task_inbound')){
    setRefreshRow(row);
    setSelection(row);
    await taskRefresh.reconcile(row.task_id);
   }
   else{
    setRefreshRow(undefined);
    const body=queue==='inboundErrors'?{action:'retryInbound',key:JSON.parse(row.key)}:{action,operationId:row.key};
    await api('/pilot/monitoring/exchange','POST',body);
    setNotice(action==='retry'?'Операция возвращена в очередь.':'Сверка поставлена в очередь.');
   }
   setReload(n=>n+1);updated();
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 function changePage(next:number){
  setSelection(undefined);setRefreshRow(undefined);setResult(undefined);setPage(next);
 }
 const rows=result?.rows??[];
 const retained=refreshRow&&!rows.some(row=>row.key===refreshRow.key)?refreshRow:undefined;
 const visible=retained?[retained,...rows]:rows;
 return <section className="bitrix-exchange-queue" aria-label={exchangeLabels[queue]}>
  <div className="panel-heading"><h4>{exchangeLabels[queue]}</h4><button className="text-button" onClick={close}>Свернуть</button></div>
  {notice&&<p className="exchange-notice" role="status">{notice}</p>}
  {error&&<p className="alert error" role="alert">{error}</p>}
  {loading&&!result&&<p role="status">Загружаем записи…</p>}
  {!!result?.failures?.operations&&<details className="exchange-failure-reasons">
   <summary>Причины ошибок · записей {result.failures.operations} · задач {result.failures.tasks}</summary>
   <ul>{result.failures.reasons.map((item,index)=><li key={index}>
    <strong>{item.count}</strong> · {plainError(item.error??'Причина не записана')} <small>{inboundResources[item.resource]??'Данные задачи'} · {states[item.state]??item.state}</small>
   </li>)}</ul>
  </details>}
  {result?.rows.length===0&&!retained&&<p>В этой очереди записей больше нет.</p>}
  {visible.length>0&&<div className="table-scroll"><table className="exchange-table"><thead><tr>
   <th scope="col">Задача</th><th scope="col">Состояние</th><th scope="col">Что произошло</th><th scope="col">Действия</th>
  </tr></thead><tbody>{visible.map(row=>{
   const tracking=refreshRow?.key===row.key;
   const expanded=selection?.key===row.key;
   const wasRemoved=retained?.key===row.key;
   const stamp=(tracking&&taskRefresh.checkedAt)||row.at;
   const operation=row.kind?outboundKinds[row.kind]??'Изменение задачи':row.phase?inboundResources[row.phase]:undefined;
   const olderVersion=row.queued_version!=null&&row.current_version!=null&&row.queued_version<row.current_version;
   return <Fragment key={row.key}><tr>
   <td>{row.number&&<TaskId number={row.number}/>}
    {row.task_id&&<button className="text-button exchange-task-link" onClick={()=>open(row.task_id!)}>{row.title||'Открыть задачу'}</button>}</td>
   <td>{tracking&&taskRefresh.busy?'Сверка запущена':wasRemoved?'Вышла из очереди':states[row.state]??'Ожидает проверки'}
    {operation&&<small>{operation}</small>}
    {stamp&&<small>{queue==='conflicts'||tracking&&taskRefresh.checkedAt?'Проверка':'Запись'} · {moscowTimestamp(stamp)}</small>}</td>
   <td>{tracking&&taskRefresh.message?<p className="exchange-notice" role="status">{plainError(taskRefresh.message)}</p>:
    row.error?plainError(row.error):row.blocked_by?'Ждёт предыдущую операцию по этой задаче.':'—'}
    {row.blocked_by&&<small>Первая в очереди · {outboundKinds[row.blocked_by.kind]??'Изменение задачи'} · {states[row.blocked_by.state]??row.blocked_by.state}
     {row.blocked_by.error&&' · '+plainError(row.blocked_by.error)}</small>}
    {olderVersion&&<small>После постановки в очередь задача менялась · версия {row.queued_version} → {row.current_version}</small>}
    {!!row.attempts&&<small>Попыток · {row.attempts}</small>}
    {row.state==='failed'&&row.retry_at&&<small>Следующая попытка · {moscowTimestamp(row.retry_at)}</small>}</td>
   <td><div className="exchange-actions">
    {row.task_id&&<button className="text-button" aria-expanded={expanded}
     onClick={()=>setSelection(expanded?undefined:row)}>{expanded?'Скрыть сравнение':'Сравнить поля'}</button>}
    {!readOnly&&!wasRemoved&&row.state==='uncertain'&&<button className="button secondary" disabled={busy||row.verifying} onClick={()=>void act(row,'verify')}>
     {row.verifying?'Сверка в очереди':'Проверить исход'}</button>}
    {!readOnly&&!wasRemoved&&['failed','blocked'].includes(row.state)&&(queue==='inboundErrors'||!olderVersion)&&
     <button className="button secondary" disabled={busy} onClick={()=>void act(row,'retry')}>Повторить</button>}
    {!readOnly&&!wasRemoved&&row.state==='conflict'&&<button className="button secondary" disabled={busy} onClick={()=>void act(row,'refresh')}>{tracking&&busy?'Проверяем…':'Запросить сверку'}</button>}
   </div></td>
  </tr>
  {expanded&&<tr className="exchange-comparison-row"><td colSpan={4}><section aria-label="Различия между РУСПЭТ и Битрикс24">
   <h4>Различия по задаче</h4>
   {compareError?<p role="alert">{compareError}</p>:!comparison?<p role="status">Сравниваем поля…</p>:<>
    {comparison.checkedAt&&<p className="muted">Последняя проверка · {moscowTimestamp(comparison.checkedAt)}</p>}
    {comparison.fetchedAt&&<p className="muted">Последний снимок Битрикс24 · {moscowTimestamp(comparison.fetchedAt)}</p>}
    {comparison.error&&<p className="muted">{plainError(comparison.error)}</p>}
    {!comparison.fetchedAt?<p>{comparison.linked?'Снимок Битрикс24 ещё не загружен.':'Задача пока не связана с Битрикс24.'}</p>:
     !comparison.changes.length?<p>По сохранённому снимку поля совпадают.</p>:
     <div className="table-scroll"><table><thead><tr><th>Поле</th><th>РУСПЭТ</th><th>Битрикс24</th></tr></thead><tbody>
      {comparison.changes.map(field=><tr key={field.field}><th scope="row">{field.field}</th><td>{fieldValue(field.local)}</td><td>{fieldValue(field.remote)}</td></tr>)}
     </tbody></table></div>}
   </>}
  </section></td></tr>}
  </Fragment>;
  })}</tbody></table></div>}
  {(page>0||result?.more)&&<div className="exchange-actions">
   <button className="button secondary" disabled={!page||loading||busy} onClick={()=>changePage(page-1)}>Назад</button>
   <span>Страница {page+1}</span>
   <button className="button secondary" disabled={!result?.more||loading||busy} onClick={()=>changePage(page+1)}>Дальше</button>
  </div>}
 </section>;
}
