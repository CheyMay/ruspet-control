import {useEffect,useState} from 'react';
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
 task_inbound:'Поля задачи',task_inbound_new:'Новая задача',task_inbound_comments:'Комментарии',task_inbound_results:'Результаты'
};
const fieldValue=(value:unknown)=>value===null||value===undefined?'—':typeof value==='object'?JSON.stringify(value):String(value);

export function BitrixExchangeQueue({queue,open,updated,refreshKey,close}:{
 queue:ExchangeQueue;open:(id:string)=>void;updated:()=>void;refreshKey:string;close:()=>void;
}){
 const [page,setPage]=useState(0),[result,setResult]=useState<ExchangeOperations>();
 const [selection,setSelection]=useState<Row>(),[comparison,setComparison]=useState<ExchangeComparison>();
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [compareError,setCompareError]=useState(''),[reload,setReload]=useState(0);
 const taskRefresh=useBitrixReconciliation();
 const [refreshRow,setRefreshRow]=useState<string>();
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
    setRefreshRow(row.key);
    await taskRefresh.reconcile(row.task_id,row.number?'#'+row.number:'');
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
  setSelection(undefined);setResult(undefined);setPage(next);
 }
 const summaryNotice=notice||(!result?.rows.some(row=>row.key===refreshRow)?taskRefresh.message:'');
 return <section className="bitrix-exchange-queue" aria-label={exchangeLabels[queue]}>
  <div className="panel-heading"><h4>{exchangeLabels[queue]}</h4><button className="text-button" onClick={close}>Свернуть</button></div>
  {summaryNotice&&<p className="exchange-notice" role="status">{summaryNotice}</p>}
  {error&&<p className="alert error" role="alert">{error}</p>}
  {loading&&!result&&<p role="status">Загружаем записи…</p>}
  {!!result?.failures?.operations&&<details className="exchange-failure-reasons">
   <summary>Причины ошибок · записей {result.failures.operations} · задач {result.failures.tasks}</summary>
   <ul>{result.failures.reasons.map((item,index)=><li key={index}>
    <strong>{item.count}</strong> · {item.error??'Причина не записана'} <small>{inboundResources[item.resource]??item.resource} · {states[item.state]??item.state}</small>
   </li>)}</ul>
  </details>}
  {result?.rows.length===0&&<p>В этой очереди записей больше нет.</p>}
  {!!result?.rows.length&&<div className="table-scroll"><table><thead><tr>
   <th>Задача</th><th>Операция и состояние</th><th>Ошибка</th><th>Действия</th>
  </tr></thead><tbody>{result.rows.map(row=><tr key={row.key}>
   <td>{row.number&&<TaskId number={row.number}/>}
    {row.task_id&&<button className="text-button exchange-task-link" onClick={()=>open(row.task_id!)}>{row.title}</button>}</td>
   <td>{states[row.state]??row.state}{row.phase&&<small>{row.phase}</small>}{row.at&&<small>{moscowTimestamp(row.at)}</small>}</td>
   <td>{row.error||'—'}</td>
   <td><div className="exchange-actions">
    {row.task_id&&<button className="text-button" aria-expanded={selection?.key===row.key}
     onClick={()=>setSelection(selection?.key===row.key?undefined:row)}>Сравнить поля</button>}
    {row.state==='uncertain'&&<button className="button secondary" disabled={busy||row.verifying} onClick={()=>void act(row,'verify')}>
     {row.verifying?'Сверка в очереди':'Проверить исход'}</button>}
    {['failed','blocked'].includes(row.state)&&<button className="button secondary" disabled={busy} onClick={()=>void act(row,'retry')}>Повторить</button>}
    {row.state==='conflict'&&<button className="button secondary" disabled={busy} onClick={()=>void act(row,'refresh')}>Запросить сверку</button>}
   </div>{row.key===refreshRow&&taskRefresh.message&&<small className="exchange-notice" role="status">{taskRefresh.message}</small>}</td>
  </tr>)}</tbody></table></div>}
  {(page>0||result?.more)&&<div className="exchange-actions">
   <button className="button secondary" disabled={!page||loading} onClick={()=>changePage(page-1)}>Назад</button>
   <span>Страница {page+1}</span>
   <button className="button secondary" disabled={!result?.more||loading} onClick={()=>changePage(page+1)}>Дальше</button>
  </div>}
  {selection&&<section aria-label="Различия между РУСПЭТ и Битрикс24">
   <h4>Различия · {selection.title}</h4>
   {compareError?<p role="alert">{compareError}</p>:!comparison?<p role="status">Сравниваем поля…</p>:<>
    {comparison.fetchedAt&&<p className="muted">Последний снимок Битрикс24 · {moscowTimestamp(comparison.fetchedAt)}</p>}
    {!comparison.fetchedAt?<p>{comparison.linked?'Снимок Битрикс24 ещё не загружен.':'Задача пока не связана с Битрикс24.'}</p>:
     !comparison.changes.length?<p>По сохранённому снимку поля совпадают.</p>:
     <div className="table-scroll"><table><thead><tr><th>Поле</th><th>РУСПЭТ</th><th>Битрикс24</th></tr></thead><tbody>
      {comparison.changes.map(field=><tr key={field.field}><th scope="row">{field.field}</th><td>{fieldValue(field.local)}</td><td>{fieldValue(field.remote)}</td></tr>)}
     </tbody></table></div>}
   </>}
  </section>}
 </section>;
}
