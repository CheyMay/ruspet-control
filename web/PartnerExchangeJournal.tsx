import {useEffect,useState} from 'react';
import {api} from './api.js';
import type {PartnerExchangeJournal as Journal} from '../shared/partner-exchange.js';

const time=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});
const at=(value:string)=>time.format(new Date(value))+' МСК';
const taskLink=(id:string)=>'/?view=tasks#task='+encodeURIComponent(id);
const eventLabels:Record<string,string>={
 'task.created':'Создание','task.updated':'Изменение','task.transferred':'Передача роли',
 'task.planned':'Планирование','deadline.requested':'Запрос переноса','task.review':'Сдача и приёмка',
 'approval.decision':'Решение','approval.answer':'Ответ на уточнение','task.lifecycle':'Изменение статуса',
 'chat.message':'Сообщение','chat.edited':'Изменение сообщения','creator.accepted':'Ознакомление постановщика',
 'checklist.added':'Добавление шага','checklist.updated':'Изменение шага','checklist.removed':'Удаление шага',
};

export function PartnerExchangeJournal(){
 const [query,setQuery]=useState(''),[externalId,setExternalId]=useState('');
 const [refresh,setRefresh]=useState(0),[result,setResult]=useState<Journal>(),[error,setError]=useState('');
 useEffect(()=>{
  let live=true;
  setResult(undefined);setError('');
  const search=externalId?'?externalId='+encodeURIComponent(externalId):'';
  void api<Journal>('/owner/partner-exchange'+search,'GET',undefined,{timeout:10000})
   .then(value=>{if(live)setResult(value);})
   .catch(error=>{if(live)setError(error.message);});
  return ()=>{live=false;};
 },[externalId,refresh]);
 return <>
  <form className="drawer-actions" onSubmit={event=>{event.preventDefault();setExternalId(query.trim());setRefresh(value=>value+1);}}>
   <label>Внешний ID задачи<input value={query} maxLength={150} onChange={event=>setQuery(event.target.value)} placeholder="Все задачи"/></label>
   <button type="submit" className="button secondary">Найти</button>
   <button type="button" className="button secondary" onClick={()=>setRefresh(value=>value+1)}>Обновить журнал</button>
  </form>
  {error?<p role="alert">{error}</p>:!result?<p role="status">Загружаем журнал…</p>:<>
   {result.link&&<p><a href={taskLink(result.link.taskId)}>Открыть задачу РУСПЭТ</a> · {
    result.link.pending?'Ждёт подтверждения изменения от '+at(result.link.changedAt):'Изменения подтверждены'
   }{result.link.acknowledgedAt&&' · последнее подтверждение '+at(result.link.acknowledgedAt)}</p>}
   {!result.events.length?<p>{externalId?'По этому внешнему ID событий нет.':'Событий пока нет.'}</p>:
    <div style={{overflowX:'auto'}}><table>
     <thead><tr><th>Получено</th><th>Задача</th><th>Событие</th><th>Ответ РУСПЭТ</th></tr></thead>
     <tbody>{result.events.map(event=><tr key={JSON.stringify([event.externalId,event.eventId,event.status])}>
      <td>{at(event.at)}</td><td><button type="button" className="text-button" onClick={()=>{setQuery(event.externalId);setExternalId(event.externalId);}}>
       {event.externalId}</button>{event.taskId&&<div><a href={taskLink(event.taskId)}>{event.taskId}</a></div>}</td>
      <td>{event.eventType?(eventLabels[event.eventType]??event.eventType):'Получено ранее'}<div><small>{event.eventId}</small></div></td>
      <td>{event.status===200?'Принято':<>{event.status} · {event.error}{event.attempts>1&&' · попыток '+event.attempts}</>}</td>
     </tr>)}</tbody>
    </table></div>}
  </>}
 </>;
}
