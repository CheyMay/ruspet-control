import {useEffect,useState} from 'react';
import {api} from './api.js';
import {integrationLabels} from '../shared/integration-status.js';
type Comparison={field:string;local:unknown;remote:unknown;matched:boolean;checkedAt:string|null;action:string};
type Integration={changes?:Comparison[];checkedAt?:string;confirmedAt?:string;operationId?:string|null;canRefresh?:boolean;linked:boolean;state:string;error:string|null;externalId?:string;paused?:boolean;fetchedAt?:string;fields:{code:string;title:string;value:unknown}[]};
const timestamp=(value?:string|null)=>value?new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'—';
const showValue=(value:unknown)=>value===null||value===undefined?'—':typeof value==='boolean'?value?'Да':'Нет':String(value);
export function TaskIntegration({id,version}:{id:string;version:number}){
 const [requestPending,setRequestPending]=useState(false),[requestMessage,setRequestMessage]=useState('');
 const [value,setValue]=useState<Integration|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  let active=true,pending=false;setValue(null);setError('');
  async function refresh(){if(pending)return;pending=true;try{const result=await api<Integration>('/tasks/'+encodeURIComponent(id)+'/integration');if(active){setValue(result);setError('');}}catch(e){if(active)setError((e as Error).message);}finally{pending=false;}}
  void refresh();const timer=setInterval(()=>{if(document.visibilityState==='visible')void refresh()},15000);return()=>{active=false;clearInterval(timer)};
 },[id,version]);
 if(error)return <p className="source-banner" role="alert">Не удалось проверить обмен: {error}</p>;
 if(!value)return <p className="muted">Проверяем состояние обмена…</p>;
 return <section className="task-integration" aria-label="Обмен с Битрикс24"><strong role="status">{integrationLabels[value.state]||value.state}{value.externalId&&' · № '+value.externalId}</strong>{value.paused&&value.state!=='paused'&&<p>Отправка приостановлена.</p>}{value.error&&<p className="alert error">{value.error}</p>}
 {value.linked&&<div className="calendar-actions">
  <small>Последнее чтение · {timestamp(value.fetchedAt)}. Последняя подтверждённая отправка · {timestamp(value.confirmedAt)}.</small>
  {value.operationId&&<small>Операция · {value.operationId}</small>}
  {value.canRefresh&&<button type="button" className="button secondary" disabled={requestPending} onClick={async()=>{
   setRequestPending(true);setRequestMessage('');
   try{await api('/tasks/'+encodeURIComponent(id)+'/integration/refresh','POST');setRequestMessage('Сверка поставлена в очередь.');}
   catch(error){setRequestMessage((error as Error).message);}
   finally{setRequestPending(false);}
  }}>Запросить сверку</button>}
  {requestMessage&&<p role="status">{requestMessage}</p>}
 </div>}
 {!!value.changes?.length&&<details><summary>Сверить значения РУСПЭТ и Битрикса</summary>
  <div className="table-scroll"><table><thead><tr><th>Поле</th><th>РУСПЭТ</th><th>Битрикс24</th><th>Сверка</th></tr></thead>
  <tbody>{value.changes.map(row=><tr key={row.field}>
   <th scope="row">{row.field}</th><td>{showValue(row.local)}</td><td>{showValue(row.remote)}</td>
   <td>{row.matched?'Совпадает':'Различается'}<br/><small>{row.action} · {timestamp(row.checkedAt)}</small></td>
  </tr>)}</tbody></table></div>
  <p className="muted">Новые комментарии отправляются отдельно. Результаты, файлы, чек-листы и история читаются отдельными загрузками.</p>
 </details>}
 {value.fields.length>0&&<details><summary>Все полученные поля Битрикс24 · {value.fields.length}</summary><p className="muted">Получены: {value.fetchedAt?new Date(value.fetchedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'—'}. Файлы представлены идентификаторами и метаданными.</p><dl>{value.fields.map(f=><div key={f.code}><dt>{f.title} <small>{f.code}</small></dt><dd><pre>{typeof f.value==='string'?f.value:JSON.stringify(f.value,null,2)??'—'}</pre></dd></div>)}</dl></details>}</section>;
}
