import {useEffect,useState} from 'react';
import type {taskSyncStatus} from '../server/task-sync.js';
import {api} from './api.js';
import {BitrixExchangeQueue,type ExchangeQueue} from './BitrixExchangeQueue.js';
import {moscowTimestamp} from './SystemHealth.js';
import './pilot-monitoring.css';

type Summary=Awaited<ReturnType<typeof taskSyncStatus>>['bitrix'];
const queues={
 inboundWaiting:'Обновления в очереди',inboundErrors:'Ошибки приёма',
 outboundWaiting:'Операции в очереди',outboundErrors:'Ошибки и блокировки',
 outboundUncertain:'Исход записи неизвестен',conflicts:'Конфликты по задачам',
} satisfies Record<ExchangeQueue,string>;

export function BitrixExchangeStatus({open}:{open:(id:string)=>void}){
 const [data,setData]=useState<Summary>(),[queue,setQueue]=useState<ExchangeQueue|null>(null);
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[revision,refresh]=useState(0);
 useEffect(()=>{
  let active=true;
  setBusy(true);
  void api<{bitrix:Summary}>('/task-sync').then(result=>{
   if(active){setData(result.bitrix);setError('');}
  }).catch((e:Error)=>{if(active)setError(e.message);}).finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[revision]);
 function queueCount(key:ExchangeQueue){
  const count=Number(data?.[key]??0);
  return count>0?
   <button type="button" className="text-button" aria-expanded={queue===key}
    aria-label={queues[key]+' · '+count} onClick={()=>setQueue(queue===key?null:key)}>{count} · Открыть</button>:0;
 }
 return <section className="panel pilot-monitoring">
  <header className="panel-heading"><div><h2>Состояние обмена с Битрикс24</h2>
   <p>Откройте очередь по счётчику, чтобы увидеть задачи, причины и порядок обработки.</p></div>
   <button type="button" className="button secondary" disabled={busy} onClick={()=>refresh(n=>n+1)}>Обновить</button>
  </header>
  {error&&<p role="alert" className="alert error">{error}</p>}
  {busy&&!data&&<p role="status">Загружаем состояние обмена…</p>}
  {data&&<>
   <div className="pilot-monitor-grid">
    <section><h4>Битрикс24 → РУСПЭТ</h4><dl>
     <dt>Входящий вебхук</dt><dd>{data.eventsEnabled?'Включён':'Выключен'}</dd>
     <dt>Последнее полученное событие</dt><dd>{moscowTimestamp(data.lastEvent)}</dd>
     <dt>Последнее применённое обновление</dt><dd>{moscowTimestamp(data.lastInbound)}</dd>
     <dt>{queues.inboundWaiting}</dt><dd>{queueCount('inboundWaiting')}</dd>
     <dt>{queues.inboundErrors}</dt><dd>{queueCount('inboundErrors')}</dd>
    </dl></section>
    <section><h4>РУСПЭТ → Битрикс24</h4><dl>
     <dt>Отправка</dt><dd>{data.writesEnabled?'Включена':'На паузе'}</dd>
     <dt>Последняя подтверждённая запись</dt><dd>{moscowTimestamp(data.lastWrite)}</dd>
     <dt>Самая ранняя операция в очереди</dt><dd>{moscowTimestamp(data.oldestOutbound)}</dd>
     <dt>{queues.outboundWaiting}</dt><dd>{queueCount('outboundWaiting')}</dd>
     <dt>{queues.outboundErrors}</dt><dd>{queueCount('outboundErrors')}</dd>
     <dt>{queues.outboundUncertain}</dt><dd>{queueCount('outboundUncertain')}</dd>
    </dl></section>
    <section><h4>Сверка</h4><dl>
     <dt>Последний успешный ответ REST</dt><dd>{moscowTimestamp(data.lastSuccess)}</dd>
     <dt>Связано задач</dt><dd>{data.linked}</dd>
     <dt>{queues.conflicts}</dt><dd>{queueCount('conflicts')}</dd>
    </dl></section>
   </div>
   {queue&&<BitrixExchangeQueue key={queue} queue={queue} open={open} refreshKey={String(revision)}
    close={()=>setQueue(null)} updated={()=>refresh(n=>n+1)} readOnly/>}
  </>}
 </section>;
}
